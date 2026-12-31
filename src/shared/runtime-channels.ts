import type { CollectionReportInput } from './collection-report.ts';
import type { CollectionQueueSort } from './table-sort';
import type { EditableProduct } from './editable-product.ts';
import type { UserModelConfiguration, UserModelInput } from './user-model';
import type { DiagnosticEntry, DiagnosticFilter } from './diagnostic-log';
import type { QQNotificationBindingSession, ReturnNotificationChannelInput, ReturnNotificationInput, ReturnNotificationOverview } from './return-notifications';
import type { LocalShopImportResult, ShopScope, ShopSyncStatus } from './shop-binding';
import type { WishopListerProfile } from './settings';
import type { CatalogProductSort, LocalProductPageQuery, LocalProductPageResult, ProductCatalogPageResult } from './product-catalog';
import type { CollectionSnapshotInput, CollectionSnapshotSegment } from './collection-snapshot-transfer';
/** 上货工作台的全局 IPC 协议，由 extensionApi 暴露给页面。 */
import type { DraftBoxDeleteItem, DraftBoxFilter, DraftBoxListResult, DraftBoxSort } from './draft-box';
import type { ProductAuditRun } from './product-audit';
import type {
  AppSettings,
  AppSettingsPatch,
  WishopServerConnectionTestInput,
  WishopServerConnectionTestResult,
} from './settings';
import type {
  Account,
  ProductCopyCreatedProductRecord,
  ProductCopyDefaultSettings,
  ProductCopyDefaultSettingsPatch,
  ProductCopyDraftParameterOptions,
  ProductCopyCollectionReceipt,
  ProductPublishingRecord,
  ProductPublishingPageQuery,
  ProductPublishingPageResult,
  ProductPublishingProductOption,
  ProductPublishingTemplate,
  ProductCopyFreightTemplateOption,
  ProductCopyStoreUploadResult,
  ProductCopyPublication,
  ProductCopyPublicationAction,
  Config,
  CreatePreparedWxDraftBoxProductInput,
  CreateProductCopySessionInput,
  CreateWxDraftBoxProductInput,
  CreateWxDraftBoxProductPrepareInput,
  CreateWxProductDraftSuggestionInput,
  DeleteCreatedWxDraftBoxProductInput,
  DeleteCreatedWxDraftBoxProductResult,
  LogEntry,
  ProductSourceBinding,
  ProductSourceItem,
  ProductQrcodeResult,
  ProductCopySession,
  SyncWxCategoryProductRulesInput,
  TaobaoSecurityChallengeSnapshot,
  TaobaoLoginSnapshot,
  TaobaoWorkspaceRole,
  WxDraftBoxProductPrepareResult,
  WxProductDraftSuggestionResult,
  WxProductDraftCreationResult,
  SyncWxCategoryProductRulesResult,
  WxCategoryProductRuleCacheStatus,
} from './types';

export interface RuntimeChannels {
  'diagnostics:list': { args: [filter: DiagnosticFilter]; result: DiagnosticEntry[] };
  'accounts:refresh': { args: []; result: void };
  'accounts:localShops': { args: []; result: { userId: string; scope: string; shops: { id: string; name: string; appId: string }[] } };
  'accounts:syncStatus': { args: []; result: ShopSyncStatus };
  'publishedProducts:startBackfill': { args: [accountId: string]; result: void };
  'publishedProducts:backfillStatus': { args: [accountId: string]; result: import('./published-products').PublishedProductBackfillStatus | null };
  'accounts:importLocal': { args: [scope: string, ids: string[]]; result: LocalShopImportResult };
  'accounts:list': { args: []; result: Account[] };
  'accounts:add': { args: [name: string, config: Config]; result: Account };
  'accounts:remove': { args: [accountId: string]; result: void };
  'accounts:update': { args: [accountId: string, patch: Partial<Pick<Account, 'name' | 'config'>>]; result: void };
  'accounts:getActive': { args: []; result: string };
  'accounts:setActive': { args: [accountId: string]; result: void };
  'config:get': { args: [accountId: string]; result: Config };
  'config:set': { args: [accountId: string, config: Config]; result: { success: boolean; error?: string } };

  'productSources:list': { args: [accountId: string]; result: ProductSourceBinding[] };
  'productSources:set': { args: [accountId: string, productId: string, sources: ProductSourceItem[]]; result: ProductSourceBinding };
  'productSources:remove': { args: [accountId: string, productId: string, sourceId: string]; result: ProductSourceBinding };
  'products:getQrcode': { args: [accountId: string, productId: string]; result: ProductQrcodeResult };

