import type { ProductCopyRecord, TaobaoProductSkuMatrixItem } from '../../shared/types.ts';
import { collectionFieldLabels } from '../../shared/product-collection-fields.ts';
import { createCatalogSubmission, wakeCatalogSync } from '../services/product-catalog-sync.ts';
import { createDiagnosticLogger } from '../logging/diagnostic-logger.ts';
import { extensionDb } from '../db/extension-db.ts';

const logger = createDiagnosticLogger({ domain: 'productCopy', component: 'catalog-outbox' });

function collectionId(listing: Pick<ProductCopyRecord, 'identity'>): string {
  return `${listing.identity.platform}:${listing.identity.itemId}`;
}

function hasSkuPrice(sku: TaobaoProductSkuMatrixItem): boolean {
  return (typeof sku.priceMoney === 'number' && Number.isFinite(sku.priceMoney) && sku.priceMoney > 0)
    || /\d/u.test(sku.priceText);
}

function hasSkuStock(sku: TaobaoProductSkuMatrixItem): boolean {
  return (typeof sku.quantity === 'number' && Number.isFinite(sku.quantity) && sku.quantity >= 0)
    || /\d|无货|缺货|售罄/u.test(sku.stockText);
}

/** 在入库和读取旧记录时使用同一套采集缺项标准。 */
function withCollectionGaps(listing: ProductCopyRecord): ProductCopyRecord {
  const gaps = (listing.missingFields ?? []).filter(field => !Object.hasOwn(collectionFieldLabels, field));
  const source = listing.category.source;
  if (!source?.id?.trim()) gaps.push('sourceCategory');
  else if (!source.path?.some(level => level.trim())) gaps.push('sourceCategoryPath');
  if (!listing.title.trim()) gaps.push('title');
  if (!listing.images.main.length) gaps.push('mainImages');
  if (!listing.images.detail.length) gaps.push('detailImages');
  if (!listing.params.length) gaps.push('productParams');
  const skus = listing.sku.matrix;
  if (!skus.length) gaps.push('skuMatrix');
  if (skus.some(sku => !hasSkuPrice(sku))) gaps.push('skuPrice');
  if (skus.some(sku => !hasSkuStock(sku))) gaps.push('skuStock');
  if (!/\d/u.test(listing.price.rangeText) && !skus.some(hasSkuPrice)) gaps.push('price');
  return { ...listing, missingFields: gaps };
}

/**
 * 采集结果以后会作为微信小店草稿箱商品的来源数据，所以这里按平台商品 ID 覆盖保存。
 * 同一个淘宝商品多次采集时保留最新数据，避免 UI 和后续复制商品流程出现多个候选版本。
 */
export async function saveProductCopyRecord(input: ProductCopyRecord): Promise<ProductCopyRecord> {
  const now = Date.now();
  const id = collectionId(input);
  const existing = await extensionDb.productCopyRecords.get(id);
  const listing = withCollectionGaps({
    ...input,
    id,
    updatedAt: input.updatedAt || now,
    collectedAt: input.collectedAt || existing?.collectedAt || now,
  });
  try {
    const task = createCatalogSubmission(listing);
    if (task) {
      await extensionDb.transaction('rw', extensionDb.productCopyRecords, extensionDb.productCatalogOutbox, async () => {
        await extensionDb.productCopyRecords.put(listing);
        await extensionDb.productCatalogOutbox.add(task);
      });
      await logger.info('采集已保存并加入云商品队列', { productId: id, taskId: task.taskId });
      wakeCatalogSync();
      return listing;
    }
  } catch {
    // 队列不可用时继续使用原来的本地保存路径，采集结果无需等待云端。
    logger.warn('无法保存商品同步任务', { id });
  }
  await extensionDb.productCopyRecords.put(listing);
  await logger.info('采集已保存到本机', { productId: id });
  return listing;
}

export async function listProductCopyRecords(): Promise<ProductCopyRecord[]> {
  const listings = await extensionDb.productCopyRecords
    .orderBy('updatedAt')
    .reverse()
    .toArray();
  return listings.map(withCollectionGaps);
}

export async function getProductCopyRecord(id: string): Promise<ProductCopyRecord | null> {
  const listing = await extensionDb.productCopyRecords.get(id);
  return listing ? withCollectionGaps(listing) : null;
}

export async function removeProductCopyRecord(id: string): Promise<void> {
  await extensionDb.productCopyRecords.delete(id);
}
