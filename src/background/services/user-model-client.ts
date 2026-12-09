import type { UserModelConfiguration, UserModelInput } from '../../shared/user-model';
import { getShopCloudConnection } from '../store/account-repository';
import { requestWishop } from './wishop-transport';

/** 自有模型凭据只经现有加密链路发送，工作台只读取非敏感配置。 */
export async function requestUserModel(method: 'GET' | 'PUT' | 'DELETE', input?: UserModelInput) {
  const connection = await getShopCloudConnection();
  if (!connection) throw new Error('请先绑定店小七账号');
  const response = await requestWishop(`${connection.baseUrl}/v1/user-model`, {
    method, signal: AbortSignal.timeout(15_000),
    headers: {
      Authorization: `Bearer ${connection.token}`,
      'X-Wishop-User-Id': connection.userId,
      ...(input ? { 'Content-Type': 'application/json' } : {}),
    },
    body: input ? JSON.stringify(input) : undefined,
  });
  const payload = await response.json() as { configuration: UserModelConfiguration | null; error?: { message?: string } };
  if (!response.ok) throw new Error(payload.error?.message || '自有模型配置请求失败');
  return payload.configuration;
}
