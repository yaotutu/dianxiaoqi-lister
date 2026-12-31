import type {
  ReturnNotificationChannelInput, ReturnNotificationInput, ReturnNotificationOverview,
} from '../../shared/return-notifications';
import type { ShopScope } from '../../shared/shop-binding';
import { getShopCloudConnection } from '../store/account-repository';
import { requestWishop } from './wishop-transport';

/** 用创建表单时的账号范围防止切换账号后误写设置，凭据沿用现有加密传输。 */
export async function requestReturnNotifications(
  scope: ShopScope, method: 'GET' | 'PUT' | 'POST' | 'DELETE',
  path: '' | '/test' | '/qq-binding' | `/qq-binding/${string}` = '',
  input?: ReturnNotificationInput | ReturnNotificationChannelInput,
): Promise<unknown> {
  const connection = await getShopCloudConnection();
  if (!connection || connection.userId !== scope?.userId || connection.baseUrl !== scope.baseUrl) {
    throw new Error('店小七账号已变化，请重新打开退货通知');
  }
  const response = await requestWishop(`${connection.baseUrl}/v1/return-notifications${path}`, {
    method, signal: AbortSignal.timeout(path === '/test' ? 45_000 : 15_000),
    headers: { Authorization: `Bearer ${connection.token}`, 'X-Wishop-User-Id': connection.userId,
      ...(input ? { 'Content-Type': 'application/json' } : {}) },
    body: input ? JSON.stringify(input) : undefined,
  });
  const result = await response.json().catch(() => undefined);
  if (!response.ok || !result) throw new Error(result?.error?.message || '退货通知服务暂不可用');
  return result;
}

export const readReturnNotifications = (scope: ShopScope) =>
  requestReturnNotifications(scope, 'GET') as Promise<ReturnNotificationOverview>;
