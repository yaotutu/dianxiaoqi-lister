import { parseEditableProduct } from '../../shared/editable-product.ts';
import { mergeCollectedSkus, mergeCollectionParams } from '../../shared/product-collection-merge.ts';
import Dexie from 'dexie';
import type { LocalProductPageQuery, LocalProductPageResult } from '../../shared/product-catalog.ts';
import type { ProductCopyRecord, ProductCopySummary } from '../../shared/types.ts';
import { summarizeLocalProduct, withCollectionGaps } from '../db/product-library-index.ts';
import { createCatalogSubmission, wakeCatalogSync } from '../services/product-catalog-sync.ts';
import { createDiagnosticLogger } from '../logging/diagnostic-logger.ts';
import { extensionDb } from '../db/extension-db.ts';

const logger = createDiagnosticLogger({ domain: 'productCopy', component: 'catalog-outbox' });

function collectionId(listing: Pick<ProductCopyRecord, 'identity'>): string {
  return `${listing.identity.platform}:${listing.identity.itemId}`;
}

/** 规格成员以明确读取成功的页面模型为准，缺项才沿用上一次的值。 */
function mergePreviousCollection(current: ProductCopyRecord, previous: ProductCopyRecord): ProductCopyRecord {
  const warnings = [...current.diagnostics.warnings];
  const retain = <T>(label: string, value: T, fallback: T, present: (value: T) => boolean = Boolean): T => {
    if (present(value) || !present(fallback)) return value;
    warnings.push(`${label}本次未读到，已沿用上次采集`);
    return fallback;
  };
  const hasRows = (rows: readonly unknown[]) => rows.length > 0;
  // 本次详情区读到的图片为准，旧列表可能含历史兜底误采的推荐图。
  const detailImages = current.images.detail;

  const rosterRead = current.diagnostics.skuRosterRead === true;
  const matrix = mergeCollectedSkus(current.sku.matrix, previous.sku.matrix, !rosterRead);
  if (JSON.stringify(matrix) !== JSON.stringify(current.sku.matrix)) warnings.push('部分 SKU 数据本次未读到，已沿用上次采集');

  const params = mergeCollectionParams(current.params, previous.params);
  if (params.some(param => !current.params.includes(param))) warnings.push('部分商品属性本次未读到，已沿用上次采集');
  const detailText = retain('详情文字', current.detail.text, previous.detail.text);
  const main = retain('主图', current.images.main, previous.images.main, hasRows);
  const assetUrls = new Set([...main, ...detailImages, ...matrix.map(sku => sku.imageUrl)]);
  const currentAssetUrls = new Set(current.images.assets.map(asset => asset.normalizedUrl));
  const previousAssets = previous.images.assets.filter(asset =>
    assetUrls.has(asset.normalizedUrl) && !currentAssetUrls.has(asset.normalizedUrl));

  return {
    ...current,
    title: retain('商品标题', current.title, previous.title),
    shop: { name: retain('店铺名称', current.shop.name, previous.shop.name) },
    seller: {
      shopId: retain('店铺 ID', current.seller.shopId, previous.seller.shopId),
      sellerId: retain('卖家 ID', current.seller.sellerId, previous.seller.sellerId),
      shopName: retain('卖家名称', current.seller.shopName, previous.seller.shopName),
    },
    category: { source: retain('货源类目', current.category.source, previous.category.source) },
    price: { rangeText: retain('商品价格', current.price.rangeText, previous.price.rangeText) },
    sales: { text: retain('销量', current.sales.text, previous.sales.text) },
    delivery: { text: retain('发货信息', current.delivery.text, previous.delivery.text) },
    images: { main, detail: detailImages, assets: [...current.images.assets, ...previousAssets] },
    detail: {
      text: detailText, images: detailImages,
      source: current.detail.source,
    },
    params,
    sku: {
      groups: rosterRead ? current.sku.groups : retain('规格分组', current.sku.groups, previous.sku.groups, hasRows),
      properties: rosterRead ? current.sku.properties : retain('规格属性', current.sku.properties, previous.sku.properties, hasRows),
      matrix,
    },
    diagnostics: { ...current.diagnostics, warnings: [...new Set(warnings)] },
  };
}

