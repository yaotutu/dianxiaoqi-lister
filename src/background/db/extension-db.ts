import type { CollectionEvidenceRecord } from '../services/collection-report-service.ts';
import type { DiagnosticEntry } from '../../shared/diagnostic-log';
import type { ShopScope } from '../../shared/shop-binding';
import type { ListingSourceSyncRecord } from '../../shared/listing-source';
import type { ProductCatalogSubmission, ProductLibraryRow } from '../../shared/product-catalog';
import type { ProductAuditRun } from '../../shared/product-audit';
import type { PublishedProductBackfillRun, PublishedProductTask } from '../../shared/published-products';
import Dexie, { type Table } from 'dexie';
import { upgradePublishingIndex, type PublishingIndex } from './publishing-index.ts';
import { upgradeLocalProductSummaries, type StoredLocalProduct } from './product-library-index.ts';
import type { NotificationPreference } from '../../shared/notification';
import type { AppSettings } from '../../shared/settings';
import type {
  Config,
  ProductCopyBatch,
  ProductCopyBatchItem,
  ProductCopyCreatedProductRecord,
  ProductCopyDefaultSettings,
  ProductPublishingAttempt,
  Order,
  OrderAssociation,
  OrderRealAddressCache,
  OrderSyncAccountState,
  ProductAuditFailureDefaultAction,
  ProductAuditFailureRule,
  ProductAuditTaskConfig,
  ProductSourceBinding,
  ScheduledJob,
  StatusRule,
  StoredOrderSource,
  WxCategoryProductRuleCacheItem,
} from '../../shared/types';

export interface AccountRecord {
  id: string;
  appId: string;
  name: string;
  config: Config;
  createdAt: number;
  updatedAt: number;
  backupDestination?: ShopScope;
}

export interface OrderRecord {
  accountId: string;
  accountName: string;
  orderId: string;
  status: number;
  createTime: number;
  updateTime: number;
  indexedText: string;
  order: Order;
  source: StoredOrderSource;
  lastFetchedAt: number;
  lastChangedAt: number;
}

export interface AccountWorkspaceRecord {
  accountId: string;
  productAuditConfig: ProductAuditTaskConfig;
  scheduledJobs: ScheduledJob[];
  productSources: ProductSourceBinding[];
  orderAssociations: OrderAssociation[];
  realAddressCaches: OrderRealAddressCache[];
  rules: {
    productAuditRules: ProductAuditFailureRule[];
    productAuditDefaultFailureAction: ProductAuditFailureDefaultAction;
    statusRules: StatusRule[];
    // 违禁词已全局化：不再随账号存储。globalViolationWords 是所有模块共享的通用词库；
    // moduleViolationWords 按模块名（如 'productCopy'）存放各业务域的补充词库。
    // 两者都写在 '__global_rules__' 这条全局 workspace 上，跨账号共享。
    globalViolationWords: string[];
    moduleViolationWords: Record<string, string[]>;
  };
  appSettings: AppSettings;
  notificationPreference: NotificationPreference;
  orderSyncStates: Record<string, OrderSyncAccountState>;
  updatedAt: number;
}

export type AccountLogKind = 'productAudit' | 'compliance' | 'activity' | 'notification';

export interface AccountLogRecord<TEntry = unknown> {
  id: string;
  accountId: string;
  kind: AccountLogKind;
  timestamp: number;
  entry: TEntry;
}

export interface AccountSyncStateRecord {
  accountId: string;
  appId: string;
  revision: number;
  checksum: string;
  dirty: boolean;
  lastPulledAt?: number;
  lastPushedAt?: number;
  sessionDeviceId?: string;
  updatedAt: number;
}

/** 独立版店小七上货扩展（dianxiaoqi-lister）使用的 IndexedDB 数据库名。 */
export const EXTENSION_DB_NAME = 'dianxiaoqi-lister';

export type StoredCollectionQueue = Omit<ProductCopyBatch, 'items'> & { id: 'current' };
export type StoredCollectionQueueItem = ProductCopyBatchItem & { position: number };

