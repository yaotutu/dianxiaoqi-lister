import { createDiagnosticLogger } from '../logging/diagnostic-logger.ts';
import type { LocalShopImportResult, ShopSyncStatus } from '../../shared/shop-binding.ts';
import type { Account, Config } from '../../shared/types.ts';
import { extensionDb, type AccountRecord } from '../db/extension-db.ts';
import { belongsToShopScope, getShopCloudConnection, toAccount } from '../store/account-repository.ts';
import { bindProductPublishingFreightTemplate, getProductCopyDefaultSettings } from '../store/product-copy-default-settings-repository.ts';
import { removeAccessToken } from '../wxshop/access-token-service.ts';
import { removeWxShopClients } from '../wxshop/client-registry.ts';
import { requestWishop } from './wishop-transport.ts';

type Connection = NonNullable<Awaited<ReturnType<typeof getShopCloudConnection>>>;
type FreightBinding = { expressTemplateId?: string | null; expressTemplateName?: string | null };
type CloudShop = Config & { name: string } & FreightBinding;
const alarm = 'cloud-shop-sync';
const logger = createDiagnosticLogger({ domain: 'store', component: 'shop-sync' });
let queue: Promise<unknown> = Promise.resolve();
let status: ShopSyncStatus = {};
let statusScope = '';
let pendingRefresh: Promise<void> | undefined;

/** 串行处理拉取与写入，避免旧快照覆盖刚完成的本机操作。 */
function serialize<T>(operation: () => Promise<T>): Promise<T> {
  const result = queue.then(operation);
  queue = result.catch(() => undefined);
  return result;
}

function notify(): void {
  void globalThis.chrome?.runtime?.sendMessage({ type: 'event', event: 'accounts:changed', payload: null }).catch(() => {});
}

async function requireConnection() {
  const current = await getShopCloudConnection();
  if (!current) throw new Error('请先在设置中配置云服务账号');
  return current;
}

function scopeKey(current: Connection) {
  return JSON.stringify([current.baseUrl, current.userId]);
}

async function assertCurrent(current: Connection) {
  const latest = await getShopCloudConnection();
  if (!latest || scopeKey(latest) !== scopeKey(current) || latest.token !== current.token) {
    throw new Error('云账号配置已变化，请重试');
  }
}

async function request(current: Connection, method = 'GET', appId?: string, shop?: CloudShop) {
  const path = appId === undefined ? '' : `/${encodeURIComponent(appId)}`;
  return requestWishop(`${current.baseUrl}/v1/shops${path}`, {
    method, signal: AbortSignal.timeout(12_000),
    headers: { Authorization: `Bearer ${current.token}`, 'X-Wishop-User-Id': current.userId,
      ...(shop ? { 'Content-Type': 'application/json' } : {}) },
    body: shop ? JSON.stringify({ name: shop.name, appSecret: shop.appSecret }) : undefined,
  });
}

async function requireOk(response: Response) {
  if (response.ok) return;
  const payload = await response.json().catch(() => undefined);
  throw new Error(payload?.error?.message ?? `店铺同步失败（${response.status}）`);
}

async function writeFreightBinding(current: Connection, appId: string, binding: FreightBinding, initialize = false) {
  const response = await requestWishop(`${current.baseUrl}/v1/shops/${encodeURIComponent(appId)}/freight-template`, {
    method: 'PUT', signal: AbortSignal.timeout(12_000),
    headers: { Authorization: `Bearer ${current.token}`, 'X-Wishop-User-Id': current.userId, 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...binding, initialize }),
  });
  await requireOk(response);
  return await response.json() as FreightBinding;
}

async function invalidateCredentials(id: string) {
  removeWxShopClients(id);
  await removeAccessToken(id);
}

