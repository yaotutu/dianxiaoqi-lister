import type { CollectionReportInput } from './collection-report.ts';
import type { EditableProduct } from './editable-product.ts';
import type { UserModelInput } from './user-model';
import type { DiagnosticFilter } from './diagnostic-log';
/** 上货工作台的类型化 IPC 调用和事件订阅。 */
import type { DraftBoxFilter } from './draft-box';
import type {
  Account,
  ProductCopyCreatedProductRecord,
  ProductCopyDefaultSettings,
  ProductCopyDefaultSettingsPatch,
  ProductCopyDraftParameterOptions,
  ProductCopyRecord,
  ProductCopySummary,
  ProductCopyStoreUploadProgress,
  ProductPublishingTemplate,
  ProductPublishingPageQuery,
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
  ProductSourceBinding,
  ProductSourceItem,
  ProductQrcodeResult,
  ProductCopySession,
  TaobaoProductSnapshot,
  TaobaoSecurityChallengeSnapshot,
  TaobaoLoginSnapshot,
  TaobaoWorkspaceRole,
  SyncWxCategoryProductRulesInput,
  SyncWxCategoryProductRulesResult,
  WxDraftBoxProductPrepareResult,
  WxProductDraftSuggestionResult,
  WxProductDraftCreationResult,
  WxCategoryProductRuleCacheStatus,
} from './types';
import type {
  AppSettings,
  AppSettingsPatch,
  WishopServerConnectionTestInput,
  WishopServerConnectionTestResult,
} from './settings';
import type { RuntimeArgs, RuntimeChannel, RuntimeResult } from './runtime-channels';

async function invoke<K extends RuntimeChannel>(channel: K, ...args: RuntimeArgs<K>): Promise<RuntimeResult<K>> {
  const response = await chrome.runtime.sendMessage({ channel, args }) as { ok?: boolean; result?: unknown; error?: string };
  if (!response?.ok) {
    throw new Error(response?.error || `Runtime request failed: ${channel}`);
  }
  return response.result as RuntimeResult<K>;
}

function onRuntimeEvent<T>(event: string, callback: (payload: T) => void): () => void {
  const listener = (message: { type?: string; event?: string; payload?: T }) => {
    if (message?.type === 'event' && message.event === event) {
      callback(message.payload as T);
    }
  };
  chrome.runtime.onMessage.addListener(listener);
  return () => chrome.runtime.onMessage.removeListener(listener);
}

