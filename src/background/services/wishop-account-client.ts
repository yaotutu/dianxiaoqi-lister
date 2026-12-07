import { requestWishop } from './wishop-transport.ts';
import type { WishopListerProfile, WishopServerSettings } from '../../shared/settings.ts';
import { normalizeWishopServerBaseUrl } from '../../shared/wishop-server.ts';

/** 个人资料用已保存的令牌读取，校验当前身份与配置一致。 */
export async function getWishopListerProfile(
  { baseUrl, userId, token }: WishopServerSettings,
  fetcher: typeof fetch = requestWishop,
): Promise<WishopListerProfile> {
  if (!userId || !token) throw new Error('请先配置用户 ID 和访问令牌');
  const response = await fetcher(`${normalizeWishopServerBaseUrl(baseUrl)}/v1/system/products/lister`, {
    headers: { Authorization: `Bearer ${token}` },
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
  });
  if (response.status === 401 || response.status === 403) throw new Error('账号或访问令牌已失效，请重新配置');
  if (!response.ok) throw new Error(`无法读取账号资料（${response.status}）`);

  const profile = await response.json() as WishopListerProfile;
  if (profile.user?.id !== userId) throw new Error('服务端返回的账号与配置不一致');
  return profile;
}
