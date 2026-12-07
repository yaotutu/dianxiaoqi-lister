import Dexie from 'dexie';
import { normalizeWishopServerBaseUrl } from '../../shared/wishop-server.ts';
import { extensionDb } from '../db/extension-db.ts';
import { addAccount, enrollShopBackups } from '../store/account-repository.ts';
import { DuplicateAppIdError } from '../store/account-errors.ts';
import { getAppSettings } from '../store/settings-repository.ts';
import { requestWishop } from './wishop-transport.ts';

const alarmName = 'shop-backup-sync';
let running: Promise<void> | undefined;

async function connection() {
  const { wishopServer } = await getAppSettings();
  if (!wishopServer?.userId || !wishopServer?.token) return undefined;
  const { userId, token } = wishopServer;
  return { destination: { userId, baseUrl: normalizeWishopServerBaseUrl(wishopServer.baseUrl) }, token };
}

/** 新绑定时固定云账号归属。切换业务账号后，旧队列不会发给新账号。 */
export async function getShopBackupDestination() {
  return (await connection())?.destination;
}

function requestBackup(current: NonNullable<Awaited<ReturnType<typeof connection>>>, path = '', method = 'GET', body?: string) {
  const { destination, token } = current;
  return requestWishop(`${destination.baseUrl}/v1/shop-backups${path}`, {
    method, body, signal: AbortSignal.timeout(12_000),
    headers: {
      Authorization: `Bearer ${token}`,
      'X-Wishop-User-Id': destination.userId,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
  });
}

async function flush(): Promise<void> {
  const current = await connection();
  if (!current) return;
  const { baseUrl, userId } = current.destination;
  const table = extensionDb.shopBackupTasks;
  const tasks = await table.where('nextAt').between(Dexie.minKey, Date.now(), true, true)
    .filter(task => task.baseUrl === baseUrl && task.userId === userId).limit(12).toArray();
  for (const task of tasks) {
    const key: [string, string, string] = [baseUrl, userId, task.appId];
    if ((await table.get(key))?.revision !== task.revision) continue;
    const account = task.accountId ? await extensionDb.accounts.get(task.accountId) : undefined;
    // 店铺已改名、解绑或更换 AppID 时，让新任务负责处理旧任务的后续状态。
    if (task.accountId && account?.appId !== task.appId) continue;
    const body = account ? JSON.stringify({ name: account.name, appSecret: account.config.appSecret }) : undefined;
    const response = await requestBackup(current, `/${encodeURIComponent(task.appId)}`, account ? 'PUT' : 'DELETE', body)
      .catch(() => undefined);
    await extensionDb.transaction('rw', table, async () => {
      if ((await table.get(key))?.revision !== task.revision) return;
      if (response?.ok) await table.delete(key);
      else await table.update(key, {
        attempts: task.attempts + 1, nextAt: Date.now() + Math.min(3600, 30 * 2 ** Math.min(task.attempts, 7)) * 1000,
      });
    });
    if (response && [401, 403, 429].includes(response.status)) break;
  }
}

export function wakeShopBackupSync(): void {
  if (running) return;
  running = flush().catch(() => undefined).finally(() => { running = undefined; });
}

export function installShopBackupSync(): void {
  chrome.alarms.onAlarm.addListener(alarm => { if (alarm.name === alarmName) wakeShopBackupSync(); });
  void chrome.alarms.getAll().then(alarms => {
    if (!alarms.some(alarm => alarm.name === alarmName)) return chrome.alarms.create(alarmName, { periodInMinutes: 1 });
  }).catch(() => undefined);
  wakeShopBackupSync();
}

export async function backupExistingShops(): Promise<number> {
  const current = await connection();
  if (!current) throw new Error('请先在设置中配置云服务账号');
  const response = await requestBackup(current);
  if (!response.ok) throw new Error('云服务账号无法使用店铺备份，请检查账号设置');
  const count = await enrollShopBackups(current.destination);
  wakeShopBackupSync();
  return count;
}

/** 换机恢复只补齐缺少的店铺。云端恢复请求由插件后台处理。 */
export async function restoreBackedUpShops(): Promise<number> {
  const current = await connection();
  if (!current) throw new Error('请先在设置中配置云服务账号');
  const response = await requestBackup(current);
  if (!response.ok) throw new Error('读取云端店铺失败，请检查账号设置');
  const rows = await response.json() as { appId: string }[];
  const local = new Set((await extensionDb.accounts.toArray()).map(row => row.appId));
  const pending = await extensionDb.shopBackupTasks.toArray();
  const { baseUrl, userId } = current.destination;
  for (const task of pending) {
    if (task.baseUrl === baseUrl && task.userId === userId && !task.accountId) local.add(task.appId);
  }
  let count = 0;
  for (const row of rows) {
    if (local.has(row.appId)) continue;
    const detail = await requestBackup(current, `/${encodeURIComponent(row.appId)}`);
    if (detail.status === 404) continue;
    if (!detail.ok) throw new Error('部分店铺恢复失败。重新恢复会跳过已绑定的店铺');
    const { appId, appSecret, name } = await detail.json() as { appId: string; appSecret: string; name: string };
    try {
      await addAccount(name, { appId, appSecret }, current.destination, true);
      count++;
    } catch (error) {
      if (!(error instanceof DuplicateAppIdError)) throw error;
    }
  }
  return count;
}