  'draftBox:list': { args: [accountId: string, filter: DraftBoxFilter, cursor: string, sort?: DraftBoxSort]; result: DraftBoxListResult };
  'draftBox:refresh': { args: [accountId: string]; result: void };
  'draftBox:delete': { args: [accountId: string, ids: string[]]; result: DraftBoxDeleteItem[] };
  'productAudit:check': { args: [accountId: string, runId: string, productId: string]; result: void };
  'productAudit:quota': { args: [accountId: string]; result: import('./types').QuotaResult };
  'productAudit:runs': { args: [accountId: string]; result: ProductAuditRun[] };
  'productAudit:runManual': { args: [accountId: string, deleteFailedDrafts?: boolean]; result: string };
  'productAudit:stop': { args: [accountId: string, runId: string]; result: void };
  'productCopy:publication': { args: [accountId: string, copyId: string, productId: string, action: ProductCopyPublicationAction]; result: ProductCopyPublication };
  'productCopy:getBatch': { args: [page: number, sort?: CollectionQueueSort]; result: import('./types.ts').ProductCopyBatchPage };
  'productCopy:updateBatch': { args: [command: import('./types.ts').ProductCopyBatchCommand]; result: void };
  'shopCollection:finish': { args: [taskId: string]; result: void };
  'shopCollection:collect': { args: [command: { url: string } | { taskId: string }]; result: { taskId: string; links: string[]; reason: 'complete' | 'verification' | 'no_items' | 'unconfirmed' | 'loading_stalled' } };
  'productLibrary:previewImage': { args: [url: string, cloud: boolean, hash?: string]; result: string | null };
  'productLibrary:reportAvailability': { args: [id: string, collectedAt: number]; result: { pageBytes: number; pageStatus?: string } };
  'productLibrary:submitReport': { args: [input: CollectionReportInput]; result: string };
  'productLibrary:listLocal': { args: [query: LocalProductPageQuery]; result: LocalProductPageResult };
  'productLibrary:edit': { args: [id: string, updatedAt: number, content: EditableProduct]; result: void };
  'productCatalog:access': { args: []; result: boolean };
  'productCatalog:list': { args: [after?: string, search?: string, sort?: CatalogProductSort]; result: ProductCatalogPageResult };
  'productCatalog:import': { args: [id: string]; result: void };
  'productCopy:remove': { args: [copyId: string]; result: void };
  'productCopy:getDraftParameterOptions': { args: [accountId: string]; result: ProductCopyDraftParameterOptions };
  'productCopy:getCategoryReuse': { args: [copyId: string]; result: import('./types.ts').ProductCopyCategoryReuse };
  'productCopy:listCreatedProductsForCopy': { args: [copyId: string]; result: ProductCopyCreatedProductRecord[] },
  'productCopy:bindPublishingFreightTemplate': { args: [accountId: string, templateId: string]; result: ProductCopyDefaultSettings };
  'productCopy:savePublishingTemplate': { args: [accountId: string, template: ProductPublishingTemplate]; result: ProductCopyDefaultSettings };
  'productCopy:listPublishingFreightTemplates': { args: [accountId: string]; result: ProductCopyFreightTemplateOption[] };
  'productCopy:listPublishingRecords': { args: [query: ProductPublishingPageQuery]; result: ProductPublishingPageResult };
  'productCopy:getPublishingRecord': { args: [id: string]; result: ProductPublishingRecord | null };
  'productCopy:searchPublishingProducts': { args: [search: string, accountId?: string]; result: ProductPublishingProductOption[] };
  'productCopy:getPublishingDraftStores': { args: [copyIds: string[]]; result: Record<string, string[]> };
  'productCopy:listCreatedProducts': { args: [accountId: string]; result: ProductCopyCreatedProductRecord[] },
  'productCopy:getCreatedProduct': { args: [accountId: string, copyId: string]; result: ProductCopyCreatedProductRecord | null };
  'productCopy:getDefaultSettings': { args: [accountId: string]; result: ProductCopyDefaultSettings };
  'productCopy:saveDefaultSettings': { args: [accountId: string, patch: ProductCopyDefaultSettingsPatch]; result: ProductCopyDefaultSettings };
  'productCopy:open': { args: [input: CreateProductCopySessionInput]; result: ProductCopySession };
  'productCopy:getCurrentTabSession': { args: []; result: ProductCopySession | null };
  'productCopy:markPageReady': { args: [sessionId: string]; result: ProductCopySession };
  'productCopy:reportChallenge': { args: [sessionId: string, snapshot: TaobaoSecurityChallengeSnapshot]; result: ProductCopySession };
  'productCopy:resolveChallenge': { args: [sessionId: string]; result: ProductCopySession };
  'productCopy:stageSnapshot': { args: [segment: CollectionSnapshotSegment]; result: void };
  'productCopy:discardSnapshot': { args: [transferId: string]; result: void };
  'productCopy:saveCurrentPage': { args: [input: CollectionSnapshotInput]; result: ProductCopyCollectionReceipt };
  'productCopy:complete': { args: [sessionId: string, input: CollectionSnapshotInput]; result: ProductCopyCollectionReceipt };
  'productCopy:fail': { args: [sessionId: string, error: string]; result: ProductCopySession };
  'productCopy:suggestWxCategoryFromFullList': { args: [input: CreateWxProductDraftSuggestionInput]; result: WxProductDraftSuggestionResult };
  'productCopy:prepareWxDraftBoxProduct': { args: [input: CreateWxDraftBoxProductPrepareInput]; result: WxDraftBoxProductPrepareResult };
  'productCopy:createPreparedWxDraftBoxProduct': { args: [input: CreatePreparedWxDraftBoxProductInput]; result: WxProductDraftCreationResult };
  'productCopy:uploadToStore': { args: [copyId: string, accountId: string, requestId: string, template: ProductPublishingTemplate, options?: { force?: boolean; forceRefreshCache?: boolean; source?: 'cloud' }]; result: ProductCopyStoreUploadResult };
  'productCopy:createWxDraftBoxProduct': { args: [input: CreateWxDraftBoxProductInput]; result: WxProductDraftCreationResult };
  'productCopy:deleteCreatedWxDraftBoxProduct': { args: [input: DeleteCreatedWxDraftBoxProductInput]; result: DeleteCreatedWxDraftBoxProductResult };

