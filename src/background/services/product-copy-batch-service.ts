import type { ProductCopyBatchCommand, ProductCopyBatchItem, ProductCopySession } from '../../shared/types.ts';
import type { StoredCollectionQueue, StoredCollectionQueueItem } from '../db/extension-db.ts';
import {
  appendCollectionQueueItems, firstCollectionQueueItem, getCollectionQueueItem, getCollectionQueueState, writeCollectionQueueState,
} from '../store/product-copy-batch-repository.ts';
import {
  getProductCopySession,
  normalizeTaobaoProductUrl,
  observeProductCopyBatchSessions,
  openProductCopySession,
  restoreProductCopySession,
} from './product-copy-session-service.ts';
import { COLLECTION_QUEUE_LINKS_LIMIT } from '../../shared/product-collection-fields.ts';

const ALARM = 'productCopyBatch';
let pending = Promise.resolve();

/** 后台串行提交队列变更，避免闹钟、采集回调和多个面板同时改写状态。 */
function serialize<T>(operation: () => Promise<T>): Promise<T> {
  const result = pending.then(operation);
  pending = result.then(() => {}, () => {});
  return result;
}

function notify(): void {
  void chrome.runtime?.sendMessage?.({ type: 'event', event: 'productCopy:batchChanged' }).catch(() => {});
}

/** 用 Chrome 闹钟唤醒后台。没有工作时清除闹钟。 */
async function schedule(batch: StoredCollectionQueue): Promise<void> {
  if (!batch.running) {
    await chrome.alarms.clear(ALARM);
    return;
  }
  await chrome.alarms.create(ALARM, { when: Math.max(Date.now() + 30_000, batch.nextAt) });
}

async function applySession(batch: StoredCollectionQueue, item: StoredCollectionQueueItem, session: ProductCopySession): Promise<boolean> {
  if (session.status === 'waiting-user-verification') {
    batch.running = false;
    batch.pauseReason = session.lastError || '请在淘宝工作页处理验证，再继续队列';
    return true;
  }
  if (session.status !== 'completed' && session.status !== 'failed') return false;
  item.status = session.status;
  item.copyId = session.copyId;
  item.error = session.lastError;
  item.warning = session.warning;
  batch.nextAt = Date.now() + batch.intervalMinutes * 60_000;
  if (!await firstCollectionQueueItem('pending', item.key)) batch.running = false;
  return true;
}

async function save(batch: StoredCollectionQueue, item?: StoredCollectionQueueItem) {
  await writeCollectionQueueState(batch, item);
  notify();
  await schedule(batch);
}

function tick(): Promise<void> {
  return serialize(async () => {
    await restoreProductCopySession();
    const batch = await getCollectionQueueState();
    if (!batch.running) return;
    const current = await firstCollectionQueueItem('collecting');
    if (current) {
      const session = current.sessionId && getProductCopySession(current.sessionId);
      if (!session) {
        // 重启时无法恢复的采集保留在原位置，等待手动恢复。
        current.status = 'pending';
        current.sessionId = undefined;
        batch.running = false;
        batch.pauseReason = '上次采集会话已中断，继续后将重试当前商品';
      } else if (!await applySession(batch, current, session)) {
        return schedule(batch);
      }
      return save(batch, current);
    }
    if (Date.now() < batch.nextAt) return schedule(batch);
    const item = await firstCollectionQueueItem('pending');
    if (!item) {
      batch.running = false;
      return save(batch);
    }
    try {
      const session = await openProductCopySession({ url: item.url });
      item.sessionId = session.id;
      item.status = 'collecting';
      item.error = undefined;
      item.warning = undefined;
      await applySession(batch, item, getProductCopySession(session.id) ?? session);
    } catch (error) {
      batch.running = false;
      batch.pauseReason = error instanceof Error ? error.message : '无法启动采集';
    }
    await save(batch, item);
  });
}

/** 本次粘贴的链接全部验证成功后，才一起提交到现有队列末尾。 */
function parseLinks(links: string) {
  if (typeof links !== 'string' || links.length > COLLECTION_QUEUE_LINKS_LIMIT) throw new Error('链接太多，请分批加入队列');
  const lines = links.split(/\s+/u).filter(Boolean);
  if (!lines.length) throw new Error('请输入至少一个淘宝或天猫商品链接');
  const additions = new Map<string, ProductCopyBatchItem>();
  for (const [index, text] of lines.entries()) {
    let url: string;
    try { url = normalizeTaobaoProductUrl(text); }
    catch { throw new Error(`第 ${index + 1} 个链接无效，请使用淘宝或天猫商品详情链接`); }
    const key = new URL(url).searchParams.get('id')!;
    if (key.length > 32 || url.length > 4096) throw new Error(`第 ${index + 1} 个链接无效，请使用淘宝或天猫商品详情链接`);
    if (!additions.has(key)) additions.set(key, { key, url, status: 'pending' });
  }
  return [...additions.values()];
}

export async function updateProductCopyBatch(command: ProductCopyBatchCommand): Promise<void> {
  const running = await serialize(async () => {
    await restoreProductCopySession();
    const state = await getCollectionQueueState();
    switch (command.action) {
      case 'add': {
        const additions = parseLinks(command.links);
        if (!Number.isInteger(command.intervalMinutes) || command.intervalMinutes < 1 || command.intervalMinutes > 60) {
          throw new Error('采集间隔应为 1–60 分钟');
        }
        state.intervalMinutes = command.intervalMinutes;
        await appendCollectionQueueItems(state, additions);
        notify();
        await schedule(state);
        break;
      }
      case 'pause':
        state.running = false;
        state.pauseReason = '已手动暂停，正在进行的采集可完成';
        await save(state);
        break;
      case 'resume': {
        const current = await firstCollectionQueueItem('collecting');
        const session = current?.sessionId ? getProductCopySession(current.sessionId) : undefined;
        if (session?.status === 'waiting-user-verification') throw new Error('请先在淘宝工作页完成验证');
        let stale: StoredCollectionQueueItem | undefined;
        if (current && !session) stale = { ...current, status: 'pending', sessionId: undefined };
        state.running = true;
        state.pauseReason = undefined;
        await save(state, stale);
        break;
      }
      case 'retry': {
        const item = await getCollectionQueueItem(command.key);
        if (item && (item.status === 'failed' || (item.status === 'completed' && item.warning))) {
          await save(state, { ...item, status: 'pending', copyId: undefined, error: undefined, warning: undefined, sessionId: undefined });
        }
        break;
      }
      default:
        throw new Error('不支持的队列操作');
    }
    return state.running;
  });
  if (running) void tick().catch(reportError);
}

function reportError(error: unknown): void {
  console.error('批量采集队列更新失败', error);
}

export function installProductCopyBatch(): void {
  chrome.alarms.onAlarm.addListener(alarm => {
    if (alarm.name === ALARM) void tick().catch(reportError);
  });
  observeProductCopyBatchSessions(session => serialize(async () => {
    const batch = await getCollectionQueueState();
    const current = await firstCollectionQueueItem('collecting');
    if (current?.sessionId === session.id && await applySession(batch, current, session)) await save(batch, current);
  }));
  // Chrome 重启时闹钟可能被清除，从本地状态恢复调度。
  void tick().catch(reportError);
}
