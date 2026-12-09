import { collectCatalogImageUrls, type ProductCatalogSubmission } from '../../shared/product-catalog.ts';
import type { ProductCopyRecord } from '../../shared/types.ts';
import { extensionDb } from '../db/extension-db.ts';
import { createDiagnosticLogger } from '../logging/diagnostic-logger.ts';
import { archiveProductCopyImages } from './product-copy-image-transfer-service.ts';
import { readProductCopyImage } from './product-copy-image-opfs.ts';
import { getCatalogConnection, requestCatalog } from './product-catalog-client.ts';

const ALARM = 'product-catalog-sync';
const MAX_ATTEMPTS = 5;
const MAX_BODY = 256 * 1024;
const logger = createDiagnosticLogger({ domain: 'productCopy', component: 'catalog-sync' });
let flushing: Promise<void> | undefined;

export function renderedCatalogImages(record: ProductCopyRecord) {
  return Object.fromEntries(record.images.assets.flatMap(asset =>
    asset.currentSrc ? [[asset.normalizedUrl, asset.currentSrc]] : []));
}

/** 生成快照和稳定任务 ID，利用同一次本地事务保存商品与待传队列。 */
export function createCatalogSubmission(record: ProductCopyRecord): ProductCatalogSubmission | null {
  const { identity, title, shop, seller, category, price, images, detail, params, sku, sales, delivery, missingFields, collectedAt } = record;
  const task: ProductCatalogSubmission = {
    taskId: crypto.randomUUID(),
    snapshot: {
      identity: { platform: identity.platform, itemId: identity.itemId },
      sourceUrl: record.sourceUrl,
      collectionWarnings: record.diagnostics.warnings.slice(0, 25).map(warning => warning.slice(0, 512)),
      title, shop, seller, category, price, images: { main: images.main, detail: images.detail },
      detail, params, sku, sales, delivery, missingFields, collectedAt,
    },
    nextAt: Date.now(), attempts: 0, renderedImages: renderedCatalogImages(record),
  };
  const sizeBytes = new TextEncoder().encode(submissionBody(task)).byteLength;
  if (sizeBytes <= MAX_BODY) return task;
  void logger.warn('商品同步快照超过大小限制', { productId: record.id, sizeBytes });
  return null;
}

function submissionBody(task: ProductCatalogSubmission): string {
  return JSON.stringify({ taskId: task.taskId, snapshot: task.snapshot, clientImages: true });
}

function toBase64(bytes: Uint8Array) {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  }
  return btoa(binary);
}

async function uploadArchivedImages(
  task: ProductCatalogSubmission, connection: NonNullable<Awaited<ReturnType<typeof getCatalogConnection>>>,
  receipt: { published?: boolean; uploaded?: string[] },
) {
  if (receipt.published) return new Response(null, { status: 200 });
  const copyId = `${task.snapshot.identity.platform}:${task.snapshot.identity.itemId}`;
  const urls = collectCatalogImageUrls(task.snapshot);
  await archiveProductCopyImages(`${copyId}:${task.snapshot.collectedAt}`, copyId, urls, task.renderedImages ?? {}, logger);
  const uploaded = new Set(receipt.uploaded ?? []);
  const path = `/submissions/${task.taskId}`;
  for (const [index, url] of urls.entries()) {
    if (uploaded.has(String(index))) continue;
    const image = await readProductCopyImage(url).catch(() => undefined);
    if (!image || image.size > 3 * 1024 * 1024) {
      await logger.warn('云归档缺少可上传的本地图片', { copyId, imageIndex: index + 1, imageCount: urls.length,
        reason: image ? '超过云端单图大小限制' : '本机没有归档文件' });
      continue;
    }
    const result = await requestCatalog(connection, `${path}/images/${index}`,
      JSON.stringify({ data: toBase64(new Uint8Array(await image.arrayBuffer())) }));
    if (result.status === 422) {
      const payload = await result.json().catch(() => undefined) as { error?: { message?: string } } | undefined;
      await logger.warn('云归档跳过图片', {
        copyId, imageIndex: index + 1, imageCount: urls.length, status: result.status, reason: payload?.error?.message,
      });
      continue;
    }
    if (!result.ok) return result;
  }
  return requestCatalog(connection, `${path}/publish`, '{}');
}

