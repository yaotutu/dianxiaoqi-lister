import type { ProductCopyBatch, ProductCopyBatchCommand, ProductCopySession } from '../../shared/types.ts';
import {
  getProductCopySession,
  normalizeTaobaoProductUrl,
  observeProductCopyBatchSessions,
  openProductCopySession,
  restoreProductCopySession,
} from './product-copy-session-service.ts';

const STORAGE_KEY = 'productCopyBatch.v1';
const ALARM = 'productCopyBatch';
let pending = Promise.resolve();

/** 后台串行提交队列变更，避免闹钟、采集回调和多个面板同时改写状态。 */
function serialize<T>(operation: () => Promise<T>): Promise<T> {
  const result = pending.then(operation);
  pending = result.then(() => {}, () => {});
  return result;
}

export async function readProductCopyBatch(): Promise<ProductCopyBatch> {
  return (await chrome.storage.local.get([STORAGE_KEY]))[STORAGE_KEY]
    ?? { items: [], running: false, intervalMinutes: 2, nextAt: 0 };
}

async function save(batch: ProductCopyBatch): Promise<void> {
  await chrome.storage.local.set({ [STORAGE_KEY]: batch });
}

/** 用 Chrome 闹钟唤醒后台。没有工作时清除闹钟。 */
async function schedule(batch: ProductCopyBatch): Promise<void> {
  if (!batch.running) {
    await chrome.alarms.clear(ALARM);
    return;
  }
  await chrome.alarms.create(ALARM, { when: Math.max(Date.now() + 30_000, batch.nextAt) });
}

function applySession(batch: ProductCopyBatch, session: ProductCopySession): void {
  const item = batch.items.find(row => row.status === 'collecting' && row.sessionId === session.id);
  if (!item) return;
  if (session.status === 'waiting-user-verification') {
    batch.running = false;
    batch.pauseReason = session.lastError || '请在淘宝工作页处理验证，再继续队列';
  } else if (session.status === 'completed' || session.status === 'failed') {
    item.status = session.status;
    item.copyId = session.copyId;
    item.error = session.lastError;
    item.warning = session.warning;
    batch.nextAt = Date.now() + batch.intervalMinutes * 60_000;
    if (!batch.items.some(row => row.status === 'pending')) batch.running = false;
  }
}

function tick(): Promise<void> {
  return serialize(async () => {
    await restoreProductCopySession();
    const batch = await readProductCopyBatch();
    if (!batch.running) return;
    const current = batch.items.find(row => row.status === 'collecting');
    if (current) {
      const session = current.sessionId && getProductCopySession(current.sessionId);
      if (session) applySession(batch, session);
      else {
        // 浏览器重启后，旧页面上的内存会话不能继续。保留顺序并等待手动恢复。
        current.status = 'pending';
        current.sessionId = undefined;
        batch.running = false;
        batch.pauseReason = '上次采集会话已中断，继续后将重试当前商品';
      }
    } else if (Date.now() >= batch.nextAt) {
      const item = batch.items.find(row => row.status === 'pending');
      if (!item) batch.running = false;
      else {
        try {
          const session = await openProductCopySession({ url: item.url });
          item.sessionId = session.id;
          item.status = 'collecting';
          item.error = undefined;
          item.warning = undefined;
          applySession(batch, getProductCopySession(session.id) ?? session);
        } catch (error) {
          batch.running = false;
          batch.pauseReason = error instanceof Error ? error.message : '无法启动采集';
        }
      }
    }
    await save(batch);
    await schedule(batch);
  });
}

/** 链接在后台校验和去重，保留首次出现的位置。 */
export async function updateProductCopyBatch(command: ProductCopyBatchCommand): Promise<ProductCopyBatch> {
  const batch = await serialize(async () => {
    await restoreProductCopySession();
    const state = await readProductCopyBatch();
    switch (command.action) {
      case 'add': {
        if (typeof command.links !== 'string') throw new Error('请输入商品链接');
        const lines = command.links.split(/\s+/u).filter(Boolean);
        if (!lines.length) throw new Error('请输入至少一个淘宝或天猫商品链接');
        if (!Number.isInteger(command.intervalMinutes) || command.intervalMinutes < 1 || command.intervalMinutes > 60) {
          throw new Error('采集间隔应为 1–60 分钟');
        }
        const known = new Set(state.items.map(item => item.key));
        for (const [index, text] of lines.entries()) {
          let url: string;
          try { url = normalizeTaobaoProductUrl(text); }
          catch { throw new Error(`第 ${index + 1} 个链接无效，请使用淘宝或天猫商品详情链接`); }
          const key = new URL(url).searchParams.get('id')!;
          if (known.has(key)) continue;
          known.add(key);
          state.items.push({ key, url, status: 'pending' });
        }
        state.intervalMinutes = command.intervalMinutes;
        break;
      }
      case 'pause':
        state.running = false;
        state.pauseReason = '已手动暂停，正在进行的采集可完成';
        break;
      case 'resume': {
        const current = state.items.find(row => row.status === 'collecting');
        const session = current?.sessionId ? getProductCopySession(current.sessionId) : undefined;
        if (session?.status === 'waiting-user-verification') throw new Error('请先在淘宝工作页完成验证');
        if (current && !session) {
          current.status = 'pending';
          current.sessionId = undefined;
        }
        state.running = true;
        state.pauseReason = undefined;
        break;
      }
      case 'retry': {
        const item = state.items.find(row => row.key === command.key &&
          (row.status === 'failed' || (row.status === 'completed' && row.warning)));
        if (item) {
          item.status = 'pending';
          item.copyId = undefined;
          item.error = undefined;
          item.warning = undefined;
          item.sessionId = undefined;
        }
        break;
      }
    }
    await save(state);
    await schedule(state);
    return state;
  });
  if (batch.running) void tick().catch(reportError);
  return batch;
}

function reportError(error: unknown): void {
  console.error('批量采集队列更新失败', error);
}

export function installProductCopyBatch(): void {
  chrome.alarms.onAlarm.addListener(alarm => {
    if (alarm.name === ALARM) void tick().catch(reportError);
  });
  observeProductCopyBatchSessions(session => serialize(async () => {
    const batch = await readProductCopyBatch();
    if (!batch.items.some(item => item.status === 'collecting' && item.sessionId === session.id)) return;
    applySession(batch, session);
    await save(batch);
    await schedule(batch);
  }));
  // Chrome 重启时闹钟可能被清除，从本地状态恢复调度。
  void tick().catch(reportError);
}
