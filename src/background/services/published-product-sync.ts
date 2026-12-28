import Dexie from 'dexie';
import type { ListingSource } from '../../shared/listing-source.ts';
import type {
  PublishedProductBackfillRun, PublishedProductBackfillStatus, PublishedProductSyncPhase,
  PublishedProductSyncStatus, PublishedProductTask,
} from '../../shared/published-products.ts';
import type { ProductCopyPublication } from '../../shared/types.ts';
import { extensionDb } from '../db/extension-db.ts';
import { ExternalRequestError } from '../errors/external-error.ts';
import { createDiagnosticLogger } from '../logging/diagnostic-logger.ts';
import { getAccounts, getShopCloudConnection } from '../store/account-repository.ts';
import type { WxShopListingClient } from '../wxshop/listing/types.ts';
import { requestWishop } from './wishop-transport.ts';

const ALARM = 'published-product-sync';
const MINUTE = 60_000;
const DAY = 1440 * MINUTE;
const tasks = extensionDb.publishedProductTasks;
const runs = extensionDb.publishedProductBackfills;
const logger = createDiagnosticLogger({ domain: 'productCopy', component: ALARM });
type Connection = NonNullable<Awaited<ReturnType<typeof getShopCloudConnection>>>;
type LocalSource = Pick<ListingSource, 'platform' | 'sourceItemId' | 'sourceUrl'>;
type SyncDependencies = {
  getClient: (accountId: string) => Promise<Pick<WxShopListingClient, 'getPublication' | 'getPublishedProducts'>>;
  request: typeof requestWishop;
};
const defaults: SyncDependencies = {
  getClient: async accountId => (await import('../wxshop/client-registry.ts')).getListingClient(accountId),
  request: requestWishop,
};
let running: Promise<void> | undefined;

function accountContext(connection: Pick<Connection, 'baseUrl' | 'userId'>) {
  return JSON.stringify([connection.baseUrl, connection.userId]);
}

function shopScope(context: string, shopAppId: string) {
  return JSON.stringify([context, shopAppId]);
}

function schedule(context: string, shopAppId: string, productId: string): PublishedProductTask {
  const now = Date.now();
  return {
    context, shopAppId, productId, shopScope: shopScope(context, shopAppId), version: crypto.randomUUID(),
    startedAt: now, nextAt: now, attempts: 0, phase: 'checking', operation: 'check',
  };
}

function notify() {
  void globalThis.chrome?.runtime?.sendMessage?.({ type: 'event', event: 'publishedProducts:changed' }).catch(() => {});
}

/** 建草稿后登记回查。提审或手动查到正式版本时，立即记录对应的微信观测。 */
export async function trackPublishedProduct(
  accountId: string, productId: string, publication?: ProductCopyPublication, expectedAppId?: string,
): Promise<void> {
  if (!/^\d{1,30}$/u.test(productId)) return;
  const connection = await getShopCloudConnection();
  if (!connection) return;
  const account = (await getAccounts()).find(row => row.id === accountId);
  const latest = await getShopCloudConnection();
  if (!account || (expectedAppId && account.config.appId !== expectedAppId) ||
    !latest || accountContext(connection) !== accountContext(latest)) return;
  const task = schedule(accountContext(connection), account.config.appId, productId);
  const changed = await extensionDb.transaction('rw', tasks, async () => {
    const existing = await tasks.get([task.shopScope, productId]);
    const detail = publication?.publishedProduct;
    if (!detail && existing?.observed) return false;
    if (!detail && existing && !publication) return false;
    const now = Date.now();
    await tasks.put({
      ...task, runId: existing?.runId,
      ...(detail ? { observed: { ...detail, observedAt: now }, phase: 'pending', operation: 'upload' } :
        { nextAt: now + MINUTE }),
    });
    return true;
  });
  if (changed) {
    notify();
    wakePublishedProductSync();
  }
}

async function requiredShop(accountId: string) {
  const connection = await getShopCloudConnection();
  if (!connection) throw new Error('请先配置云服务账号');
  const account = (await getAccounts()).find(row => row.id === accountId);
  const latest = await getShopCloudConnection();
  if (!account || !latest || accountContext(connection) !== accountContext(latest)) throw new Error('请选择当前云账号的店铺');
  const context = accountContext(connection);
  const shopAppId = account.config.appId;
  return { context, shopScope: shopScope(context, shopAppId), shopAppId };
}