/** 保留同一店铺的本地 ID，既有上货设置和日志继续引用原 ID。 */
async function applySnapshot(current: Connection, shops: CloudShop[], imported = new Map<string, AccountRecord>(), replace = true) {
  await assertCurrent(current);
  const invalidated = new Set<string>();
  const result = await extensionDb.transaction('rw', extensionDb.accounts, extensionDb.productCopyDefaultSettings, async () => {
    const local = await extensionDb.accounts.filter(row => belongsToShopScope(row, current)).toArray();
    const byAppId = new Map(local.map(row => [row.appId, row]));
    const online = new Set(shops.map(shop => shop.appId));
    if (replace) for (const row of local) {
      if (!online.has(row.appId)) {
        await extensionDb.accounts.delete(row.id);
        invalidated.add(row.id);
      }
    }
    const records = [];
    for (const { name, appId, appSecret, expressTemplateId, expressTemplateName } of shops) {
      const legacy = imported.get(appId);
      const previous = byAppId.get(appId) ?? legacy;
      if (legacy && legacy.id !== previous?.id) await extensionDb.accounts.delete(legacy.id);
      const now = Date.now();
      const record: AccountRecord = {
        id: previous?.id ?? crypto.randomUUID(), appId, name, config: { appId, appSecret },
        createdAt: previous?.createdAt ?? now, updatedAt: now,
        backupDestination: { baseUrl: current.baseUrl, userId: current.userId },
      };
      if (previous?.config.appSecret !== appSecret || previous?.config.appId !== appId || !previous?.backupDestination) {
        invalidated.add(record.id);
      }
      await extensionDb.accounts.put(record);
      if (expressTemplateId) {
        const settings = await getProductCopyDefaultSettings(record.id);
        if (settings.expressTemplateId !== expressTemplateId || settings.expressTemplateName !== (expressTemplateName || undefined)) {
          await bindProductPublishingFreightTemplate(record.id, expressTemplateId, expressTemplateName ?? undefined);
        }
      }
      records.push(toAccount(record));
    }
    return records;
  });
  await Promise.allSettled([...invalidated].map(invalidateCredentials));
  return result;
}

async function pull(current: Connection) {
  try {
    const response = await request(current);
    await requireOk(response);
    const shops = await response.json() as CloudShop[];
    const accounts = await applySnapshot(current, shops);
    // 已有设备的本机绑定补到云端。服务端原子判断空值，避免覆盖另一台设备刚保存的模板。
    for (const [index, shop] of shops.entries()) {
      if (shop.expressTemplateId !== null) continue;
      const account = accounts[index]!;
      const { expressTemplateId, expressTemplateName } = await getProductCopyDefaultSettings(account.id);
      if (!expressTemplateId || !/^\d{1,32}$/u.test(expressTemplateId)) continue;
      await assertCurrent(current);
      const binding = await writeFreightBinding(current, shop.appId, { expressTemplateId, expressTemplateName }, true);
      await assertCurrent(current);
      if (binding.expressTemplateId) {
        await bindProductPublishingFreightTemplate(account.id, binding.expressTemplateId, binding.expressTemplateName ?? undefined);
      }
    }
    status = { userId: current.userId, syncedAt: Date.now() };
  } catch (error) {
    await logger.warn('云端店铺列表同步失败');
    status = { userId: current.userId, syncedAt: statusScope === scopeKey(current) ? status.syncedAt : undefined,
      error: error instanceof Error ? error.message : '店铺同步失败' };
  }
  statusScope = scopeKey(current);
  notify();
}

export function refreshCloudShops(): Promise<void> {
  if (pendingRefresh) return pendingRefresh;
  pendingRefresh = serialize(async () => {
    const current = await getShopCloudConnection();
    if (current) await pull(current);
    else { status = {}; statusScope = ''; notify(); }
  }).finally(() => { pendingRefresh = undefined; });
  return pendingRefresh;
}

export async function refreshAfterShopAccountChange(): Promise<void> {
  await pendingRefresh?.catch(() => {});
  await refreshCloudShops();
}

export async function getShopSyncStatus(): Promise<ShopSyncStatus> {
  const current = await getShopCloudConnection();
  if (!current) return {};
  return statusScope === scopeKey(current) ? status : { userId: current.userId };
}

