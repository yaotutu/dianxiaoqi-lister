import { collectionReportAvailability, submitCollectionReport } from '../services/collection-report-service.ts';
import type { CollectionReportInput } from '../../shared/collection-report.ts';
import { readProductCopyImage } from '../services/product-copy-image-opfs.ts';
import { editLocalProduct, listLocalProductPage } from '../store/product-copy-record-repository.ts';
import { CATALOG_PRODUCT_SORT_FIELDS, CLOUD_PRODUCT_PAGE_SIZE, LOCAL_PRODUCT_SORT_FIELDS, type LocalProductPageQuery } from '../../shared/product-catalog.ts';
import { COLLECTION_QUEUE_SORT_FIELDS, PUBLISHING_SORT_FIELDS, readTableSort } from '../../shared/table-sort.ts';
import type { CollectionSnapshotInput, CollectionSnapshotSegment } from '../../shared/collection-snapshot-transfer.ts';
import { discardCollectionSnapshot, stageCollectionSnapshot, takeCollectionSnapshot } from '../services/collection-snapshot-transfer.ts';
import { ensureListingCategory } from '../services/listing-category-admission.ts';
import { checkCloudProductAccess, getCloudProduct, readCatalogImageByHash, importSharedProduct, listSharedProducts } from '../services/product-catalog-client.ts';
import { getPublishingDraftStores, getPublishingRecord, searchPublishingProducts, listPublishingRecords, recordPublishingChange, runDraftPublishingAttempt } from '../services/product-copy-publishing-records.ts';
import { getPublishedProductStatuses } from '../services/published-product-sync.ts';
import { collectShopLinks, finishShopCollection } from '../services/shop-collection-service.ts';
import { updateProductCopyBatch } from '../services/product-copy-batch-service.ts';
import { readProductCopyBatchPage } from '../store/product-copy-batch-repository.ts';
import { getProductCopyCategoryReuse } from '../services/product-copy-reuse-service.ts';
import type {
  CreatePreparedWxDraftBoxProductInput,
  CreateProductCopySessionInput,
  ProductCopyDefaultSettingsPatch,
  ProductCopyStoreUploadProgress,
  ProductPublishingTemplate,
  ProductPublishingPageQuery,
  CreateWxDraftBoxProductInput,
  CreateWxDraftBoxProductPrepareInput,
  CreateWxProductDraftSuggestionInput,
  DeleteCreatedWxDraftBoxProductInput,
  TaobaoSecurityChallengeSnapshot,
} from '../../shared/types.ts';
import type { RuntimeHandlerMap } from '../router/runtime-router.ts';
import { getProductCopyCreatedProduct, listCreatedProductsForCopy, listProductCopyCreatedProducts } from '../store/product-copy-created-product-repository.ts';
import {
  getProductCopyDefaultSettings,
  requireProductPublishingTemplate,
  saveProductCopyOptions,
  saveProductPublishingTemplate,
} from '../store/product-copy-default-settings-repository.ts';
import { bindCloudFreightTemplate } from '../services/shop-binding-service.ts';
import {
  completeProductCopySession,
  failProductCopySession,
  normalizeTaobaoProductUrl,
  openProductCopySession,
  productCopyRecordStore,
  reportProductCopyChallenge,
  resolveProductCopyChallenge,
  saveCurrentPageProductCopy,
  updateProductCopySessionStatus,
} from '../services/product-copy-session-service.ts';
import { resolveWishopAttributes, resolveWishopCategoryDetail } from '../services/wishop-category-client.ts';
import { getProductCopyRecord } from '../store/product-copy-record-repository.ts';
import {
  createPreparedWxDraftBoxProduct,
  createWxDraftBoxProductFromCopyRecord,
  deleteCreatedWxDraftBoxProduct,
  prepareWxDraftBoxProductFromCopyRecord,
} from '../services/product-copy-wx-draft-service.ts';
import { uploadProductCopyToStore } from '../services/product-copy-store-upload-service.ts';
import { getProductCopyDraftParameterOptions, listProductPublishingFreightTemplates } from '../services/product-copy-parameter-options-service.ts';

