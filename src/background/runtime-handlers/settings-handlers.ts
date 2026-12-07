/** 全局设置读取、更新与服务端凭据验证。 */
import type { AppSettingsPatch, WishopServerConnectionTestInput } from '../../shared/settings';
import { getWishopListerProfile } from '../services/wishop-account-client';
import { testWishopServerConnection } from '../services/wishop-category-client';
import { getAppSettings, updateAppSettings } from '../store/settings-repository';
import type { RuntimeHandlerMap } from '../router/runtime-router';

export function createSettingsRuntimeHandlers(): RuntimeHandlerMap {
  return {
    async 'settings:get'() {
      return getAppSettings();
    },
    async 'settings:update'(args) {
      return updateAppSettings(args[0] as AppSettingsPatch);
    },
    async 'settings:getWishopProfile'() {
      return getWishopListerProfile((await getAppSettings()).wishopServer);
    },
    async 'settings:testWishopServer'(args) {
      return testWishopServerConnection(args[0] as WishopServerConnectionTestInput);
    },
  };
}