export async function startPublishedProductBackfill(accountId: string): Promise<void> {
  const shop = await requiredShop(accountId);
  await extensionDb.transaction('rw', runs, async () => {
    const current = await runs.get(shop.shopScope);
    if (current && current.stage !== 'done') {
      await runs.update(current.shopScope, { nextAt: Date.now() });
      return;
    }
    await runs.put({ ...shop, id: crypto.randomUUID(), stage: 'online', cursor: '', nextAt: Date.now() });
  });
  notify();
  wakePublishedProductSync();
}

/** 只读索引计数，历史商品正文和队列不经过扩展消息。 */
export async function getPublishedProductBackfillStatus(accountId: string): Promise<PublishedProductBackfillStatus | null> {
  const { shopScope } = await requiredShop(accountId);
  return extensionDb.transaction('r', runs, tasks, async () => {
    const run = await runs.get(shopScope);
    if (!run) return null;
    const count = (phase: PublishedProductSyncPhase) => tasks.where('[runId+phase]').equals([run.id, phase]).count();
    const [synced, missingSource, checking, pending, failed, unpublished] = await Promise.all(
      (['synced', 'missingSource', 'checking', 'pending', 'error', 'unpublished'] as const).map(count),
    );
    return {
      scanning: run.stage !== 'done', issue: run.issue, synced, missingSource, failed, unpublished,
      checked: synced + missingSource + checking + pending + failed + unpublished, pending: checking + pending,
    };
  });
}

export async function getPublishedProductStatuses(
  records: Array<{ accountId: string; productId?: string }>,
): Promise<Array<PublishedProductSyncStatus | undefined>> {
  const connection = await getShopCloudConnection();
  if (!connection) return records.map(() => undefined);
  const context = accountContext(connection);
  const accounts = new Map((await getAccounts()).map(account => [account.id, account.config.appId]));
  return Promise.all(records.map(async record => {
    const appId = accounts.get(record.accountId);
    if (!appId || !record.productId) return;
    const task = await tasks.get([shopScope(context, appId), record.productId]);
    return task && { phase: task.phase, state: task.observed?.state, issue: task.issue };
  }));
}

async function scanHistory(run: PublishedProductBackfillRun, accountId: string, { getClient }: SyncDependencies) {
  if (run.stage === 'done') return;
  try {
    const client = await getClient(accountId);
    const page = await client.getPublishedProducts(run.stage, run.cursor);
    if (page.hasMore && page.nextKey === run.cursor) throw new Error('微信分页游标未前进');
    await extensionDb.transaction('rw', runs, tasks, async () => {
      const current = await runs.get(run.shopScope);
      if (current?.id !== run.id || current.stage !== run.stage || current.cursor !== run.cursor) return;
      const ids = [...new Set(page.productIds.map(String))].filter(id => /^\d{1,30}$/u.test(id));
      const existing = await tasks.bulkGet(ids.map(id => [run.shopScope, id]));
      const changes = ids.flatMap((id, index): PublishedProductTask[] => {
        const previous = existing[index];
        if (previous?.runId === run.id) return [];
        // 已确认待传的商品先补传，避免一轮历史扫描把它重新变成依赖微信的待查任务。
        if (previous?.operation === 'upload' && previous.observed) {
          return [{ ...previous, runId: run.id, nextAt: Date.now(), version: crypto.randomUUID() }];
        }
        return [{
          ...schedule(run.context, run.shopAppId, id), runId: run.id, observed: previous?.observed,
        }];
      });
      await tasks.bulkPut(changes);
      const stage = page.hasMore ? run.stage : run.stage === 'online' ? 'offline' : 'done';
      await runs.put({ ...run, stage, cursor: page.nextKey || '', nextAt: stage === 'done' ? undefined : Date.now(), issue: undefined });
    });
  } catch {
    await runs.update(run.shopScope, { nextAt: Date.now() + 5 * MINUTE, issue: '暂时无法读取微信商品列表，将自动重试。请检查店铺授权。' });
  }
}