  'wxCategoryData:downloadProductRules': { args: [input: SyncWxCategoryProductRulesInput]; result: SyncWxCategoryProductRulesResult };
  'wxCategoryData:getProductRuleCacheStatus': { args: []; result: WxCategoryProductRuleCacheStatus };

  'taobaoWorkspace:getCurrentRole': { args: []; result: TaobaoWorkspaceRole | null };

  /** 淘宝登录态：getState 读内存态、probeNow 触发一次即时探测、reportFromContent 由 content 主动回报。 */
  'taobaoLogin:getState': { args: []; result: TaobaoLoginSnapshot };
  'taobaoLogin:probeNow': { args: []; result: TaobaoLoginSnapshot };
  'taobaoLogin:reportFromContent': { args: [snapshot: TaobaoLoginSnapshot]; result: void };
  'taobaoLogin:openLoginPage': { args: []; result: void };

  'returnNotifications:read': { args: [scope: ShopScope]; result: ReturnNotificationOverview };
  'returnNotifications:save': { args: [scope: ShopScope, input: ReturnNotificationInput]; result: { saved: true } };
  'returnNotifications:test': { args: [scope: ShopScope, input: ReturnNotificationChannelInput]; result: { accepted: true } };
  'returnNotifications:startQQBinding': { args: [scope: ShopScope]; result: QQNotificationBindingSession };
  'returnNotifications:readQQBinding': { args: [scope: ShopScope, sessionId: string]; result: QQNotificationBindingSession };
  'returnNotifications:removeQQBinding': { args: [scope: ShopScope]; result: { removed: true } };
  'settings:getUserModel': { args: []; result: UserModelConfiguration | null };
  'settings:saveUserModel': { args: [input: UserModelInput]; result: UserModelConfiguration | null };
  'settings:removeUserModel': { args: []; result: UserModelConfiguration | null };
  'settings:get': { args: []; result: AppSettings };
  'settings:update': { args: [patch: AppSettingsPatch]; result: AppSettings };
  'settings:getWishopProfile': { args: []; result: WishopListerProfile };
  'settings:testWishopServer': { args: [input: WishopServerConnectionTestInput]; result: WishopServerConnectionTestResult };

  'app:version': { args: []; result: string };
}

export type RuntimeChannel = keyof RuntimeChannels;
export type RuntimeArgs<K extends RuntimeChannel> = RuntimeChannels[K]['args'];
export type RuntimeResult<K extends RuntimeChannel> = RuntimeChannels[K]['result'];

// 抑制未使用变量警告：LogEntry / Account 仍然是 service 层常用的 payload 类型。
type _KeepUsed = LogEntry | Account;
