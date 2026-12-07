import { requestWishop } from './wishop-transport.ts';
import type { ListingSource, ListingSourceSyncRecord } from '../../shared/listing-source.ts';
import type { ProductCopyRecord } from '../../shared/types.ts';
import { normalizeWishopServerBaseUrl } from '../../shared/wishop-server.ts';
import Dexie from 'dexie';
import { extensionDb } from '../db/extension-db.ts';
import { createDiagnosticLogger } from '../logging/diagnostic-logger.ts';

const ALARM = 'listing-source-sync';
const logger = createDiagnosticLogger({ domain: 'productCopy', component: 'listing-source-sync' });
let running: Promise<void> | undefined;

async function configuredConnection() {
  const { getAppSettings } = await import('../store/settings-repository.ts');
  const { wishopServer } = await getAppSettings();
  if (!wishopServer.userId || !wishopServer.token) return;
  const { userId, token } = wishopServer;
  return { baseUrl: normalizeWishopServerBaseUrl(wishopServer.baseUrl), userId, token };
}

/** 固定上货时的业务账号和环境，令牌轮换后仍可以补传。 */
export async function getListingSourceDestination(): Promise<ListingSourceSyncRecord['destination']> {
  const connection = await configuredConnection();
  return connection && { baseUrl: connection.baseUrl, userId: connection.userId };
}

/** 本地关联就是待同步记录，微信返回 ID 后先写入，后续对账失败也可以补传。 */
export async function recordListingSource(
  shopAppId: string, productId: string, source: ProductCopyRecord,
  destination?: ListingSourceSyncRecord['destination'],
): Promise<void> {
  const table = extensionDb.listingSourceSync;
  await extensionDb.transaction('rw', table, async () => {
    const existing = await table.get([shopAppId, productId]);
    if (existing) return;
    const now = Date.now();
    await table.add({
      shopAppId, productId, platform: source.identity.platform, sourceItemId: source.identity.itemId,
      sourceUrl: source.sourceUrl, state: 'created', createdAt: now, destination, nextAt: now, attempts: 0,
    });
  });
  wakeListingSourceSync();
}

/** 保留来源，仅排队同步删除状态。微信确认成功后调用。 */
export async function markListingSourceDeleted(shopAppId: string, productId: string): Promise<void> {
  const table = extensionDb.listingSourceSync;
  await extensionDb.transaction('rw', table, async () => {
    const existing = await table.get([shopAppId, productId]);
    if (existing?.state === 'created') {
      await table.put({ ...existing, state: 'deleted', nextAt: Date.now(), attempts: 0 });
    }
  });
  wakeListingSourceSync();
}

async function flush() {
  const connection = await configuredConnection();
  if (!connection) return;
  const { baseUrl, userId, token } = connection;
  const table = extensionDb.listingSourceSync;
  const tasks = await table.where('nextAt').between(Dexie.minKey, Date.now(), true, true).filter(task =>
    !task.destination || (task.destination.userId === userId && task.destination.baseUrl === baseUrl),
  ).limit(10).toArray();

  for (const task of tasks) {
    const key: [string, string] = [task.shopAppId, task.productId];
    if (!task.destination) await table.update(key, { destination: { baseUrl, userId } });
    const { shopAppId, productId, platform, sourceItemId, sourceUrl, state, createdAt } = task;
    const payload: ListingSource = { shopAppId, productId, platform, sourceItemId, sourceUrl, state, createdAt };
    const response = await requestWishop(`${baseUrl}/v1/listing-sources`, {
      method: 'PUT',
      redirect: 'error',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(10000),
    }).catch(() => undefined);
    const status = response?.status;
    const permanent = status === 400 || status === 409 || status === 422;
    await extensionDb.transaction('rw', table, async () => {
      const current = await table.get(key);
      // 删除与同步并发时，创建回执不能清掉更新的删除任务。
      if (current?.state !== state) return;
      const attempts = task.attempts + 1;
      await table.put({
        ...current,
        attempts,
        nextAt: response?.ok || permanent ? undefined : Date.now() + Math.min(3600, 30 * 2 ** Math.min(attempts, 7)) * 1000,
      });
    });
    if (permanent) logger.warn('服务端拒绝保存商品关联', { shopAppId, productId, status });
    if (status === 401 || status === 403 || status === 429) break;
  }
}

export function wakeListingSourceSync(): void {
  if (running || typeof chrome === 'undefined' || !chrome.alarms) return;
  running = flush().catch(() => logger.warn('商品来源关联同步暂不可用')).finally(() => { running = undefined; });
}

export function installListingSourceSync(): void {
  chrome.alarms.onAlarm.addListener(alarm => { if (alarm.name === ALARM) wakeListingSourceSync(); });
  void chrome.alarms.getAll().then(alarms => {
    if (!alarms.some(alarm => alarm.name === ALARM)) return chrome.alarms.create(ALARM, { periodInMinutes: 1 });
  }).catch(() => logger.warn('无法建立商品来源同步闹钟'));
  wakeListingSourceSync();
}