/** 旧记录只按同一店铺和微信商品 ID 匹配，冲突的来源留给已有云端记录。 */
function readTrustedSource(sourceUrl: string | undefined, copyId: string): LocalSource | undefined {
  const [platform, sourceItemId, extra] = copyId.split(':');
  if (extra !== undefined || (platform !== 'taobao' && platform !== 'tmall') ||
    !sourceItemId || !/^\d{1,32}$/u.test(sourceItemId)) return;
  const url = sourceUrl && URL.parse(sourceUrl);
  if (!url || !['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.port ||
    !url.pathname.endsWith('/item.htm') || url.searchParams.get('id') !== sourceItemId ||
    (platform === 'taobao' ? url.hostname !== 'item.taobao.com' : !url.hostname.endsWith('.tmall.com'))) return;
  const normalized = new URL(url.origin + url.pathname);
  normalized.searchParams.set('id', sourceItemId);
  const skuId = url.searchParams.get('skuId');
  if (skuId && /^\d{1,32}$/u.test(skuId)) normalized.searchParams.set('skuId', skuId);
  return { platform, sourceItemId, sourceUrl: normalized.href };
}

async function findSource(task: PublishedProductTask, accountId: string): Promise<LocalSource | undefined> {
  const { shopAppId, productId, context } = task;
  const association = await extensionDb.listingSourceSync.get([shopAppId, productId]);
  if (association?.destination && accountContext(association.destination) === context) {
    const trusted = readTrustedSource(association.sourceUrl, `${association.platform}:${association.sourceItemId}`);
    if (trusted) return trusted;
  }
  const current = await extensionDb.productCopyCreatedProducts.where('productId').equals(productId)
    .filter(row => row.accountId === accountId).first();
  const trusted = current && readTrustedSource(current.sourceUrl, current.copyId);
  if (trusted) return trusted;
  const sources = new Map<string, LocalSource>();
  await extensionDb.productPublishingAttempts.where('productId').equals(productId).each(row => {
    if (row.accountId !== accountId) return;
    const source = readTrustedSource(row.sourceUrl, row.copyId);
    if (source) sources.set(source.sourceUrl, source);
  });
  return sources.size === 1 ? sources.values().next().value : undefined;
}

async function uploadObservation(
  task: PublishedProductTask, accountId: string, connection: Connection, { request }: SyncDependencies,
): Promise<Partial<PublishedProductTask>> {
  const { shopAppId, productId, observed } = task;
  if (!observed) return { operation: 'check', nextAt: Date.now() };
  const source = await findSource(task, accountId);
  const response = await request(`${connection.baseUrl}/v1/listing-sources/published`, {
    method: 'PUT', redirect: 'error', signal: AbortSignal.timeout(8000),
    headers: { Authorization: `Bearer ${connection.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ shopAppId, productId, ...observed, source }),
  });
  const now = Date.now();
  if ([401, 403, 404].includes(response.status)) {
    return { phase: 'error', nextAt: now + 15 * MINUTE, issue: '云端暂未接受同步，请检查云账号、店铺绑定或服务版本。' };
  }
  if ([400, 409, 422].includes(response.status)) {
    return { phase: 'error', nextAt: undefined, issue: '服务端拒绝了商品数据，可在店铺管理重新补同步。' };
  }
  if (!response.ok) throw new Error('云端同步暂不可用');
  const receipt = await response.json() as { saved?: boolean; hasSource?: boolean };
  if (receipt.saved !== true || typeof receipt.hasSource !== 'boolean') throw new Error('缺少云端同步回执');
  return {
    phase: receipt.hasSource ? 'synced' : 'missingSource', operation: 'check',
    nextAt: now + DAY, attempts: 0, issue: undefined,
  };
}

async function checkPublication(task: PublishedProductTask, accountId: string, { getClient }: SyncDependencies): Promise<Partial<PublishedProductTask>> {
  const source = await extensionDb.listingSourceSync.get([task.shopAppId, task.productId]);
  if (!task.observed && source?.state === 'deleted') return { phase: 'unpublished', nextAt: undefined, issue: undefined };
  const client = await getClient(accountId);
  const result = await client.getPublication(task.productId).catch(error => {
    if (!task.observed && error instanceof ExternalRequestError && Number(error.code) === 10020052) return null;
    throw error;
  });
  const now = Date.now();
  if (!result) return { phase: 'unpublished', nextAt: undefined, attempts: 0, issue: undefined };
  if (result.publishedProduct) {
    const { title, state } = result.publishedProduct;
    const same = task.observed?.state === state && task.observed.title === title;
    if (same && task.phase === 'synced') return { nextAt: now + DAY, attempts: 0, issue: undefined };
    return { observed: { title, state, observedAt: now }, operation: 'upload', phase: 'pending', nextAt: now, attempts: 0, issue: undefined };
  }
  if (task.observed || result.state === 'online') {
    // 缺少正式版本的明确状态时保留最后一次已确认数据。
    throw new Error('微信暂未返回完整的正式商品信息');
  }
  if (result.state === 'rejected' || (task.runId && (result.state === 'draft' || result.status === 6))) {
    return { phase: 'unpublished', nextAt: undefined, attempts: 0, issue: undefined };
  }
  const isDraft = result.state === 'draft';
  const age = now - task.startedAt;
  return {
    phase: 'checking', attempts: 0, issue: undefined,
    nextAt: isDraft && age >= 7 * DAY ? undefined : now + (isDraft && age >= 30 * MINUTE ? 12 * 60 : 5) * MINUTE,
  };
}

async function processTask(task: PublishedProductTask, accountId: string, connection: Connection, dependencies: SyncDependencies) {
  let patch: Partial<PublishedProductTask>;
  try {
    patch = task.operation === 'check' ? await checkPublication(task, accountId, dependencies)
      : await uploadObservation(task, accountId, connection, dependencies);
  } catch {
    patch = {
      // 已确认上线的观测始终保留，云端异常只延后上传。
      attempts: task.attempts + 1,
      nextAt: Date.now() + Math.min(60, 2 ** Math.min(task.attempts, 6)) * MINUTE,
      phase: task.operation === 'upload' ? 'pending' :
        task.phase === 'synced' || task.phase === 'missingSource' ? task.phase : 'error',
      issue: task.operation === 'upload' ? '云端暂不可用，将自动补传。' : '暂时无法确认微信商品状态，将自动重试。',
    };
  }
  const key: [string, string] = [task.shopScope, task.productId];
  const stored = await extensionDb.transaction('rw', tasks, async () => {
    const latest = await tasks.get(key);
    if (latest?.version !== task.version) return;
    const updated = { ...latest, ...patch, version: crypto.randomUUID() };
    await tasks.put(updated);
    return updated;
  });
  return stored;
}

/** 单轮工作受时间和数量限制，微信观测先落本地，再尝试上传。 */
export async function flushPublishedProducts(dependencies = defaults) {
  const connection = await getShopCloudConnection();
  if (!connection) return;
  const context = accountContext(connection);
  const accounts = new Map((await getAccounts()).map(row => [row.config.appId, row.id]));
  const due = (now: number): [[string, number], [string, number]] => [[context, 0], [context, now]];
  const deadline = Date.now() + 15_000;
  const history = await runs.where('[context+nextAt]').between(...due(Date.now()), true, true)
    .filter(run => accounts.has(run.shopAppId)).first();
  if (history) await scanHistory(history, accounts.get(history.shopAppId)!, dependencies);
  const batch = await tasks.where('[context+nextAt]').between(...due(Date.now()), true, true)
    .filter(task => accounts.has(task.shopAppId)).limit(12).toArray();
  for (const task of batch) {
    if (Date.now() >= deadline) break;
    const latest = await getShopCloudConnection();
    if (!latest || accountContext(latest) !== context) break;
    const accountId = accounts.get(task.shopAppId)!;
    const stored = await processTask(task, accountId, latest, dependencies);
    if (task.operation === 'check' && stored?.operation === 'upload' && Date.now() < deadline) {
      const current = await getShopCloudConnection();
      if (current && accountContext(current) === context) await processTask(stored, accountId, current, dependencies);
    }
  }
  if (history || batch.length) notify();
}

export function wakePublishedProductSync() {
  if (running || !globalThis.chrome?.alarms) return;
  running = flushPublishedProducts().catch(() => logger.warn('正式商品同步暂不可用')).finally(() => { running = undefined; });
}

export function installPublishedProductSync() {
  chrome.alarms.onAlarm.addListener(alarm => { if (alarm.name === ALARM) wakePublishedProductSync(); });
  void chrome.alarms.getAll().then(alarms => {
    if (!alarms.some(alarm => alarm.name === ALARM)) return chrome.alarms.create(ALARM, { periodInMinutes: 1 });
  }).catch(() => logger.warn('无法建立正式商品同步闹钟'));
  wakePublishedProductSync();
}
