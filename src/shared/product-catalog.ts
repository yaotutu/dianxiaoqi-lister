import type { ProductCopyRecord } from './types';
import type { TableSort } from './table-sort';

/** 云端只接收用于重用商品的字段，不带页面原始模型和采集诊断。 */
export type CatalogSnapshot = Omit<ProductCopyRecord, 'identity' | 'id' | 'sourceUrl' | 'images' | 'rawModel' | 'diagnostics' | 'updatedAt'> & {
  sourceUrl?: string;
  collectionWarnings?: string[];
  identity: Pick<ProductCopyRecord['identity'], 'platform' | 'itemId'>;
  images: Pick<ProductCopyRecord['images'], 'main' | 'detail'>;
};

export type ProductLibraryRow = Pick<ProductCopyRecord, 'id' | 'title' | 'updatedAt' | 'collectedAt' | 'missingFields'>;

export interface LocalProductPageQuery {
  page: number;
  search?: string;
  sort?: LocalProductSort;
}

export const LOCAL_PRODUCT_SORT_FIELDS = ['title', 'id', 'collectedAt', 'updatedAt'] as const;
export type LocalProductSort = TableSort<(typeof LOCAL_PRODUCT_SORT_FIELDS)[number]>;
export const DEFAULT_LOCAL_PRODUCT_SORT: LocalProductSort = { field: 'updatedAt', direction: 'desc' };

export interface LocalProductPageResult {
  items: (ProductLibraryRow & { draftAccountIds: string[] })[];
  total: number;
  libraryCount: number;
  page: number;
  pageSize: number;
}

export interface ProductCatalogPageResult {
  items: ProductLibraryRow[];
  nextCursor: string | null;
  sort?: CatalogProductSort;
}

export const CATALOG_PRODUCT_SORT_FIELDS = ['collectedAt', 'updatedAt', 'title'] as const;

export type CatalogProductSort = TableSort<(typeof CATALOG_PRODUCT_SORT_FIELDS)[number]>;

/** 进入云端商品库时，已同步商品按采集时间倒序显示。 */
export const DEFAULT_CATALOG_PRODUCT_SORT: CatalogProductSort = { field: 'collectedAt', direction: 'desc' };

/** 云端商品表一次只显示这一页数量的商品，上架店铺也按相同范围查询。 */
export const CLOUD_PRODUCT_PAGE_SIZE = 10;

export interface ProductCatalogSubmission {
  taskId: string;
  snapshot: CatalogSnapshot;
  nextAt: number;
  attempts: number;
  /** 与快照入口顺序一致的浏览器展示地址，只用于本机取图。 */
  renderedImages?: Record<string, string>;
  /** 一旦开始请求，后续重试只发往同一服务端和账号。 */
  destination?: string;
}

/** 顺序与服务端一致，用于逐张上传时定位原始地址。 */
export function collectCatalogImageUrls(snapshot: Pick<CatalogSnapshot, 'images' | 'sku' | 'detail'>) {
  return [...new Set([
    ...snapshot.images.main,
    ...snapshot.images.detail,
    ...snapshot.detail.images,
    ...snapshot.sku.matrix.map(row => row.imageUrl),
    ...snapshot.sku.properties.flatMap(row => row.values.map(value => value.imageUrl ?? '')),
  ].filter(Boolean))];
}
