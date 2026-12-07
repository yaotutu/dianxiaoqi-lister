import type { ShopBackupDestination } from '../../shared/shop-backup.ts';
import { v4 as uuidv4 } from 'uuid';
import type { Account, Config, FullAccount } from '../../shared/types';
import { extensionDb, type AccountRecord } from '../db/extension-db.ts';
import { DEFAULT_PRODUCT_AUDIT_CONFIG } from './core.ts';
import { ensureAccountWorkspace } from './workspace-repository.ts';
import { DuplicateAppIdError } from './account-errors.ts';

const ACTIVE_ACCOUNT_ID_KEY = 'activeAccountId';

/** 队列只引用本地店铺记录，避免再保存一份 AppSecret。未绑定 accountId 的任务是删除。 */
async function scheduleBackup(destination: ShopBackupDestination, appId: string, accountId?: string) {
  await extensionDb.shopBackupTasks.put({
    ...destination, appId, accountId, revision: crypto.randomUUID(), nextAt: Date.now(), attempts: 0,
  });
}

/** 已有店铺由用户发起一次云端备份，后续修改沿同一用户和服务地址同步。 */
export async function enrollShopBackups(destination: ShopBackupDestination): Promise<number> {
  return extensionDb.transaction('rw', extensionDb.accounts, extensionDb.shopBackupTasks, async () => {
    const candidates = await extensionDb.accounts.filter(record => !record.backupDestination || (
      record.backupDestination.userId === destination.userId && record.backupDestination.baseUrl === destination.baseUrl
    )).toArray();
    for (const account of candidates) {
      await extensionDb.accounts.update(account.id, { backupDestination: destination });
      await scheduleBackup(destination, account.appId, account.id);
    }
    return candidates.length;
  });
}

function toAccount(record: AccountRecord): Account {
  return {
    id: record.id,
    name: record.name,
    config: record.config,
    createdAt: record.createdAt,
  };
}

async function getActiveAccountIdFromStorage(): Promise<string> {
  if (!globalThis.chrome?.storage?.local) return '';
  const data = await chrome.storage.local.get(ACTIVE_ACCOUNT_ID_KEY);
  return typeof data[ACTIVE_ACCOUNT_ID_KEY] === 'string' ? data[ACTIVE_ACCOUNT_ID_KEY] : '';
}

async function setActiveAccountIdInStorage(accountId: string): Promise<void> {
  if (!globalThis.chrome?.storage?.local) return;
  await chrome.storage.local.set({ [ACTIVE_ACCOUNT_ID_KEY]: accountId });
}

export async function getAccounts(): Promise<Account[]> {
  const accounts = await extensionDb.accounts.toArray();
  return accounts.map(toAccount);
}

export async function getAccount(accountId: string): Promise<FullAccount | undefined> {
  const account = await extensionDb.accounts.get(accountId);
  if (!account) return undefined;
  const workspace = await ensureAccountWorkspace(accountId);
  return {
    ...toAccount(account),
    productAuditConfig: workspace.productAuditConfig,
    productAuditLogs: [],
    violationLogs: [],
    productSources: workspace.productSources,
    orderAssociations: workspace.orderAssociations,
    realAddressCaches: workspace.realAddressCaches,
  };
}

export async function addAccount(name: string, config: Config, backupDestination?: ShopBackupDestination, restored = false): Promise<FullAccount> {
  const timestamp = Date.now();
  const account: FullAccount = {
    id: uuidv4(),
    name,
    config,
    productAuditConfig: DEFAULT_PRODUCT_AUDIT_CONFIG,
    productAuditLogs: [],
    violationLogs: [],
    productSources: [],
    orderAssociations: [],
    realAddressCaches: [],
    createdAt: timestamp,
  };
  await extensionDb.transaction('rw', extensionDb.accounts, extensionDb.accountWorkspaces, extensionDb.shopBackupTasks, async () => {
    // 按 appId 查重：Dexie 的 accounts 表把 appId 声明为普通索引（非唯一），
    // 所以同一 appId 在数据层可以并存多条；这里在事务内显式拒绝重复新增，
    // 既兜住批量导入的并发/二次提交，也防止「添加店铺」弹窗重复提交。
    const existing = await extensionDb.accounts.where('appId').equals(config.appId).first();
    if (existing) {
      throw new DuplicateAppIdError({ appId: config.appId, existingName: existing.name });
    }
    await extensionDb.accounts.put({
      id: account.id,
      appId: config.appId,
      name,
      config,
      createdAt: timestamp,
      updatedAt: timestamp,
      backupDestination,
    });
    if (backupDestination && !restored) await scheduleBackup(backupDestination, config.appId, account.id);
    await ensureAccountWorkspace(account.id);
  });
  if (!(await getActiveAccountId())) await setActiveAccountId(account.id);
  return account;
}

export async function removeAccount(accountId: string): Promise<void> {
  await extensionDb.transaction(
    'rw',
    [
      extensionDb.accounts,
      extensionDb.accountWorkspaces,
      extensionDb.orders,
      extensionDb.accountLogs,
      extensionDb.accountSyncStates,
      extensionDb.shopBackupTasks,
    ],
    async () => {
      const account = await extensionDb.accounts.get(accountId);
      if (account?.backupDestination) await scheduleBackup(account.backupDestination, account.appId);
      await extensionDb.accounts.delete(accountId);
      await extensionDb.accountWorkspaces.delete(accountId);
      await extensionDb.orders.where('accountId').equals(accountId).delete();
      await extensionDb.accountLogs.where('accountId').equals(accountId).delete();
      await extensionDb.accountSyncStates.delete(accountId);
    },
  );
  if ((await getActiveAccountId()) === accountId) {
    const first = (await getAccounts())[0]?.id || '';
    await setActiveAccountId(first);
  }
}

export async function updateAccount(accountId: string, patch: Partial<Pick<FullAccount, 'name' | 'config'>>): Promise<void> {
  await extensionDb.transaction('rw', extensionDb.accounts, extensionDb.shopBackupTasks, async () => {
    const account = await extensionDb.accounts.get(accountId);
    if (!account) return;
    const appId = patch.config?.appId ?? account.appId;
    if (appId !== account.appId) {
      const existing = await extensionDb.accounts.where('appId').equals(appId).first();
      if (existing) throw new DuplicateAppIdError({ appId, existingName: existing.name });
      if (account.backupDestination) await scheduleBackup(account.backupDestination, account.appId);
    }
    await extensionDb.accounts.put({
      ...account,
      name: patch.name ?? account.name,
      config: patch.config ?? account.config,
      appId,
      updatedAt: Date.now(),
    });
    if (account.backupDestination) await scheduleBackup(account.backupDestination, appId, account.id);
  });
}

export async function getActiveAccountId(): Promise<string> {
  return getActiveAccountIdFromStorage();
}

export async function setActiveAccountId(accountId: string): Promise<void> {
  await setActiveAccountIdInStorage(accountId);
}

export async function getConfig(accountId: string): Promise<Config> {
  const account = await getAccount(accountId);
  return account?.config || { appId: '', appSecret: '' };
}

export async function setConfig(accountId: string, config: Config): Promise<void> {
  await updateAccount(accountId, { config });
}
