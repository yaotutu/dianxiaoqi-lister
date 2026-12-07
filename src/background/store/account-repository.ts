import type { ShopScope } from '../../shared/shop-binding.ts';
import type { Account, Config, FullAccount } from '../../shared/types';
import { normalizeWishopServerBaseUrl } from '../../shared/wishop-server.ts';
import { extensionDb, type AccountRecord } from '../db/extension-db.ts';
import { ensureAccountWorkspace } from './workspace-repository.ts';
import { getAppSettings } from './settings-repository.ts';

const ACTIVE_ACCOUNT_ID_KEY = 'activeAccountId';

export function toAccount({ id, name, config, createdAt }: AccountRecord): Account {
  return { id, name, config: { appId: config.appId, appSecret: '' }, createdAt };
}

export function belongsToShopScope(record: AccountRecord, scope?: ShopScope): boolean {
  return Boolean(scope && record.backupDestination?.userId === scope.userId &&
    record.backupDestination.baseUrl === scope.baseUrl);
}

export async function getShopCloudConnection() {
  const { wishopServer } = await getAppSettings();
  if (!wishopServer?.userId || !wishopServer.token) return;
  return {
    baseUrl: normalizeWishopServerBaseUrl(wishopServer.baseUrl),
    userId: wishopServer.userId,
    token: wishopServer.token,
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
  const scope = await getShopCloudConnection();
  return (await extensionDb.accounts.filter(record => belongsToShopScope(record, scope)).toArray()).map(toAccount);
}

export async function getAccount(accountId: string): Promise<FullAccount | undefined> {
  const account = await extensionDb.accounts.get(accountId);
  if (!account || !belongsToShopScope(account, await getShopCloudConnection())) return undefined;
  const workspace = await ensureAccountWorkspace(accountId);
  return {
    ...toAccount(account),
    config: account.config,
    productAuditConfig: workspace.productAuditConfig,
    productAuditLogs: [],
    violationLogs: [],
    productSources: workspace.productSources,
    orderAssociations: workspace.orderAssociations,
    realAddressCaches: workspace.realAddressCaches,
  };
}

export async function getActiveAccountId(): Promise<string> {
  const id = await getActiveAccountIdFromStorage();
  const accounts = await getAccounts();
  return accounts.find(account => account.id === id)?.id ?? accounts[0]?.id ?? '';
}

export async function setActiveAccountId(accountId: string): Promise<void> {
  await setActiveAccountIdInStorage(accountId);
}

export async function getConfig(accountId: string): Promise<Config> {
  const account = await getAccount(accountId);
  return account?.config || { appId: '', appSecret: '' };
}
