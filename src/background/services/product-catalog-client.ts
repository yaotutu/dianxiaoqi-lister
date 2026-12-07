import type { CatalogSnapshot, ProductCatalogPageResult } from '../../shared/product-catalog.ts';
import type { ProductCopyRecord } from '../../shared/types.ts';
import { normalizeWishopServerBaseUrl } from '../../shared/wishop-server.ts';
import { extensionDb } from '../db/extension-db.ts';

export async function getCatalogConnection() {
  const { getAppSettings } = await import('../store/settings-repository.ts');
  const { wishopServer } = await getAppSettings();
  const token = wishopServer?.token?.trim();
  if (!token) return null;
  return { baseUrl: normalizeWishopServerBaseUrl(wishopServer?.baseUrl), token };
}

export async function requestCatalog(
  connection: NonNullable<Awaited<ReturnType<typeof getCatalogConnection>>>,
  path: string,
  body?: string,
) {
  return fetch(`${connection.baseUrl}/v1/product-catalog${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${connection.token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body,
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
  });
}

async function readCatalog<T>(path: string): Promise<T> {
  const connection = await getCatalogConnection();
  if (!connection) throw new Error('请先在设置中配置店小七服务端令牌');
  const response = await requestCatalog(connection, path);
  if (!response.ok) throw new Error(`读取共享商品失败（${response.status}）`);
  return response.json();
}

export function listSharedProducts(after?: string): Promise<ProductCatalogPageResult> {
  return readCatalog(after ? `?after=${encodeURIComponent(after)}` : '');
}

/** 导入使用现有本地商品格式。已有本地版本保留，导入不重复触发同步。 */
export async function importSharedProduct(id: string): Promise<void> {
  if (!/^(taobao|tmall):\d{1,32}$/u.test(id)) throw new Error('共享商品 ID 无效');
  const { snapshot, updatedAt } = await readCatalog<{ snapshot: CatalogSnapshot; updatedAt: number }>(
    `/products/${encodeURIComponent(id)}`,
  );
  const host = snapshot.identity.platform === 'tmall' ? 'detail.tmall.com' : 'item.taobao.com';
  const url = `https://${host}/item.htm?id=${snapshot.identity.itemId}`;
  const listing: ProductCopyRecord = {
    ...snapshot, id, updatedAt, sourceUrl: url,
    identity: { ...snapshot.identity, url },
    images: { ...snapshot.images, assets: [] },
    diagnostics: { usedPageModel: false, usedDocumentFallback: false, sources: {}, warnings: [] },
  };
  await extensionDb.transaction('rw', extensionDb.productCopyRecords, async () => {
    if (!await extensionDb.productCopyRecords.get(id)) await extensionDb.productCopyRecords.add(listing);
    else throw new Error('本地已有该商品，可以直接上架');
  });
}