export async function saveProductCopyRecord(input: ProductCopyRecord): Promise<ProductCopyRecord> {
  const now = Date.now();
  const id = collectionId(input);
  const records = extensionDb.productLibraryRecords;
  const summaries = extensionDb.productLibrarySummaries;
  const outbox = extensionDb.productCatalogOutbox;
  const save = async (sync: boolean) => {
    const row = await records.get(id);
    if (row?.edited) return { listing: row.edited };
    const existing = row?.original;
    const current = { ...input, id, updatedAt: input.updatedAt || now, collectedAt: input.collectedAt || now };
    // 并发保存时，迟到的旧结果不能覆盖新的一次采集。
    if (existing && current.collectedAt < existing.collectedAt) return { listing: existing };
    const listing = withCollectionGaps(existing ? mergePreviousCollection(current, existing) : current);
    const task = sync ? createCatalogSubmission(listing) : null;
    await records.put({ id, updatedAt: listing.updatedAt, original: listing });
    await summaries.put(summarizeLocalProduct(listing));
    if (task) await outbox.add(task);
    return { listing, task };
  };
  try {
    const { listing, task } = await extensionDb.transaction('rw', records, summaries, outbox, () => save(true));
    if (task) {
      await logger.info('采集已保存并加入云商品队列', { productId: id, taskId: task.taskId });
      wakeCatalogSync();
    }
    return listing;
  } catch {
    // 同步队列不可用时，仍在独立事务内完成本地读改写。
    const { listing } = await extensionDb.transaction('rw', records, summaries, () => save(false));
    await logger.warn('采集已保存，未能加入云商品队列', { productId: id });
    return listing;
  }
}

const LOCAL_PRODUCT_PAGE_SIZE = 10;

export async function listLocalProductPage(query: LocalProductPageQuery): Promise<LocalProductPageResult> {
  const summaries = extensionDb.productLibrarySummaries;
  const publishing = extensionDb.productPublishingSummaries;
  const search = query.search?.trim().toLowerCase();
  return extensionDb.transaction('r', summaries, publishing, async () => {
    const collection = summaries.orderBy('updatedAt');
    const matching = search
      ? collection.filter(row => row.title.toLowerCase().includes(search) || row.id.toLowerCase().includes(search))
      : collection;
    const libraryCount = await summaries.count();
    const total = search ? await matching.clone().count() : libraryCount;
    const requested = Number.isSafeInteger(query.page) ? query.page : 1;
    const page = Math.min(Math.max(1, requested), Math.max(1, Math.ceil(total / LOCAL_PRODUCT_PAGE_SIZE)));
    const offset = (page - 1) * LOCAL_PRODUCT_PAGE_SIZE;
    // 筛选只扫描摘要；无关键词时直接从更新时间索引跳到当前页。
    const rows = await matching.reverse().offset(offset).limit(LOCAL_PRODUCT_PAGE_SIZE).toArray();
    const items = await Promise.all(rows.map(async row => {
      const index = '[copyId+status+accountId]';
      const keys = await Promise.all(['created', 'existing'].map(status =>
        publishing.where(index).between([row.id, status, Dexie.minKey], [row.id, status, Dexie.maxKey]).uniqueKeys()));
      const accounts = new Set<string>();
      for (const key of keys.flat()) {
        if (Array.isArray(key) && typeof key[2] === 'string') accounts.add(key[2]);
      }
      return { ...row, draftAccountIds: [...accounts] };
    }));
    return { items, total, libraryCount, page, pageSize: LOCAL_PRODUCT_PAGE_SIZE };
  });
}

/** 上架记录的筛选项只从本地摘要表读取。 */
export async function listProductCopySummaries(): Promise<ProductCopySummary[]> {
  const rows = await extensionDb.productLibrarySummaries.orderBy('updatedAt').reverse().toArray();
  return rows.map(({ id, title, updatedAt }) => ({ id, title, updatedAt }));
}

export async function getProductCopyRecord(id: string): Promise<ProductCopyRecord | null> {
  const listing = await extensionDb.productLibraryRecords.get(id);
  return listing ? withCollectionGaps(listing.edited ?? listing.original) : null;
}

export async function removeProductCopyRecord(id: string): Promise<void> {
  const records = extensionDb.productLibraryRecords;
  const summaries = extensionDb.productLibrarySummaries;
  await extensionDb.transaction('rw', records, summaries, async () => {
    await records.delete(id);
    await summaries.delete(id);
  });
}

export async function editLocalProduct(id: string, updatedAt: number, input: unknown) {
  const content = parseEditableProduct(input);
  const table = extensionDb.productLibraryRecords;
  const summaries = extensionDb.productLibrarySummaries;
  await extensionDb.transaction('rw', table, summaries, async () => {
    const row = await table.get(id);
    if (!row) throw new Error('本地商品不存在');
    if (row.updatedAt !== updatedAt) throw new Error('商品已更新，请重新打开后编辑');
    const next = Math.max(Date.now(), updatedAt + 1);
    const urls = new Set([...content.images.main, ...content.images.detail, ...content.sku.matrix.map(item => item.imageUrl)]);
    const edited = withCollectionGaps({ ...row.original, ...content, updatedAt: next,
      images: { ...content.images, assets: row.original.images.assets.filter(asset => urls.has(asset.normalizedUrl)) },
    });
    await table.put({ ...row, edited, updatedAt: next });
    await summaries.put(summarizeLocalProduct(edited));
  });
}