import { getAppSettings } from '../store/settings-repository.ts';
import { getListingClient } from '../wxshop/client-registry';
import { runSingleAuditPublication } from '../services/product-audit-service';

type GetCurrentTabSession = (sender?: chrome.runtime.MessageSender) => Promise<unknown>;

function collectionSender(sender?: chrome.runtime.MessageSender) {
  if (sender?.tab?.id === undefined || sender.frameId !== 0 || !sender.url) {
    throw new Error('请在淘宝或天猫商品详情页采集');
  }
  const url = normalizeTaobaoProductUrl(sender.url);
  if (!new URL(url).pathname.endsWith('/item.htm')) throw new Error('当前页面不是商品详情页');
  const tabId = sender.tab.id;
  return { url, tabId, owner: JSON.stringify([tabId, sender.documentId, sender.url]) };
}

async function requireAvailablePublishingTemplate(accountId: string, selection?: ProductPublishingTemplate) {
  const appSettings = await getAppSettings();
  const settings = await requireProductPublishingTemplate(accountId, selection, appSettings.publishingTemplates);
  const client = await getListingClient(accountId, 'productCopy');
  if (!(await client.getFreightTemplateIds()).includes(settings.expressTemplateId)) {
    throw new Error('店铺绑定的微信运费模板已失效，请到「店铺管理」重新绑定');
  }
  return settings;
}

async function withConfirmedTemplate(input: CreateWxDraftBoxProductInput): Promise<CreateWxDraftBoxProductInput> {
  const settings = await requireAvailablePublishingTemplate(input.accountId, input.templateSelection);
  return {
    ...input,
    expressTemplateId: settings.expressTemplateId,
    pricing: { ...(input.pricing ?? settings.pricing), multiplier: settings.pricing.multiplier },
    content: { ...(input.content ?? settings.content), platformImageLimits: settings.content.platformImageLimits },
    sku: { ...(input.sku ?? settings.sku), minSkuPriceFen: settings.sku.minSkuPriceFen },
  };
}

