import type { ProductCopyCreatedProductRecord, ProductCopyPublication, ProductCopyRecord, WxProductDraftCreationResult } from '../../shared/types.ts';
import { extensionDb } from '../db/extension-db.ts';
import { indexPublishingDraft } from '../db/publishing-index.ts';

function createdProductId(accountId: string, copyId: string): string {
  return `${accountId}:${copyId}`;
}

function parseCopyIdentity(copyId: string): Pick<ProductCopyCreatedProductRecord, 'platform' | 'itemId'> {
  const [platform, ...itemParts] = copyId.split(':');
  return {
    platform: platform === 'tmall' ? 'tmall' : 'taobao',
    itemId: itemParts.join(':').trim() || copyId,
  };
}

/**
 * 复制完成记录代表“这个淘宝商品已经在某个微信账号下创建过商品草稿”。
 * 它和采集快照分开保存，避免把只采集未创建的商品误判为重复复制。
 */
export async function saveProductCopyCreatedProduct(
  result: WxProductDraftCreationResult,
  source?: ProductCopyRecord | null,
): Promise<ProductCopyCreatedProductRecord> {
  const now = Date.now();
  const identity = source?.identity || parseCopyIdentity(result.copyId);
  const record: ProductCopyCreatedProductRecord = {
    id: createdProductId(result.accountId, result.copyId),
    accountId: result.accountId,
    copyId: result.copyId,
    platform: identity.platform,
    itemId: identity.itemId,
    sourceUrl: source?.sourceUrl || '',
    title: source?.title || result.productId,
    productId: result.productId,
    ...(result.skuReconciliation ? { skuVerified: result.skuReconciliation.status === 'verified' } : {}),
    createdAt: now,
    updatedAt: now,
  };
  const table = extensionDb.productCopyCreatedProducts;
  const index = extensionDb.productPublishingSummaries;
  await extensionDb.transaction('rw', table, index, async () => {
    const previous = await table.get(record.id);
    if (previous && previous.productId !== record.productId) await indexPublishingDraft(index, previous, false);
    await table.put(record);
    await indexPublishingDraft(index, record, true);
  });
  return record;
}

export async function getProductCopyCreatedProduct(
  accountId: string,
  copyId: string,
): Promise<ProductCopyCreatedProductRecord | null> {
  return await extensionDb.productCopyCreatedProducts.get(createdProductId(accountId, copyId)) || null;
}

export async function removeProductCopyCreatedProduct(accountId: string, copyId: string, productId?: string): Promise<void> {
  const table = extensionDb.productCopyCreatedProducts;
  const index = extensionDb.productPublishingSummaries;
  const id = createdProductId(accountId, copyId);
  // 删除微信草稿期间允许同一来源重新上货，因此只清理被删的微信商品映射。
  await extensionDb.transaction('rw', table, index, async () => {
    const record = await table.get(id);
    if (!record || (productId !== undefined && record.productId !== productId)) return;
    await table.delete(id);
    await indexPublishingDraft(index, record, false);
  });
}

/** 按店铺查询，每个本地商品在同一家店对应一条当前发布记录。 */
export async function listProductCopyCreatedProducts(accountId: string): Promise<ProductCopyCreatedProductRecord[]> {
  return (await extensionDb.productCopyCreatedProducts.where('accountId').equals(accountId).toArray())
    .sort((left, right) => right.updatedAt - left.updatedAt);
}

/** 用本地商品 ID 查询它在各店铺的独立上架记录。 */
export async function listCreatedProductsForCopy(copyId: string): Promise<ProductCopyCreatedProductRecord[]> {
  return (await extensionDb.productCopyCreatedProducts.where('copyId').equals(copyId).toArray())
    .sort((left, right) => right.updatedAt - left.updatedAt);
}

/** 网络请求结束时只更新它对应的微信商品，防止覆盖后来创建的草稿。 */
export async function saveProductCopyPublication(
  accountId: string, copyId: string, productId: string, publication: ProductCopyPublication,
): Promise<void> {
  const table = extensionDb.productCopyCreatedProducts;
  const index = extensionDb.productPublishingSummaries;
  await extensionDb.transaction('rw', table, index, async () => {
    const id = createdProductId(accountId, copyId);
    const record = await table.get(id);
    if (record?.productId !== productId) return;
    const updated = { ...record, publication, updatedAt: Date.now() };
    await table.put(updated);
    await indexPublishingDraft(index, updated, true);
  });
}
