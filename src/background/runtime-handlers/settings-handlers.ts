import type { UserModelInput } from '../../shared/user-model';
import type { ShopScope } from '../../shared/shop-binding';
import type { ReturnNotificationChannelInput, ReturnNotificationInput } from '../../shared/return-notifications';
import { readReturnNotifications, requestReturnNotifications } from '../services/return-notification-client';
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
    'returnNotifications:read': ([scope]) => readReturnNotifications(scope as ShopScope),
    'returnNotifications:save': ([scope, input]) => requestReturnNotifications(scope as ShopScope, 'PUT', '', input as ReturnNotificationInput),
    'returnNotifications:test': ([scope, input]) => requestReturnNotifications(scope as ShopScope, 'POST', '/test', input as ReturnNotificationChannelInput),
    'returnNotifications:startQQBinding': ([scope]) => requestReturnNotifications(scope as ShopScope, 'POST', '/qq-binding'),
    'returnNotifications:readQQBinding': ([scope, sessionId]) =>
      requestReturnNotifications(scope as ShopScope, 'GET', `/qq-binding/${encodeURIComponent(String(sessionId))}`),
    'returnNotifications:removeQQBinding': ([scope]) => requestReturnNotifications(scope as ShopScope, 'DELETE', '/qq-binding'),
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
