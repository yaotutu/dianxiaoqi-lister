import type { UserModelInput } from '../../shared/user-model';
import { requestUserModel } from '../services/user-model-client';
import { refreshAfterShopAccountChange } from '../services/shop-binding-service';
/** 全局设置读取、更新与服务端凭据验证。 */
import type { AppSettingsPatch, WishopServerConnectionTestInput } from '../../shared/settings';
import { getWishopListerProfile } from '../services/wishop-account-client';
import { testWishopServerConnection } from '../services/wishop-category-client';
import { getAppSettings, updateAppSettings } from '../store/settings-repository';
import type { RuntimeHandlerMap } from '../router/runtime-router';

export function createSettingsRuntimeHandlers(): RuntimeHandlerMap {
  return {
    'settings:getUserModel': () => requestUserModel('GET'),
    'settings:saveUserModel': ([input]) => requestUserModel('PUT', input as UserModelInput),
    'settings:removeUserModel': () => requestUserModel('DELETE'),
    async 'settings:get'() {
      return getAppSettings();
    },
    async 'settings:update'(args) {
      const patch = args[0] as AppSettingsPatch;
      const settings = await updateAppSettings(patch);
      if (patch.wishopServer) {
        void chrome.runtime.sendMessage({ type: 'event', event: 'accounts:changed', payload: null }).catch(() => {});
        void refreshAfterShopAccountChange().catch(() => {});
      }
      return settings;
    },
    async 'settings:getWishopProfile'() {
      return getWishopListerProfile((await getAppSettings()).wishopServer);
    },
    async 'settings:testWishopServer'(args) {
      return testWishopServerConnection(args[0] as WishopServerConnectionTestInput);
    },
  };
}