/** 对恢复频率做退避。日限额和短时限流只推迟任务，不消耗重试次数。 */
async function deliver(task: ProductCatalogSubmission, connection: NonNullable<Awaited<ReturnType<typeof getCatalogConnection>>>) {
  const outbox = extensionDb.productCatalogOutbox;
  const trace = { taskId: task.taskId, productId: `${task.snapshot.identity.platform}:${task.snapshot.identity.itemId}`,
    attempts: task.attempts + 1, sizeBytes: new TextEncoder().encode(submissionBody(task)).byteLength };
  await logger.info('开始上传云商品快照', trace);
  let status: number | undefined;
  try {
    let response = await requestCatalog(connection, '/submissions', submissionBody(task));
    if (response.status === 202) {
      response = await uploadArchivedImages(task, connection, await response.json());
      if (response.ok) {
        await outbox.delete(task.taskId);
        const summary = await response.json().catch(() => undefined) as { archived?: number; missing?: number } | undefined;
        await logger.info('云商品同步完成', { ...trace, status: response.status,
          reason: summary?.archived === undefined ? '服务端已发布' : `已归档 ${summary.archived} 张，缺失 ${summary.missing ?? 0} 张` });
        return;
      }
    }
    status = response.status;
    const payload = await response.json().catch(() => undefined) as
      { requestId?: string; code?: string; error?: { code?: string; message?: string } } | undefined;
    const field = /^商品快照字段无效：([\w.]+)$/u.exec(payload?.error?.message ?? '')?.[1]
      ?? /^请求参数不合法：([\w.]+):/u.exec(payload?.error?.message ?? '')?.[1];
    await logger.warn('云商品上传被拒绝', {
      ...trace, status, requestId: payload?.requestId ?? response.headers.get('X-Request-Id'),
      errorCode: payload?.error?.code ?? payload?.code, field,
    });
    if (status === 429) {
      const seconds = Number(response.headers.get('Retry-After')) || 60;
      await outbox.update(task.taskId, { nextAt: Date.now() + Math.min(86400, Math.max(1, seconds)) * 1000 });
      return { pauseUntil: Date.now() + Math.min(86400, Math.max(1, seconds)) * 1000 };
    }
    if (status === 401) {
      await outbox.update(task.taskId, { nextAt: Date.now() + 15 * 60000 });
      return { pauseUntil: Date.now() + 15 * 60000 };
    }
  } catch {
    await logger.warn('云商品上传未收到响应', trace);
    // 保留原任务 ID，服务端按原任务去重。
  }

  const attempts = task.attempts + 1;
  if (attempts >= MAX_ATTEMPTS || [400, 403, 409, 413, 422].includes(status ?? 0)) {
    await outbox.delete(task.taskId);
    logger.warn('商品同步任务已结束', { ...trace, status, attempts });
  } else {
    await outbox.update(task.taskId, { attempts, nextAt: Date.now() + 60000 * 2 ** attempts });
  }
}

async function flushOutbox() {
  const connection = await getCatalogConnection();
  if (!connection) return;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(connection)));
  const destination = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
  const pauseKey = 'productCatalogSyncPause';
  const pause = (await chrome.storage.local.get(pauseKey))[pauseKey] as { destination: string; until: number } | undefined;
  if (pause?.destination === destination && pause.until > Date.now()) return;
  const outbox = extensionDb.productCatalogOutbox;
  const tasks = await outbox.where('nextAt').belowOrEqual(Date.now())
    .filter(task => !task.destination || task.destination === destination).limit(5).toArray();
  for (const task of tasks) {
    // 请求前持久化目的地，避免切换令牌后把一个任务归到另一账户。
    if (!task.destination) await outbox.update(task.taskId, { destination });
    const result = await deliver(task, connection);
    if (result) {
      // 暂停整个目的地，新产生的任务也会等到服务端允许后再送出。
      await chrome.storage.local.set({ [pauseKey]: { destination, until: result.pauseUntil } });
      break;
    }
  }
}

export function wakeCatalogSync(): void {
  if (flushing) return;
  flushing = flushOutbox().catch(() => logger.warn('后台商品同步暂不可用')).finally(() => { flushing = undefined; });
}

export function installProductCatalogSync(): void {
  chrome.alarms.onAlarm.addListener(alarm => { if (alarm.name === ALARM) wakeCatalogSync(); });
  // Service Worker 重启时恢复积压。闹钟用于限额恢复及临时失败重试。
  void chrome.alarms.getAll().then(alarms => {
    if (!alarms.some(alarm => alarm.name === ALARM)) return chrome.alarms.create(ALARM, { periodInMinutes: 1 });
  }).catch(() => logger.warn('无法建立商品同步恢复闹钟'));
  wakeCatalogSync();
}
