import { listDiagnosticEntries } from '../logging/diagnostic-log-store';
import type { DiagnosticFilter } from '../../shared/diagnostic-log';
/** 工作台的运行时路由表，各功能通过独立 handler 注册。 */
import { createDraftBoxRuntimeHandlers } from '../runtime-handlers/draft-box-handlers';
import { createProductAuditRuntimeHandlers } from '../runtime-handlers/product-audit-handlers';
import { createAccountRuntimeHandlers } from '../runtime-handlers/account-handlers';
import { createProductRuntimeHandlers } from '../runtime-handlers/product-handlers';
import { createProductCopyRuntimeHandlers } from '../runtime-handlers/product-copy-handlers';
import { createProductSourceRuntimeHandlers } from '../runtime-handlers/product-source-handlers';
import { createSettingsRuntimeHandlers } from '../runtime-handlers/settings-handlers';
import { createTaobaoLoginRuntimeHandlers } from '../runtime-handlers/taobao-login-handlers';
import { createTaobaoWorkspaceRuntimeHandlers } from '../runtime-handlers/taobao-workspace-handlers';
import { createWxCategoryDataRuntimeHandlers } from '../runtime-handlers/wx-category-data-handlers';
import { createRuntimeRouter, type RuntimeFeatureMap, type RuntimeRouter } from './runtime-router';

const FEATURE_CHANNELS = {
  'diagnostics:list': null,
  'accounts:list': null,
  'accounts:refresh': null,
  'accounts:localShops': null,
  'accounts:syncStatus': null,
  'publishedProducts:startBackfill': null,
  'publishedProducts:backfillStatus': null,
  'accounts:importLocal': null,
  'accounts:add': null,
  'accounts:remove': null,
  'accounts:update': null,
  'accounts:getActive': null,
  'accounts:setActive': null,
  'config:get': null,
  'config:set': null,
  'productSources:list': null,
  'productSources:set': null,
  'productSources:remove': null,
  'products:getQrcode': null,
  'draftBox:list': null,
  'draftBox:refresh': null,
  'draftBox:delete': null,
  'productAudit:check': null,
  'productAudit:quota': null,
  'productAudit:runs': null,
  'productAudit:runManual': null,
  'productAudit:stop': null,
  'productCopy:publication': null,
  'productCopy:getBatch': null,
  'productCopy:updateBatch': null,
  'shopCollection:finish': null,
  'shopCollection:collect': null,
  'productLibrary:previewImage': null,
  'productLibrary:reportAvailability': null,
  'productLibrary:submitReport': null,
  'productLibrary:listLocal': null,
  'productLibrary:edit': null,
  'productCatalog:access': null,
  'productCatalog:list': null,
  'productCatalog:import': null,
  'productCopy:remove': null,
  'productCopy:getDraftParameterOptions': null,
  'productCopy:getCategoryReuse': null,
  'productCopy:listCreatedProductsForCopy': null,
  'productCopy:listCreatedProducts': null,
  'productCopy:listPublishingRecords': null,
  'productCopy:getPublishingRecord': null,
  'productCopy:searchPublishingProducts': null,
  'productCopy:getPublishingDraftStores': null,
  'productCopy:savePublishingTemplate': null,
  'productCopy:bindPublishingFreightTemplate': null,
  'productCopy:listPublishingFreightTemplates': null,
  'productCopy:getCreatedProduct': null,
  'productCopy:getDefaultSettings': null,
  'productCopy:saveDefaultSettings': null,
  'productCopy:open': null,
  'productCopy:getCurrentTabSession': null,
  'productCopy:markPageReady': null,
  'productCopy:reportChallenge': null,
  'productCopy:resolveChallenge': null,
  'productCopy:saveCurrentPage': null,
  'productCopy:stageSnapshot': null,
  'productCopy:discardSnapshot': null,
  'productCopy:complete': null,
  'productCopy:fail': null,
  'productCopy:suggestWxCategoryFromFullList': null,
  'productCopy:prepareWxDraftBoxProduct': null,
  'productCopy:createPreparedWxDraftBoxProduct': null,
  'productCopy:uploadToStore': null,
  'productCopy:createWxDraftBoxProduct': null,
  'productCopy:deleteCreatedWxDraftBoxProduct': null,
  'wxCategoryData:downloadProductRules': null,
  'wxCategoryData:getProductRuleCacheStatus': null,
  'taobaoWorkspace:getCurrentRole': null,
  'taobaoLogin:getState': null,
  'taobaoLogin:probeNow': null,
  'taobaoLogin:reportFromContent': null,
  'taobaoLogin:openLoginPage': null,
  'returnNotifications:read': null,
  'returnNotifications:save': null,
  'returnNotifications:test': null,
  'returnNotifications:startQQBinding': null,
  'returnNotifications:readQQBinding': null,
  'returnNotifications:removeQQBinding': null,
  'settings:get': null,
  'settings:update': null,
  'settings:getWishopProfile': null,
  'settings:testWishopServer': null,
  'app:version': null,
};

interface CreateBackgroundRouterOptions {
  getCurrentTabProductCopySession: (sender?: chrome.runtime.MessageSender) => Promise<unknown>;
}

/**
 * Runtime channel registration lives here so handlers.ts remains a thin
 * transport adapter. Feature-level authorization and business behavior stay in
 * each runtime handler or service module.
 */
export function createBackgroundRouter(options: CreateBackgroundRouterOptions): RuntimeRouter {
  return createRuntimeRouter({
    'diagnostics:list': async ([filter], sender) => {
      if (sender?.url !== chrome.runtime.getURL('/dashboard.html')) throw new Error('仅工作台可读取诊断日志');
      return listDiagnosticEntries((filter ?? {}) as DiagnosticFilter);
    },
    ...createAccountRuntimeHandlers(),
    ...createProductRuntimeHandlers(),
    ...createDraftBoxRuntimeHandlers(),
    ...createProductAuditRuntimeHandlers(),
    ...createProductSourceRuntimeHandlers(),
    ...createProductCopyRuntimeHandlers(options.getCurrentTabProductCopySession),
    ...createWxCategoryDataRuntimeHandlers(),
    ...createTaobaoWorkspaceRuntimeHandlers(),
    ...createTaobaoLoginRuntimeHandlers(),
    ...createSettingsRuntimeHandlers(),
  });
}