export function createProductCopyRuntimeHandlers(
  getCurrentTabSession: GetCurrentTabSession,
): RuntimeHandlerMap {
  return {
    async 'shopCollection:collect'([command]) {
      if (command && typeof command === 'object') {
        if ('taskId' in command && typeof command.taskId === 'string') return collectShopLinks({ taskId: command.taskId });
        if ('url' in command && typeof command.url === 'string') return collectShopLinks({ url: command.url });
      }
      throw new Error('请输入店铺地址');
    },
    async 'shopCollection:finish'([taskId]) {
      if (typeof taskId === 'string') finishShopCollection(taskId);
    },
    async 'productCopy:getBatch'([page, sort]) { return readProductCopyBatchPage(page as number, readTableSort(sort, COLLECTION_QUEUE_SORT_FIELDS)); },
    async 'productCopy:updateBatch'([command]) {
      return updateProductCopyBatch(command as import('../../shared/types.ts').ProductCopyBatchCommand);
    },
    async 'productCopy:getCategoryReuse'([copyId]) {
      return getProductCopyCategoryReuse(copyId as string);
    },
    async 'productCopy:listCreatedProductsForCopy'([copyId]) {
      if (typeof copyId !== 'string' || !copyId) throw new Error('请先选择本地商品');
      return listCreatedProductsForCopy(copyId);
    },
    async 'productCopy:listCreatedProducts'([accountId]) {
      if (typeof accountId !== 'string' || !accountId) throw new Error('请先选择目标微信小店');
      return listProductCopyCreatedProducts(accountId);
    },
    async 'productCopy:listPublishingFreightTemplates'([accountId]) {
      if (typeof accountId !== 'string') throw new Error('请选择目标店铺');
      return listProductPublishingFreightTemplates(accountId);
    },
    async 'productCopy:bindPublishingFreightTemplate'([accountId, templateId]) {
      if (typeof accountId !== 'string' || typeof templateId !== 'string') throw new Error('请选择店铺运费模板');
      const templates = await listProductPublishingFreightTemplates(accountId);
      const template = templates.find(option => option.templateId === templateId);
      if (!template) throw new Error('该运费模板不属于这家店铺或已失效');
      return bindCloudFreightTemplate(accountId, template.templateId, template.name);
    },
    async 'productCopy:savePublishingTemplate'([accountId, template]) {
      if (typeof accountId !== 'string') throw new Error('请选择目标店铺');
      return saveProductPublishingTemplate(accountId, { priceMultiplier: (template as ProductPublishingTemplate)?.priceMultiplier });
    },
    async 'productCopy:listPublishingRecords'([input]) {
      if (!input || typeof input !== 'object') throw new Error('上架记录分页参数无效');
      const { page, accountId, copyId, status, sort } = input as ProductPublishingPageQuery;
      const result = await listPublishingRecords({ page, status, accountId: typeof accountId === 'string' ? accountId : undefined,
        copyId: typeof copyId === 'string' ? copyId : undefined, sort: readTableSort(sort, PUBLISHING_SORT_FIELDS) });
      // 只补当前页的同步状态。同步队列读失败时仍可查看既有上架历史。
      const states = await getPublishedProductStatuses(result.items).catch(() => []);
      return { ...result, items: result.items.map((item, index) => ({ ...item, publishedSync: states[index] })) };
    },
    async 'productCopy:getPublishingRecord'([id]) {
      const record = typeof id === 'string' ? await getPublishingRecord(id) : null;
      if (!record) return null;
      const [publishedSync] = await getPublishedProductStatuses([record]).catch(() => []);
      return { ...record, publishedSync };
    },
    async 'productCopy:searchPublishingProducts'([search, accountId]) {
      return searchPublishingProducts(typeof search === 'string' ? search.slice(0, 512) : '',
        typeof accountId === 'string' ? accountId : undefined);
    },
    async 'productCopy:getPublishingDraftStores'([ids]) {
      if (!Array.isArray(ids) || ids.length > CLOUD_PRODUCT_PAGE_SIZE ||
        !ids.every(id => typeof id === 'string' && /^(taobao|tmall):\d{1,32}$/u.test(id))) {
        throw new Error('商品上架标记分页参数无效');
      }
      return getPublishingDraftStores(ids);
    },
    async 'productCopy:publication'([accountId, copyId, productId, action]) {
      if (typeof accountId !== 'string' || !accountId || typeof copyId !== 'string' || !copyId || typeof productId !== 'string' || !/^\d+$/u.test(productId)) {
        throw new Error('缺少有效的店铺或商品 ID');
      }
      if (action !== 'check' && action !== 'submit') throw new Error('不支持的发布操作');
      const localDraft = await getProductCopyCreatedProduct(accountId, copyId);
      if (localDraft?.productId !== productId) throw new Error('该微信商品与当前店铺和本地商品的上架记录不匹配');
      return runSingleAuditPublication(accountId, productId, action);
    },
    'productLibrary:reportAvailability': ([id, collectedAt]) => collectionReportAvailability(id as string, collectedAt as number),
    'productLibrary:submitReport': ([input]) => submitCollectionReport(input as CollectionReportInput),
    async 'productLibrary:previewImage'([url, cloud, hash]) {
      if (typeof url !== 'string' || typeof cloud !== 'boolean') return null;
      const image = cloud ? (typeof hash === 'string' ? await readCatalogImageByHash(hash) : undefined)
        : await readProductCopyImage(url);
      if (!image?.size || !/^image\/(?:jpeg|png|webp|gif|bmp|avif)$/iu.test(image.type)) return null;
      const bytes = new Uint8Array(await image.arrayBuffer());
      let binary = '';
      for (let offset = 0; offset < bytes.length; offset += 8192) {
        binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
      }
      return `data:${image.type};base64,${btoa(binary)}`;
    },
    async 'productLibrary:listLocal'([input]) {
      if (!input || typeof input !== 'object') throw new Error('商品分页参数无效');
      const { page, search, sort } = input as LocalProductPageQuery;
      return listLocalProductPage({ page, search: typeof search === 'string' ? search.slice(0, 512) : undefined,
        sort: readTableSort(sort, LOCAL_PRODUCT_SORT_FIELDS) });
    },
    async 'productLibrary:edit'([id, updatedAt, content]) {
      if (typeof id !== 'string' || typeof updatedAt !== 'number') throw new Error('商品参数无效');
      await editLocalProduct(id, updatedAt, content);
    },
    async 'productCatalog:access'() {
      return checkCloudProductAccess();
    },
    async 'productCatalog:list'([after, search, input]) {
      return listSharedProducts(typeof after === 'string' ? after : undefined,
        typeof search === 'string' ? search : undefined, readTableSort(input, CATALOG_PRODUCT_SORT_FIELDS));
    },
    async 'productCatalog:import'([id]) {
      if (typeof id !== 'string') throw new Error('共享商品 ID 无效');
      await importSharedProduct(id);
    },
    async 'productCopy:remove'(args) {
      await productCopyRecordStore.remove(args[0] as string);
    },
    async 'productCopy:getDraftParameterOptions'(args) {
      return getProductCopyDraftParameterOptions(args[0] as string);
    },
    async 'productCopy:getCreatedProduct'(args) {
      return getProductCopyCreatedProduct(args[0] as string, args[1] as string);
    },
    async 'productCopy:getDefaultSettings'(args) {
      return getProductCopyDefaultSettings(args[0] as string);
    },
    async 'productCopy:saveDefaultSettings'(args) {
      return saveProductCopyOptions(args[0] as string, args[1] as ProductCopyDefaultSettingsPatch);
    },
    async 'productCopy:open'(args) {
      return openProductCopySession(args[0] as CreateProductCopySessionInput);
    },
    async 'productCopy:getCurrentTabSession'(_args, sender) {
      return getCurrentTabSession(sender);
    },
    async 'productCopy:markPageReady'(args) {
      return updateProductCopySessionStatus(args[0] as string, 'page-ready');
    },
    async 'productCopy:reportChallenge'(args) {
      return reportProductCopyChallenge(args[0] as string, args[1] as TaobaoSecurityChallengeSnapshot);
    },
    async 'productCopy:resolveChallenge'(args) {
      return resolveProductCopyChallenge(args[0] as string);
    },
    async 'productCopy:stageSnapshot'([segment], sender) {
      stageCollectionSnapshot(collectionSender(sender).owner, segment as CollectionSnapshotSegment);
    },
    async 'productCopy:discardSnapshot'([id], sender) {
      if (typeof id === 'string') discardCollectionSnapshot(collectionSender(sender).owner, id);
    },
    async 'productCopy:saveCurrentPage'([input], sender) {
      const { url, tabId, owner } = collectionSender(sender);
      return saveCurrentPageProductCopy(url, tabId, takeCollectionSnapshot(owner, input as CollectionSnapshotInput));
    },
    async 'productCopy:complete'([sessionId, input], sender) {
      const { tabId, owner } = collectionSender(sender);
      return completeProductCopySession(sessionId as string, takeCollectionSnapshot(owner, input as CollectionSnapshotInput), tabId);
    },
    async 'productCopy:fail'(args) {
      return failProductCopySession(args[0] as string, args[1] as string);
    },
    async 'productCopy:suggestWxCategoryFromFullList'(args) {
      const { copyId } = args[0] as CreateWxProductDraftSuggestionInput;
      const listing = await getProductCopyRecord(copyId);
      if (!listing) throw new Error('采集商品不存在或已删除');
      const { paths, conversion } = await resolveWishopCategoryDetail(listing);
      return {
        copyId, catIds: paths[0]!, categoryPath: conversion.selectedPath?.split(' / '),
        attrs: [], confidence: 0, reason: '店小七服务端匹配', warnings: [],
      };
    },
    async 'productCopy:prepareWxDraftBoxProduct'(args) {
      return prepareWxDraftBoxProductFromCopyRecord(await withConfirmedTemplate(args[0] as CreateWxDraftBoxProductPrepareInput), {
        resolveAttributes: resolveWishopAttributes,
      });
    },
    async 'productCopy:createPreparedWxDraftBoxProduct'(args) {
      const input = args[0] as CreatePreparedWxDraftBoxProductInput;
      return runDraftPublishingAttempt(input, async (onProgress, onTemplateResolved) => {
        const settings = await requireAvailablePublishingTemplate(input.accountId, input.template);
        if (String(input.request.express_info?.template_id ?? '') !== settings.expressTemplateId) {
          throw new Error('草稿预览中的运费模板已变更，请重新生成草稿预览');
        }
        await ensureListingCategory(input.accountId, input.request.cats_v2.map(cat => cat.cat_id), settings.categoryPolicy, onProgress);
        return createPreparedWxDraftBoxProduct(input, { onProgress, onTemplateResolved });
      });
    },
    async 'productCopy:uploadToStore'([copyId, accountId, requestId, template, options]) {
      if (typeof copyId !== 'string' || !copyId.trim() || typeof accountId !== 'string' || !accountId.trim()) {
        throw new Error('请选择本地商品和微信小店');
      }
      // 云端上传每次重新拉取鉴权详情，即使本地已有同 ID 或已创建微信草稿。
      const cloudProduct = (options as { source?: unknown } | undefined)?.source === 'cloud'
        ? await getCloudProduct(copyId) : undefined;
      const force = Boolean((options as { force?: unknown } | undefined)?.force);
      const forceRefreshCache = Boolean((options as { forceRefreshCache?: unknown } | undefined)?.forceRefreshCache);
      const onProgress = typeof requestId === 'string' && requestId.length <= 100 ? (message: string) => {
        const payload: ProductCopyStoreUploadProgress = { requestId, accountId, timestamp: Date.now(), message };
        void chrome.runtime.sendMessage({ type: 'event', event: 'productCopy:storeUploadProgress', payload }).catch(() => {});
      } : undefined;
      return runDraftPublishingAttempt({ copyId, accountId, title: cloudProduct?.title, sourceUrl: cloudProduct?.sourceUrl },
        async (progress, captureTemplate, captureCategoryConversion) => {
          const selectedTemplate = template as ProductPublishingTemplate;
          const settings = await requireAvailablePublishingTemplate(accountId, selectedTemplate);
          return uploadProductCopyToStore(
            copyId,
            accountId,
            undefined,
            progress,
            resolved => captureTemplate({
              ...resolved,
              ...(selectedTemplate?.id ? { id: selectedTemplate.id } : {}),
              ...(selectedTemplate?.name ? { name: selectedTemplate.name } : {}),
            }),
            settings,
            captureCategoryConversion,
            { force, forceRefreshCache, cloudProduct },
          );
        }, onProgress);
    },
    async 'productCopy:createWxDraftBoxProduct'(args) {
      const input = args[0] as CreateWxDraftBoxProductInput;
      return runDraftPublishingAttempt(input, async (onProgress, onTemplateResolved) => {
        const settings = await requireAvailablePublishingTemplate(input.accountId, input.templateSelection);
        await ensureListingCategory(input.accountId, input.catIds, settings.categoryPolicy, onProgress);
        return createWxDraftBoxProductFromCopyRecord({
          ...input, expressTemplateId: settings.expressTemplateId,
          pricing: { ...(input.pricing ?? settings.pricing), multiplier: settings.pricing.multiplier },
          content: { ...(input.content ?? settings.content), platformImageLimits: settings.content.platformImageLimits },
          sku: { ...(input.sku ?? settings.sku), minSkuPriceFen: settings.sku.minSkuPriceFen },
        }, { onProgress, onTemplateResolved, resolveAttributes: resolveWishopAttributes });
      });
    },
    async 'productCopy:deleteCreatedWxDraftBoxProduct'(args) {
      const input = args[0] as DeleteCreatedWxDraftBoxProductInput;
      const current = await getProductCopyCreatedProduct(input.accountId, input.copyId);
      const draft = current?.productId === input.productId ? current : undefined;
      if (draft) await recordPublishingChange(draft, '开始删除草稿');
      try {
        const result = await deleteCreatedWxDraftBoxProduct(input);
        if (draft) {
          await recordPublishingChange(draft, result.deleted ? '已删除草稿' : `删除草稿失败：${result.error || '未知错误'}`,
            { deleted: result.deleted });
        }
        return result;
      } catch (error) {
        if (draft) await recordPublishingChange(draft, `删除草稿失败：${error instanceof Error ? error.message : '未知错误'}`);
        throw error;
      }
    },
  };
}
