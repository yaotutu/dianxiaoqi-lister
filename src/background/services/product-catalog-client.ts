import { parseEditableProduct, type EditableProduct, type ProductVersions } from '../../shared/editable-product.ts';
import { requestWishop } from './wishop-transport.ts';
import type { CatalogProductSort, CatalogSnapshot, ProductCatalogPageResult } from '../../shared/product-catalog.ts';
import type { ProductCopyRecord } from '../../shared/types.ts';
import { normalizeWishopServerBaseUrl } from '../../shared/wishop-server.ts';
import { extensionDb } from '../db/extension-db.ts';
import { summarizeLocalProduct } from '../db/product-library-index.ts';

/** 归档索引随本次云商品读取使用，原始商品快照保持原样。 */
const cloudImageIndexes = new WeakMap<ProductCopyRecord, Record<string, string>>();

export function hasCatalogImageIndex(product: ProductCopyRecord): boolean {
  return cloudImageIndexes.has(product);
}

export async function getCatalogConnection() {
  const { getAppSettings } = await import('../store/settings-repository.ts');
  const { wishopServer } = await getAppSettings();
  const token = wishopServer?.token?.trim();
  if (!wishopServer?.userId || !token) return null;
  return { baseUrl: normalizeWishopServerBaseUrl(wishopServer?.baseUrl), token };
}

export async function requestCatalog(
  connection: NonNullable<Awaited<ReturnType<typeof getCatalogConnection>>>,
  path: string,
  body?: string,
  method = body ? 'POST' : 'GET',
) {
  return requestWishop(`${connection.baseUrl}/v1/product-catalog${path}`, {
    method,
    headers: { Authorization: `Bearer ${connection.token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body,
    redirect: 'error',
    signal: AbortSignal.timeout(body && path.includes('/images/') ? 45000 : 15000),
  });
}

async function readCatalog<T>(path: string): Promise<T> {
  const connection = await getCatalogConnection();
  if (!connection) throw new Error('请先在设置中配置用户 ID 和访问令牌');
  const response = await requestCatalog(connection, path);
  if (response.status === 403) throw new Error('当前账号未开通云端商品权限');
  if (!response.ok) throw new Error(`读取云端商品失败（${response.status}）`);
  return response.json();
}

export async function checkCloudProductAccess(): Promise<boolean> {
  const connection = await getCatalogConnection();
  if (!connection) return false;
  const response = await requestWishop(`${connection.baseUrl}/v1/system/products/lister`, {
    headers: { Authorization: `Bearer ${connection.token}` },
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
  });
  if (response.status === 401 || response.status === 403) return false;
  if (!response.ok) throw new Error('无法校验云端商品权限');
  const { access } = await response.json() as { access?: { enabled?: boolean; catalogRead?: boolean } };
  return access?.enabled === true && access.catalogRead === true;
}

export function listSharedProducts(after?: string, search?: string, sort?: CatalogProductSort): Promise<ProductCatalogPageResult> {
  const query = new URLSearchParams();
  if (after) query.set('after', after);
  if (search) query.set('search', search);
  if (sort) {
    query.set('sort', sort.field);
    query.set('direction', sort.direction);
  }
  return readCatalog(query.size ? `?${query}` : '');
}

/** 每次读取详情都用当前凭据向服务端取最新版本。 */
export async function getCloudProductVersions(id: string): Promise<ProductVersions> {
  if (!/^(taobao|tmall):\d{1,32}$/u.test(id)) throw new Error('共享商品 ID 无效');
  const { snapshot, original, assets, updatedAt, canEdit } = await readCatalog<{ snapshot: CatalogSnapshot; original?: EditableProduct; assets: Record<string, string>; updatedAt: number; canEdit: boolean }>(
    `/products/${encodeURIComponent(id)}`,
  );
  const host = snapshot.identity.platform === 'tmall' ? 'detail.tmall.com' : 'item.taobao.com';
  const url = snapshot.sourceUrl || `https://${host}/item.htm?id=${snapshot.identity.itemId}`;
  const product: ProductCopyRecord = {
    ...snapshot, id, updatedAt, sourceUrl: url,
    identity: { ...snapshot.identity, url },
    images: { ...snapshot.images, assets: [] },
    diagnostics: { usedPageModel: false, usedDocumentFallback: false, sources: {}, warnings: snapshot.collectionWarnings ?? [] },
  };
  cloudImageIndexes.set(product, assets);
  return { current: product, original, canEdit, archivedImages: assets };
}

export async function getCloudProduct(id: string) {
  return (await getCloudProductVersions(id)).current;
}

export async function editCloudProduct(id: string, updatedAt: number, input: unknown) {
  if (!/^(taobao|tmall):\d{1,32}$/u.test(id)) throw new Error('共享商品 ID 无效');
  const connection = await getCatalogConnection();
  if (!connection) throw new Error('请先配置云服务账号');
  const content = parseEditableProduct(input);
  const result = await requestCatalog(connection, `/products/${encodeURIComponent(id)}`, JSON.stringify({ content, updatedAt }), 'PATCH');
  if (!result.ok) {
    const payload = await result.json().catch(() => undefined) as { error?: { message?: string } } | undefined;
    throw new Error(payload?.error?.message || '云端商品保存失败');
  }
}

export async function readCatalogImage(product: ProductCopyRecord, sourceUrl: string): Promise<Blob | undefined> {
  const hash = cloudImageIndexes.get(product)?.[sourceUrl];
  return hash ? readCatalogImageByHash(hash) : undefined;
}

export async function readCatalogImageByHash(hash: string): Promise<Blob | undefined> {
  if (!/^[a-f0-9]{64}$/u.test(hash)) return;
  const connection = await getCatalogConnection();
  if (!connection) return;
  const response = await requestCatalog(connection, `/assets/${hash}`);
  if (!response.ok) throw new Error(`云端归档图片读取失败（${response.status}）`);
  return response.blob();
}

/** 显式导入保留已有本地版本，导入不重复触发同步。 */
export async function importSharedProduct(id: string): Promise<void> {
  const listing = await getCloudProduct(id);
  const records = extensionDb.productLibraryRecords;
  const summaries = extensionDb.productLibrarySummaries;
  await extensionDb.transaction('rw', records, summaries, async () => {
    if (await records.where('id').equals(id).count()) throw new Error('本地已有该商品，可以直接上架');
    await records.add({ id, updatedAt: listing.updatedAt, original: listing });
    await summaries.add(summarizeLocalProduct(listing));
  });
}