export const extensionApi = {
  draftBox: {
    list: (accountId: string, filter: DraftBoxFilter) => invoke('draftBox:list', accountId, filter),
    delete: (accountId: string, ids: string[]) => invoke('draftBox:delete', accountId, ids),
  },
  productAudit: {
    check: (accountId: string, runId: string, productId: string) => invoke('productAudit:check', accountId, runId, productId),
    quota: (accountId: string) => invoke('productAudit:quota', accountId),
    runs: (accountId: string) => invoke('productAudit:runs', accountId),
    start: (accountId: string, deleteFailedDrafts: boolean) => invoke('productAudit:runManual', accountId, deleteFailedDrafts),
    stop: (accountId: string, runId: string) => invoke('productAudit:stop', accountId, runId),
    onChanged: (callback: (event: { accountId: string }) => void) => onRuntimeEvent('productAudit:changed', callback),
  },
  diagnostics: { list: (filter: DiagnosticFilter) => invoke('diagnostics:list', filter) },
  accounts: {
    refresh: () => invoke('accounts:refresh'),
    localShops: () => invoke('accounts:localShops'),
    syncStatus: () => invoke('accounts:syncStatus'),
    importLocal: (scope: string, ids: string[]) => invoke('accounts:importLocal', scope, ids),
    onChanged: (callback: () => void) => onRuntimeEvent('accounts:changed', callback),
    list: (): Promise<Account[]> => invoke('accounts:list'),
    add: (name: string, config: Config): Promise<Account> => invoke('accounts:add', name, config),
    remove: (accountId: string): Promise<void> => invoke('accounts:remove', accountId),
    update: (accountId: string, patch: Partial<Pick<Account, 'name' | 'config'>>): Promise<void> => invoke('accounts:update', accountId, patch),
    getActive: (): Promise<string> => invoke('accounts:getActive'),
    setActive: (accountId: string): Promise<void> => invoke('accounts:setActive', accountId),
  },
  config: {
    get: (accountId: string): Promise<Config> => invoke('config:get', accountId),
    set: (accountId: string, config: Config): Promise<{ success: boolean; error?: string }> => invoke('config:set', accountId, config),
  },
  productSources: {
    list: (accountId: string): Promise<ProductSourceBinding[]> => invoke('productSources:list', accountId),
    set: (accountId: string, productId: string, sources: ProductSourceItem[]): Promise<ProductSourceBinding> => invoke('productSources:set', accountId, productId, sources),
    remove: (accountId: string, productId: string, sourceId: string): Promise<ProductSourceBinding> => invoke('productSources:remove', accountId, productId, sourceId),
  },
  products: {
    getQrcode: (accountId: string, productId: string): Promise<ProductQrcodeResult> => invoke('products:getQrcode', accountId, productId),
  },
  shopCollection: {
    collect: (command: { url: string } | { taskId: string }) => invoke('shopCollection:collect', command),
    finish: (taskId: string) => invoke('shopCollection:finish', taskId),
  },
  productLibrary: {
    reportAvailability: (id: string, collectedAt: number) => invoke('productLibrary:reportAvailability', id, collectedAt),
    submitReport: (input: CollectionReportInput) => invoke('productLibrary:submitReport', input),
    previewImage: (url: string, cloud: boolean, hash?: string) => invoke('productLibrary:previewImage', url, cloud, hash),
    versions: (id: string, cloud: boolean) => invoke('productLibrary:versions', id, cloud),
    edit: (id: string, cloud: boolean, updatedAt: number, content: EditableProduct) =>
      invoke('productLibrary:edit', id, cloud, updatedAt, content),
  },
  productCatalog: {
    access: () => invoke('productCatalog:access'),
    get: (id: string) => invoke('productCatalog:get', id),
    list: (after?: string, search?: string) => invoke('productCatalog:list', after, search),
    import: (id: string) => invoke('productCatalog:import', id),
  },
  productCopy: {
    getBatch: () => invoke('productCopy:getBatch'),
    updateBatch: (command: import('./types').ProductCopyBatchCommand) => invoke('productCopy:updateBatch', command),
    publication: (accountId: string, copyId: string, productId: string, action: ProductCopyPublicationAction): Promise<ProductCopyPublication> =>
      invoke('productCopy:publication', accountId, copyId, productId, action),
    list: (): Promise<ProductCopyRecord[]> => invoke('productCopy:list'),
    listSummaries: (): Promise<ProductCopySummary[]> => invoke('productCopy:listSummaries'),
    remove: (copyId: string): Promise<void> => invoke('productCopy:remove', copyId),
    getDraftParameterOptions: (accountId: string): Promise<ProductCopyDraftParameterOptions> =>
      invoke('productCopy:getDraftParameterOptions', accountId),
    getCategoryReuse: (copyId: string) => invoke('productCopy:getCategoryReuse', copyId),
    listCreatedProductsForCopy: (copyId: string) => invoke('productCopy:listCreatedProductsForCopy', copyId),
    listCreatedProducts: (accountId: string) => invoke('productCopy:listCreatedProducts', accountId),
    getCreatedProduct: (accountId: string, copyId: string): Promise<ProductCopyCreatedProductRecord | null> =>
      invoke('productCopy:getCreatedProduct', accountId, copyId),
    getDefaultSettings: (accountId: string): Promise<ProductCopyDefaultSettings> =>
      invoke('productCopy:getDefaultSettings', accountId),
    saveDefaultSettings: (accountId: string, patch: ProductCopyDefaultSettingsPatch): Promise<ProductCopyDefaultSettings> =>
      invoke('productCopy:saveDefaultSettings', accountId, patch),
    open: (input: CreateProductCopySessionInput): Promise<ProductCopySession> =>
      invoke('productCopy:open', input),
    getCurrentTabSession: (): Promise<ProductCopySession | null> =>
      invoke('productCopy:getCurrentTabSession'),
    markPageReady: (sessionId: string): Promise<ProductCopySession> =>
      invoke('productCopy:markPageReady', sessionId),
    reportChallenge: (
      sessionId: string,
      snapshot: TaobaoSecurityChallengeSnapshot,
    ): Promise<ProductCopySession> => invoke('productCopy:reportChallenge', sessionId, snapshot),
    resolveChallenge: (sessionId: string): Promise<ProductCopySession> =>
      invoke('productCopy:resolveChallenge', sessionId),
    saveCurrentPage: (snapshot: TaobaoProductSnapshot): Promise<ProductCopyRecord> =>
      invoke('productCopy:saveCurrentPage', snapshot),
    complete: (sessionId: string, snapshot: TaobaoProductSnapshot): Promise<ProductCopyRecord> =>
      invoke('productCopy:complete', sessionId, snapshot),
    fail: (sessionId: string, error: string): Promise<ProductCopySession> =>
      invoke('productCopy:fail', sessionId, error),
    suggestWxCategoryFromFullList: (input: CreateWxProductDraftSuggestionInput): Promise<WxProductDraftSuggestionResult> =>
      invoke('productCopy:suggestWxCategoryFromFullList', input),
    prepareWxDraftBoxProduct: (input: CreateWxDraftBoxProductPrepareInput): Promise<WxDraftBoxProductPrepareResult> =>
      invoke('productCopy:prepareWxDraftBoxProduct', input),
    createPreparedWxDraftBoxProduct: (input: CreatePreparedWxDraftBoxProductInput): Promise<WxProductDraftCreationResult> =>
      invoke('productCopy:createPreparedWxDraftBoxProduct', input),
    bindPublishingFreightTemplate: (accountId: string, templateId: string) =>
      invoke('productCopy:bindPublishingFreightTemplate', accountId, templateId),
    savePublishingTemplate: (accountId: string, template: ProductPublishingTemplate) =>
      invoke('productCopy:savePublishingTemplate', accountId, template),
    listPublishingFreightTemplates: (accountId: string) =>
      invoke('productCopy:listPublishingFreightTemplates', accountId),
    listPublishingRecords: (query: ProductPublishingPageQuery) => invoke('productCopy:listPublishingRecords', query),
    getPublishingRecord: (id: string) => invoke('productCopy:getPublishingRecord', id),
    listPublishingProducts: (accountId?: string) => invoke('productCopy:listPublishingProducts', accountId),
    onPublishingRecordsChanged: (callback: () => void) =>
      onRuntimeEvent('productCopy:publishingRecordsChanged', callback),
    uploadToStore: (
      copyId: string,
      accountId: string,
      requestId: string,
      template: ProductPublishingTemplate,
      options?: { force?: boolean; forceRefreshCache?: boolean; source?: 'cloud' },
    ) => invoke('productCopy:uploadToStore', copyId, accountId, requestId, template, options),
    onStoreUploadProgress: (callback: (payload: ProductCopyStoreUploadProgress) => void) =>
      onRuntimeEvent('productCopy:storeUploadProgress', callback),
    createWxDraftBoxProduct: (input: CreateWxDraftBoxProductInput): Promise<WxProductDraftCreationResult> =>
      invoke('productCopy:createWxDraftBoxProduct', input),
    deleteCreatedWxDraftBoxProduct: (input: DeleteCreatedWxDraftBoxProductInput): Promise<DeleteCreatedWxDraftBoxProductResult> =>
      invoke('productCopy:deleteCreatedWxDraftBoxProduct', input),
    onCurrentPageSaved: (callback: (listing: ProductCopyRecord) => void) =>
      onRuntimeEvent('productCopy:currentPageSaved', callback),
    onCompleted: (callback: (listing: ProductCopyRecord) => void) =>
      onRuntimeEvent('productCopy:completed', callback),
    onFailed: (callback: (payload: { url: string; error: string }) => void) =>
      onRuntimeEvent('productCopy:failed', callback),
    onChallenge: (callback: (payload: { url: string; reason: string }) => void) =>
      onRuntimeEvent('productCopy:challenge', callback),
  },
  wxCategoryData: {
    downloadProductRules: (input: SyncWxCategoryProductRulesInput): Promise<SyncWxCategoryProductRulesResult> =>
      invoke('wxCategoryData:downloadProductRules', input),
    getProductRuleCacheStatus: (): Promise<WxCategoryProductRuleCacheStatus> =>
      invoke('wxCategoryData:getProductRuleCacheStatus'),
  },
  taobaoWorkspace: {
    getCurrentRole: (): Promise<TaobaoWorkspaceRole | null> => invoke('taobaoWorkspace:getCurrentRole'),
  },
  /** 淘宝登录态：读取后台内存态快照、触发即时探测、content 主动回报，并订阅状态变化事件。 */
  taobaoLogin: {
    getState: (): Promise<TaobaoLoginSnapshot> => invoke('taobaoLogin:getState'),
    probeNow: (): Promise<TaobaoLoginSnapshot> => invoke('taobaoLogin:probeNow'),
    reportFromContent: (snapshot: TaobaoLoginSnapshot): Promise<void> => invoke('taobaoLogin:reportFromContent', snapshot),
    openLoginPage: (): Promise<void> => invoke('taobaoLogin:openLoginPage'),
    onLoginChanged: (callback: (snapshot: TaobaoLoginSnapshot) => void) =>
      onRuntimeEvent('taobaoLogin:changed', callback),
  },
  settings: {
    getUserModel: () => invoke('settings:getUserModel'),
    saveUserModel: (input: UserModelInput) => invoke('settings:saveUserModel', input),
    removeUserModel: () => invoke('settings:removeUserModel'),
    get: (): Promise<AppSettings> => invoke('settings:get'),
    update: (patch: AppSettingsPatch): Promise<AppSettings> => invoke('settings:update', patch),
    getWishopProfile: () => invoke('settings:getWishopProfile'),
    testWishopServer: (input: WishopServerConnectionTestInput): Promise<WishopServerConnectionTestResult> =>
      invoke('settings:testWishopServer', input),
  },
  app: {
    version: (): Promise<string> => invoke('app:version'),
  },
};