export class ExtensionDb extends Dexie {
  accounts!: Table<AccountRecord, string>;
  orders!: Table<OrderRecord, [string, string]>;
  accountWorkspaces!: Table<AccountWorkspaceRecord, string>;
  accountLogs!: Table<AccountLogRecord, string>;
  accountSyncStates!: Table<AccountSyncStateRecord, string>;
  productLibraryRecords!: Table<StoredLocalProduct, string>;
  productLibrarySummaries!: Table<ProductLibraryRow, string>;
  productCopyBatchState!: Table<StoredCollectionQueue, string>;
  productCopyBatchItems!: Table<StoredCollectionQueueItem, string>;
  productCopyCreatedProducts!: Table<ProductCopyCreatedProductRecord, string>;
  productPublishingAttempts!: Table<ProductPublishingAttempt, string>;
  productPublishingSummaries!: PublishingIndex;
  productCopyDefaultSettings!: Table<ProductCopyDefaultSettings, string>;
  wxCategoryProductRules!: Table<WxCategoryProductRuleCacheItem, string>;

  listingSourceSync!: Table<ListingSourceSyncRecord, [string, string]>;
  productCatalogOutbox!: Table<ProductCatalogSubmission, string>;
  collectionEvidence!: Table<CollectionEvidenceRecord, string>;
  diagnosticLogs!: Table<DiagnosticEntry, number>;
  productAuditRuns!: Table<ProductAuditRun, string>;
  publishedProductTasks!: Table<PublishedProductTask, [string, string]>;
  publishedProductBackfills!: Table<PublishedProductBackfillRun, string>;

  constructor() {
    super(EXTENSION_DB_NAME);
    // 作为独立新项目起点，直接使用干净的 version(1) 声明现存全部索引表，不再背负旧库迁移历史。
    this.version(1).stores({
      accounts: 'id, appId, updatedAt',
      orders: '[accountId+orderId], accountId, [accountId+status+updateTime], [accountId+createTime], [accountId+lastFetchedAt]',
      accountWorkspaces: 'accountId, updatedAt',
      accountLogs: 'id, accountId, kind, [accountId+kind+timestamp], timestamp',
      accountSyncStates: 'accountId, appId, revision, updatedAt',
      productCopyRecords: 'id, updatedAt, collectedAt',
      productCopyCreatedProducts: 'id, accountId, copyId, productId, updatedAt',
      productPublishingAttempts: 'id, accountId, copyId, productId, updatedAt',
      productCopyDefaultSettings: 'accountId, updatedAt',
      wxCategoryProductRules: 'id, catId, releaseMode, updatedAt, lastError',
    });
    this.version(2).stores({
      productAuditRuns: 'id, [accountId+startedAt], state',
    });
    this.version(3).stores({
      productCatalogOutbox: 'taskId, nextAt',
    });
    this.version(4).stores({
      listingSourceSync: '[shopAppId+productId], nextAt',
    });
    this.version(5).stores({
      shopBackupTasks: '[baseUrl+userId+appId], nextAt',
    });
    this.version(6).stores({ shopBackupTasks: null });
    this.version(7).stores({ diagnosticLogs: '++id, timestamp' });
    this.version(8).stores({ productCopyRecords: null, productLibraryRecords: 'id, updatedAt' });
    this.version(9).stores({ collectionEvidence: 'id, collectedAt' });
    this.version(10).stores({
      productPublishingSummaries: 'id, *listKeys, status, draftKey, [accountId+copyId]',
    }).upgrade(upgradePublishingIndex);
    this.version(11).stores({
      productLibrarySummaries: 'id, updatedAt',
      productPublishingSummaries: 'id, *listKeys, status, draftKey, [accountId+copyId], [copyId+status+accountId]',
    }).upgrade(upgradeLocalProductSummaries);
    this.version(12).stores({
      productCopyBatchState: 'id',
      productCopyBatchItems: 'key, &position, [status+position]',
    });
    this.version(13).stores({
      productLibrarySummaries: 'id, updatedAt, collectedAt, title',
      productPublishingSummaries: 'id, *listKeys, status, draftKey, [accountId+copyId], [copyId+status+accountId], createdAt, copyId, title',
    });
    this.version(14).stores({
      publishedProductTasks: '[shopScope+productId], [context+nextAt], [runId+phase]',
      publishedProductBackfills: 'shopScope, [context+nextAt]',
    });
  }
}

export const extensionDb = new ExtensionDb();
