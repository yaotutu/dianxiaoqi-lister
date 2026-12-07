import type { ProductCopyRecord } from './types';

/** 云端只接收用于重用商品的字段，不带页面原始模型和采集诊断。 */
export type CatalogSnapshot = Omit<ProductCopyRecord, 'identity' | 'id' | 'sourceUrl' | 'images' | 'rawModel' | 'diagnostics' | 'updatedAt'> & {
  identity: Pick<ProductCopyRecord['identity'], 'platform' | 'itemId'>;
  images: Pick<ProductCopyRecord['images'], 'main' | 'detail'>;
};

export interface ProductCatalogPageResult {
  items: Array<{ id: string; title: string; updatedAt: number }>;
  nextCursor: string | null;
}

export interface ProductCatalogSubmission {
  taskId: string;
  snapshot: CatalogSnapshot;
  nextAt: number;
  attempts: number;
  /** 一旦开始请求，后续重试只发往同一服务端和账号。 */
  destination?: string;
}