export function installShopBindingSync(): void {
  void chrome.alarms.clear('shop-backup-sync').catch(() => {});
  chrome.alarms.onAlarm.addListener(event => { if (event.name === alarm) void refreshCloudShops().catch(() => {}); });
  void chrome.alarms.getAll().then(alarms => {
    if (!alarms.some(item => item.name === alarm)) return chrome.alarms.create(alarm, { periodInMinutes: 1 });
  }).catch(() => {});
  void refreshCloudShops().catch(() => {});
}

async function findBoundShop(current: Connection, id: string) {
  const row = await extensionDb.accounts.get(id);
  if (!row || !belongsToShopScope(row, current)) throw new Error('该店铺不属于当前云账号');
  return row;
}

/** 显式选择先写云端，成功后再更新本机上架使用的缓存。 */
export function bindCloudFreightTemplate(id: string, expressTemplateId: string, expressTemplateName?: string) {
  return serialize(async () => {
    const current = await requireConnection();
    const row = await findBoundShop(current, id);
    await writeFreightBinding(current, row.appId, { expressTemplateId, expressTemplateName });
    await assertCurrent(current);
    const settings = await bindProductPublishingFreightTemplate(id, expressTemplateId, expressTemplateName);
    notify();
    return settings;
  });
}

export function bindCloudShop(name: string, config: Config): Promise<Account> {
  return serialize(async () => {
    const current = await requireConnection();
    const response = await request(current, 'POST', config.appId, { name, ...config });
    await requireOk(response);
    const [account] = await applySnapshot(current, [await response.json() as CloudShop], undefined, false);
    notify();
    return account!;
  });
}

export function updateCloudShop(id: string, patch: Partial<Pick<Account, 'name' | 'config'>>): Promise<void> {
  return serialize(async () => {
    const current = await requireConnection();
    const row = await findBoundShop(current, id);
    if (patch.config && patch.config.appId !== row.appId) throw new Error('请通过解绑后重新绑定来更换 AppID');
    const response = await request(current, 'PATCH', row.appId, { ...row.config, appSecret: patch.config?.appSecret || row.config.appSecret, name: patch.name ?? row.name });
    await requireOk(response);
    await applySnapshot(current, [await response.json() as CloudShop], undefined, false);
    notify();
  });
}

export function unbindCloudShop(id: string): Promise<void> {
  return serialize(async () => {
    const current = await requireConnection();
    const row = await findBoundShop(current, id);
    await requireOk(await request(current, 'DELETE', row.appId));
    await assertCurrent(current);
    await extensionDb.accounts.delete(id);
    await invalidateCredentials(id).catch(() => {});
    notify();
  });
}

export async function listLocalShops() {
  const current = await requireConnection();
  const rows = await extensionDb.accounts.filter(row => !row.backupDestination).toArray();
  return { userId: current.userId, scope: scopeKey(current), shops: rows.map(({ id, name, appId }) => ({ id, name, appId })) };
}

/** 只导入确认时选中的历史本机记录。服务器原子拒绝覆盖同 AppID。 */
export function importLocalShops(scope: string, ids: string[]): Promise<LocalShopImportResult> {
  return serialize(async () => {
    const current = await requireConnection();
    if (scope !== scopeKey(current)) throw new Error('云账号已变化，请重新确认');
    const result: LocalShopImportResult = { imported: 0, existing: 0, failures: [] };
    for (const row of await extensionDb.accounts.bulkGet([...new Set(ids)])) {
      if (!row || row.backupDestination) continue;
      try {
        await assertCurrent(current);
        let response = await request(current, 'POST', row.appId, { name: row.name, ...row.config });
        const existing = response.status === 409;
        if (existing) response = await request(current, 'GET', row.appId);
        await requireOk(response);
        await applySnapshot(current, [await response.json() as CloudShop], new Map([[row.appId, row]]), false);
        if (existing) result.existing++;
        else result.imported++;
      } catch (error) {
        result.failures.push({ name: row.name, reason: error instanceof Error ? error.message : '绑定失败' });
      }
    }
    notify();
    return result;
  });
}
