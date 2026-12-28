import type { Transaction } from 'dexie';
import type { ProductLibraryRow } from '../../shared/product-catalog.ts';
import type { ProductCopyRecord, TaobaoProductSkuMatrixItem } from '../../shared/types.ts';
import { collectionFieldLabels } from '../../shared/product-collection-fields.ts';

export interface StoredLocalProduct {
  id: string;
  updatedAt: number;
  original: ProductCopyRecord;
  edited?: ProductCopyRecord;
}

function hasSkuPrice(sku: TaobaoProductSkuMatrixItem): boolean {
  return (typeof sku.priceMoney === 'number' && Number.isFinite(sku.priceMoney))
    || /\d/u.test(sku.priceText);
}

function hasSkuStock(sku: TaobaoProductSkuMatrixItem): boolean {
  return (typeof sku.quantity === 'number' && Number.isFinite(sku.quantity))
    || /\d|无货|缺货|售罄/u.test(sku.stockText);
}

/** 在入库和读取旧记录时使用同一套采集缺项标准。 */
export function withCollectionGaps(listing: ProductCopyRecord): ProductCopyRecord {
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

/** 旧数据升级和正常写入都用同一套列表字段。 */
export function summarizeLocalProduct(product: ProductCopyRecord): ProductLibraryRow {
  const { id, title, updatedAt, collectedAt, missingFields } = withCollectionGaps(product);
  return { id, title: title.slice(0, 512), updatedAt, collectedAt,
    missingFields: missingFields.slice(0, 50).map(field => field.slice(0, 512)) };
}

export async function upgradeLocalProductSummaries(transaction: Transaction): Promise<void> {
  const summaries: ProductLibraryRow[] = [];
  await transaction.table<StoredLocalProduct>('productLibraryRecords').each(row => {
    summaries.push(summarizeLocalProduct(row.edited ?? row.original));
  });
  await transaction.table<ProductLibraryRow>('productLibrarySummaries').bulkAdd(summaries);
}
