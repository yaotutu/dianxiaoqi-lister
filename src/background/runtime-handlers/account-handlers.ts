/** 店铺绑定写入云端，工作台从当前云账号的本机缓存读取。 */
import {
  bindCloudShop, getShopSyncStatus, importLocalShops, listLocalShops, refreshCloudShops, unbindCloudShop, updateCloudShop,
} from '../services/shop-binding-service';
import type { Account, Config } from '../../shared/types';
import { getAccounts, getActiveAccountId, getConfig, setActiveAccountId } from '../store/account-repository';
import { getAccessToken } from '../wxshop/access-token-service';
import type { RuntimeHandlerMap } from '../router/runtime-router';
import { getPublishedProductBackfillStatus, startPublishedProductBackfill } from '../services/published-product-sync';

interface AccountHandlerDeps {
  /**
   * 账号被删后通知调用方。当前 product-copy-only 不再需要清 draft 分页（draft 域已删），
   * 保留钩子以备后续扩展。
   */
  onAccountRemoved?: (accountId: string) => void;
}

export function createAccountRuntimeHandlers(deps: AccountHandlerDeps = {}): RuntimeHandlerMap {
  return {
    async 'accounts:list'() {
      return getAccounts();
    },
    'accounts:refresh': () => refreshCloudShops(),
    'accounts:localShops': () => listLocalShops(),
    'accounts:syncStatus': () => getShopSyncStatus(),
    'publishedProducts:startBackfill': ([id]) => startPublishedProductBackfill(typeof id === 'string' ? id : ''),
    'publishedProducts:backfillStatus': ([id]) => getPublishedProductBackfillStatus(typeof id === 'string' ? id : ''),
    'accounts:importLocal': args => importLocalShops(...args as [string, string[]]),
    'accounts:add': args => bindCloudShop(...args as [string, Config]),
    async 'accounts:remove'(args) {
      const [accountId] = args as [string];
      await unbindCloudShop(accountId);
      deps.onAccountRemoved?.(accountId);
    },
    'accounts:update': args => updateCloudShop(...args as [string, Partial<Pick<Account, 'name' | 'config'>>]),
    async 'accounts:getActive'() {
      return getActiveAccountId();
    },
    async 'accounts:setActive'(args) {
      return setActiveAccountId(args[0] as string);
    },
    async 'config:get'(args) {
      return getConfig(args[0] as string);
    },
    async 'config:set'(args) {
      const [accountId, config] = args as [string, Config];
      await updateCloudShop(accountId, { config });
      try {
        await getAccessToken(accountId, true);
        return { success: true };
      } catch (error: any) {
        return { success: false, error: error.message };
      }
    },
  };
}
