import type { ProductPublishingPageQuery } from '../shared/types';
import type { CatalogProductSort, LocalProductSort } from '../shared/product-catalog';
import type { CollectionQueueSort } from '../shared/table-sort';
import type { DraftBoxSort } from '../shared/draft-box';

/** 集中声明工作台使用的 TanStack Query key。 */
export const queryKeys = {
  draftBox: {
    account: (accountId: string) => ['draftBox', accountId] as const,
    list: (accountId: string, filter: string, cursor: string, sort?: DraftBoxSort) => ['draftBox', accountId, filter, cursor, sort] as const,
  },
  productAudit: {
    quota: (accountId: string) => ['productAudit', accountId, 'quota'] as const,
    runs: (accountId: string) => ['productAudit', accountId, 'runs'] as const,
  },
  productCatalog: {
    products: ['productCatalog', 'products'] as const,
    sortedProducts: (search: string, sort: CatalogProductSort) => ['productCatalog', 'products', search, sort] as const,
  },
  accounts: {
    list: ['accounts'] as const,
    active: ['accounts', 'active'] as const,
  },
  publishedProducts: {
    backfill: (accountId: string) => ['publishedProducts', 'backfill', accountId] as const,
  },
  config: {
    item: (accountId: string) => ['config', accountId] as const,
  },
  productSources: {
    list: (accountId: string) => ['productSources', accountId] as const,
  },
  productCopy: {
    list: ['productCopy', 'list'] as const,
    localPage: (page: number, search: string, sort: LocalProductSort) => ['productCopy', 'list', page, search, sort] as const,
    batch: ['productCopy', 'batch'] as const,
    batchPage: (page: number, sort: CollectionQueueSort) => ['productCopy', 'batch', page, sort] as const,
    publishingProductOptions: ['productCopy', 'publishingProductOptions'] as const,
    publishingDraftStores: ['productCopy', 'publishingDraftStores'] as const,
    publishingDraftStoresPage: (ids: string[]) => ['productCopy', 'publishingDraftStores', ids] as const,
    draftParameterOptions: (accountId: string) => ['productCopy', 'draftParameterOptions', accountId] as const,
    publishingRecords: (query: ProductPublishingPageQuery) => ['productCopy', 'publishingRecords', 'page', query] as const,
    publishingRecord: (id?: string) => ['productCopy', 'publishingRecords', 'detail', id] as const,
    publishingProductSearch: (search: string, accountId?: string) => ['productCopy', 'publishingProductOptions', search, accountId] as const,
    createdProductsForCopy: (copyId: string) => ['productCopy', 'createdProductsForCopy', copyId] as const,
    createdProducts: (accountId: string) => ['productCopy', 'createdProducts', accountId] as const,
    createdProduct: (accountId: string, copyId: string) => ['productCopy', 'createdProduct', accountId, copyId] as const,
    defaultSettings: (accountId: string) => ['productCopy', 'defaultSettings', accountId] as const,
  },
  wxCategoryData: {
    productRuleCacheStatus: ['wxCategoryData', 'productRuleCacheStatus'] as const,
  },
  activityLogs: {
    list: ['activityLogs'] as const,
  },
  returnNotifications: {
    settings: (scope: import('../shared/shop-binding').ShopScope) => ['returnNotifications', scope.baseUrl, scope.userId] as const,
    qqBinding: (scope: import('../shared/shop-binding').ShopScope, sessionId: string) =>
      ['returnNotifications', scope.baseUrl, scope.userId, 'qqBinding', sessionId] as const,
  },
  wishopServer: {
    profile: (baseUrl: string, userId: string) => ['wishopServer', 'profile', baseUrl, userId] as const,
  },
  appSettings: {
    item: ['appSettings'] as const,
  },
  notifications: {
    list: ['notifications'] as const,
    preference: ['notifications', 'preference'] as const,
  },
};
