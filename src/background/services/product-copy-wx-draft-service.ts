import { parseSourcePriceFen, selectSourceSkus, sourcePriceRejection } from '../../shared/product-copy-sku-prices.ts';
import { attributeFingerprint, categoryFingerprint, rememberCreatedDraft } from './product-copy-reuse-service.ts';
import { readProductResult } from '../store/product-copy-reuse-repository.ts';
import type {
  ProductCopyRecord,
  ProductPublishingTemplate,
  CreatePreparedWxDraftBoxProductInput,
  CreateWxDraftBoxProductInput,
  CreateWxDraftBoxProductPrepareInput,
  DeleteCreatedWxDraftBoxProductInput,
  DeleteCreatedWxDraftBoxProductResult,
  WxDraftBoxProductPrepareResult,
  WxProductDraftCreationResult,
  WxProductDraftBoxPreparedRequest,
  WxProductDraftSkuReconciliation,
} from '../../shared/types.ts';
import type { AppSettings } from '../../shared/settings.ts';
import type { OpenAiCompatibleJsonCompletionInput } from '../ai/openai-compatible-client.ts';
import type { WxShopCategoryProductRule, WxShopListingClient } from '../wxshop/listing/types.ts';
import { createDiagnosticLogger } from '../logging/diagnostic-logger.ts';
import {
  removeProductCopyCreatedProduct,
  saveProductCopyCreatedProduct,
} from '../store/product-copy-created-product-repository.ts';
import { addProductCopySourceBinding, setProductSources } from '../store/product-source-repository.ts';
import {
  mapProductCopyRecordToWxAddProductRequest,
} from './product-copy-wx-draft-mapper.ts';
import { selectProductCopyListingImages } from '../../shared/product-copy-image-upload-plan.ts';
import { WX_SHOP_IMAGE_LIMITS } from '../../shared/settings.ts';
import { reconcileWxDraftSkuPrices } from './product-copy-wx-draft-reconciliation.ts';
import { generateRuleDrivenWxProductAttributes, type RuleDrivenAttributeFacts } from './product-copy-wx-attribute-ai-service.ts';
import {
  type ProductCopyImageDownloadResult,
  type WxDraftImageUploadSource,
  uploadWxDraftSourceImages,
} from './product-copy-image-transfer-service.ts';
import { getListingSourceDestination, markListingSourceDeleted, recordListingSource } from './listing-source-sync.ts';
import { trackPublishedProduct } from './published-product-sync.ts';
import { getCachedWxCategoryProductRule } from './wx-category-product-rule-cache-service.ts';

type ActivityRecorder = (input: Record<string, unknown>) => Promise<unknown>;
type CompleteJson = (input: OpenAiCompatibleJsonCompletionInput) => Promise<unknown>;

const DEFAULT_DRAFT_STOCK_NUM = 999;

export interface WxDraftBoxProductDependencies {
  onProgress?: (message: string) => void;
  onTemplateResolved?: (template: ProductPublishingTemplate) => void;
  getCopyRecord?: (copyId: string) => Promise<ProductCopyRecord | null>;
  getClient?: (accountId: string) => Promise<WxShopListingClient>;
  getCategoryProductRule?: (catId: string) => Promise<WxShopCategoryProductRule | null>;
  getSettings?: () => Promise<AppSettings>;
  completeJson?: CompleteJson;
  resolveAttributes?: (input: RuleDrivenAttributeFacts) => Promise<unknown>;
  downloadImage?: (source: WxDraftImageUploadSource) => Promise<ProductCopyImageDownloadResult>;
  recordCreatedProduct?: (result: WxProductDraftCreationResult, source?: ProductCopyRecord | null) => Promise<unknown>;
  removeCreatedProduct?: (accountId: string, copyId: string) => Promise<unknown>;
  recordProductSource?: (result: WxProductDraftCreationResult, source?: ProductCopyRecord | null) => Promise<unknown>;
  removeProductSourceBinding?: (accountId: string, productId: string) => Promise<unknown>;
  recordStarted?: ActivityRecorder;
  recordCompleted?: ActivityRecorder;
  recordFailed?: ActivityRecorder;
}

function createRunId(input: { accountId: string; copyId: string }): string {
  return `createWxDraftBoxProduct:${input.accountId}:${input.copyId}:${Date.now()}`;
}

function createPrepareRunId(input: { accountId: string; copyId: string }): string {
  return `prepareWxDraftBoxProduct:${input.accountId}:${input.copyId}:${Date.now()}`;
}

function createDeleteRunId(input: { accountId: string; copyId: string; productId: string }): string {
  return `deleteCreatedWxDraftBoxProduct:${input.accountId}:${input.copyId}:${input.productId}:${Date.now()}`;
}

function validateInput(input: { accountId: string; copyId: string }): void {
  if (!input.accountId.trim()) throw new Error('缺少微信小店账号 ID');
  if (!input.copyId.trim()) throw new Error('缺少本地采集商品 ID');
}

function validateDeleteInput(input: DeleteCreatedWxDraftBoxProductInput): void {
  validateInput(input);
  if (!input.productId.trim()) throw new Error('缺少要删除的微信小店商品 ID');
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

/** 活动日志详情里的对账状态后缀：创建与核对分开表述，不夸大成功。 */
function describeReconciliationStatus(reconciliation: WxProductDraftSkuReconciliation): string {
  if (reconciliation.status === 'verified') return '，逐 SKU 对账通过';
  if (reconciliation.status === 'mismatch') return `，逐 SKU 对账不一致 ${reconciliation.mismatches.length} 项`;
  return '，自动对账未完成';
}

/**
 * 草稿创建成功后，立即回读微信小店草稿并对每个 SKU 售价做逐条对账。
 *
 * 关键边界：回读或对账失败不推翻「草稿已创建」这一事实，也不抛出异常——
 * 创建结果会带着对账状态如实返回给调用方（verified / mismatch / failed），
 * 由用户决定保留还是删除，绝不把「请求已发送」包装成完整成功。
 */
async function reconcileCreatedDraftSkuPrices(
  client: WxShopListingClient,
  productId: string,
  request: WxProductDraftBoxPreparedRequest,
  logger: ReturnType<typeof createDiagnosticLogger>,
  accountId: string,
  copyId: string,
): Promise<WxProductDraftSkuReconciliation> {
  try {
    const detail = await client.getProductDetailFull(productId);
    const reconciliation = reconcileWxDraftSkuPrices(request.skus, detail.skus ?? []);
    if (reconciliation.status === 'verified') {
      logger.info('微信小店草稿逐 SKU 售价对账通过', {
        accountId,
        copyId,
        productId,
        skuCount: reconciliation.actualSkuCount,
      });
    } else {
      logger.warn('微信小店草稿逐 SKU 售价对账不一致', {
        accountId,
        copyId,
        productId,
        mismatchCount: reconciliation.mismatches.length,
        expectedSkuCount: reconciliation.expectedSkuCount,
        actualSkuCount: reconciliation.actualSkuCount,
      });
    }
    return reconciliation;
  } catch (error) {
    const message = errorMessage(error, '创建后回读微信小店草稿失败');
    logger.warn('创建后回读微信小店草稿失败，未能逐 SKU 对账，草稿已创建', {
      accountId,
      copyId,
      productId,
      error: message,
    });
    return {
      status: 'failed',
      expectedSkuCount: request.skus.length,
      actualSkuCount: 0,
      mismatches: [],
      error: message,
    };
  }
}

function leafCategoryId(catIds: string[]): string {
  return catIds.at(-1)?.trim() || '';
}

async function resolveExpressTemplateId(
  input: CreateWxDraftBoxProductPrepareInput,
  client: WxShopListingClient,
  logger = createDiagnosticLogger({ domain: 'productCopy', component: 'WxDraftPrepare' }),
): Promise<string> {
  const manualTemplateId = input.expressTemplateId?.trim();
  if (manualTemplateId) return manualTemplateId;

  logger.info('开始读取微信小店默认运费模板');
  const templateIds = await client.getFreightTemplateIds();
  const templateId = templateIds[0]?.trim();
  if (!templateId) throw new Error('微信小店没有可用运费模板，请先在微信小店后台配置默认运费模板');
  logger.info('已选择微信小店运费模板', { templateId });
  return templateId;
}

async function resolveAfterSaleAddressId(
  input: CreateWxDraftBoxProductPrepareInput,
  client: WxShopListingClient,
  logger = createDiagnosticLogger({ domain: 'productCopy', component: 'WxDraftPrepare' }),
): Promise<string> {
  const manualAddressId = input.afterSaleAddressId?.trim();
  if (manualAddressId) return manualAddressId;

  logger.info('开始读取微信小店默认售后地址');
  const addressIds = await client.getMerchantAddressIds();
  if (addressIds.length === 0) throw new Error('微信小店没有可用售后地址，请先在微信小店后台配置默认售后地址');

  const addressDetails = [];
  for (const addressId of addressIds) {
    try {
      addressDetails.push(await client.getMerchantAddressDetail(addressId));
    } catch (error) {
      logger.warn('读取微信小店地址详情失败，继续尝试其它地址', {
        addressId,
        error: errorMessage(error, '地址详情读取失败'),
      });
    }
  }

  const selected = addressDetails.find(detail => detail.defaultRecv)
    || addressDetails.find(detail => detail.recvAddr)
    || addressDetails.find(detail => detail.defaultSend)
    || addressDetails[0];
  const addressId = selected?.addressId || addressIds[0];
  logger.info('已选择微信小店售后地址', { addressId });
  return addressId;
}

async function resolveWxDraftSystemDefaults(
  input: CreateWxDraftBoxProductPrepareInput,
  client: WxShopListingClient,
  logger = createDiagnosticLogger({ domain: 'productCopy', component: 'WxDraftPrepare' }),
): Promise<{ expressTemplateId: string; afterSaleAddressId: string; defaultStockNum: number }> {
  const [expressTemplateId, afterSaleAddressId] = await Promise.all([
    resolveExpressTemplateId(input, client, logger),
    resolveAfterSaleAddressId(input, client, logger),
  ]);
  return {
    expressTemplateId,
    afterSaleAddressId,
    defaultStockNum: input.defaultStockNum ?? DEFAULT_DRAFT_STOCK_NUM,
  };
}

async function uploadCopyRecordImages(
  listing: ProductCopyRecord,
  input: CreateWxDraftBoxProductPrepareInput,
  client: WxShopListingClient,
  selectedImages: ReturnType<typeof selectProductCopyListingImages>,
  dependencies: Pick<WxDraftBoxProductDependencies, 'downloadImage' | 'onProgress'>,
  logger = createDiagnosticLogger({ domain: 'productCopy', component: 'WxDraftPrepare' }),
): Promise<Map<string, string>> {
  return uploadWxDraftSourceImages(listing, client, {
    logger,
    selectedImages,
    pricing: input.pricing,
    content: input.content,
    sku: input.sku,
    downloadImage: dependencies.downloadImage,
    onProgress: dependencies.onProgress,
  });
}

async function defaultGetCopyRecord(copyId: string): Promise<ProductCopyRecord | null> {
  const repository = await import('../store/product-copy-record-repository.ts');
  return repository.getProductCopyRecord(copyId);
}

async function defaultGetClient(accountId: string): Promise<WxShopListingClient> {
  const registry = await import('../wxshop/client-registry.ts');
  return registry.getListingClient(accountId, 'productCopy');
}

async function defaultGetCategoryProductRule(catId: string): Promise<WxShopCategoryProductRule | null> {
  return getCachedWxCategoryProductRule(catId);
}

async function defaultRecordStarted(input: Record<string, unknown>): Promise<unknown> {
  const activityLog = await import('../activity-logs/activity-log-service.ts');
  return activityLog.recordActivityStarted(input as never);
}

async function defaultRecordCompleted(input: Record<string, unknown>): Promise<unknown> {
  const activityLog = await import('../activity-logs/activity-log-service.ts');
  return activityLog.recordActivityCompleted(input as never);
}

async function defaultRecordFailed(input: Record<string, unknown>): Promise<unknown> {
  const activityLog = await import('../activity-logs/activity-log-service.ts');
  return activityLog.recordActivityFailed(input as never);
}

async function defaultRecordCreatedProduct(
  result: WxProductDraftCreationResult,
  source?: ProductCopyRecord | null,
): Promise<unknown> {
  return saveProductCopyCreatedProduct(result, source ?? await defaultGetCopyRecord(result.copyId));
}

async function defaultRemoveCreatedProduct(accountId: string, copyId: string): Promise<unknown> {
  return removeProductCopyCreatedProduct(accountId, copyId);
}

async function defaultRemoveProductSourceBinding(accountId: string, productId: string): Promise<unknown> {
  return setProductSources(accountId, productId, []);
}

async function defaultRecordProductSource(
  result: WxProductDraftCreationResult,
  source?: ProductCopyRecord | null,
): Promise<unknown> {
  const copyRecord = source ?? await defaultGetCopyRecord(result.copyId);
  if (!copyRecord) throw new Error('采集商品不存在或已删除，无法自动关联货源');
  return addProductCopySourceBinding(result, copyRecord);
}

function summarizePreparedRequest(
  input: CreateWxDraftBoxProductPrepareInput,
  uploadedImageCount: number,
  request: WxProductDraftBoxPreparedRequest,
  warnings: string[],
): WxDraftBoxProductPrepareResult {
  return {
    accountId: input.accountId,
    copyId: input.copyId,
    request,
    uploadedImageCount,
    preparedAt: Date.now(),
    warnings,
    summary: {
      title: request.title,
      headImageCount: request.head_imgs.length,
      detailImageCount: request.desc_info?.imgs?.length || 0,
      skuCount: request.skus.length,
      attrCount: request.attrs?.length || 0,
      listing: false,
    },
  };
}

async function resolveWxDraftProductAttributes(
  input: CreateWxDraftBoxProductPrepareInput,
  listing: ProductCopyRecord,
  dependencies: Pick<WxDraftBoxProductDependencies, 'getCategoryProductRule' | 'getSettings' | 'completeJson' | 'resolveAttributes' | 'onProgress'>,
  logger = createDiagnosticLogger({ domain: 'productCopy', component: 'WxDraftPrepare' }),
): Promise<{
  attrs: CreateWxDraftBoxProductPrepareInput['attrs'];
  warnings: string[];
  attributeFingerprint: string;
}> {
  const catId = leafCategoryId(input.catIds);
  if (!catId) throw new Error('缺少微信小店叶子类目 ID，无法读取类目发品规则');

  dependencies.onProgress?.(`读取微信类目 ${catId} 的发品规则`);
  logger.info('开始读取本地微信小店类目发品规则缓存', { catId });
  const loadCategoryRule = dependencies.getCategoryProductRule || defaultGetCategoryProductRule;
  const categoryRule = await loadCategoryRule(catId);
  if (!categoryRule) {
    throw new Error(`微信小店类目 ${catId} 的发品规则未缓存，请先在设置页点击「下载类目发品规则」`);
  }
  logger.info('开始按本地微信类目规则处理商品参数', {
    catId,
    requiredAttrCount: categoryRule.productAttrs.filter(rule => rule.required).length,
  });
  const signature = await attributeFingerprint(listing, categoryRule);
  const cached = typeof chrome !== 'undefined' && chrome.storage?.local
    ? await readProductResult(input.copyId).catch(() => undefined)
    : undefined;
  if (!input.attrs?.length && cached?.attributeFingerprint === signature &&
      cached.catIds.join('/') === input.catIds.join('/')) {
    dependencies.onProgress?.('复用已确认的必填属性');
    return { attrs: cached.attrs, warnings: ['必填属性沿用上次创建草稿时确认的结果。'], attributeFingerprint: signature };
  }
  const required = categoryRule.productAttrs.filter(rule => rule.required).length;
  if (required) dependencies.onProgress?.(`正在匹配 ${required} 项必填属性`);
  const result = await generateRuleDrivenWxProductAttributes({
    copyId: input.copyId,
    listing,
    categoryRule,
    providedAttrs: input.attrs,
  }, {
    getSettings: dependencies.getSettings,
    completeJson: dependencies.completeJson,
    resolveAttributes: dependencies.resolveAttributes,
  });
  logger.info('微信小店类目属性 AI 补齐完成', {
    catId,
    productRuleCount: categoryRule.productAttrs.length,
    requiredAttrCount: result.requiredAttrCount,
    outputAttrCount: result.attrs.length,
    aiAttrCount: result.aiAttrCount,
    warningCount: result.warnings.length,
  });
  result.warnings.forEach(warning => logger.warn('微信小店商品参数已由 AI 按类目规则补齐', { warning }));
  return {
    attrs: result.attrs,
    attributeFingerprint: signature,
    warnings: result.warnings,
  };
}

export async function prepareWxDraftBoxProductFromCopyRecord(
  input: CreateWxDraftBoxProductPrepareInput,
  dependencies: WxDraftBoxProductDependencies = {},
): Promise<WxDraftBoxProductPrepareResult> {
  validateInput(input);
  const runId = createPrepareRunId(input);
  const logger = createDiagnosticLogger({
    domain: 'productCopy',
    component: 'WxDraftPrepare',
    accountId: input.accountId,
  });
  const recordStarted = dependencies.recordStarted || defaultRecordStarted;
  const recordCompleted = dependencies.recordCompleted || defaultRecordCompleted;
  const recordFailed = dependencies.recordFailed || defaultRecordFailed;
  const activityBase = {
    domain: 'productCopy' as const,
    scope: 'account' as const,
    accountId: input.accountId,
    trigger: 'manual' as const,
    runId,
    metadata: {
      copyId: input.copyId,
      catIds: input.catIds.join('/'),
      submitMode: 'draftBox',
    },
  };

  await recordStarted({
    ...activityBase,
    title: '微信小店草稿数据生成开始',
    detail: `采集商品：${input.copyId}`,
  });

  try {
    logger.info('开始读取本地采集商品', { copyId: input.copyId });
    const loadCopyRecord = dependencies.getCopyRecord || defaultGetCopyRecord;
    const listing = await loadCopyRecord(input.copyId);
    if (!listing) throw new Error('采集商品不存在或已删除');

    const { accepted, warnings: skuWarnings } = selectSourceSkus(listing, input.sku?.minSkuPriceFen);
    for (const warning of skuWarnings) {
      await logger.warn(warning, { copyId: input.copyId });
      dependencies.onProgress?.(warning);
    }
    if (listing.sku.matrix.length) {
      if (!accepted.length) throw new Error('没有可上架的规格：货源价格无效或低于模板门槛');
    } else {
      const reason = sourcePriceRejection(parseSourcePriceFen(listing.price.rangeText), input.sku?.minSkuPriceFen);
      if (reason) throw new Error(`没有可上架的规格：${reason}`);
    }

    logger.info('开始创建微信小店 client', { copyId: input.copyId });
    const getClient = dependencies.getClient || defaultGetClient;
    const client = await getClient(input.accountId);
    const attrResult = await resolveWxDraftProductAttributes(input, listing, dependencies, logger);
    dependencies.onProgress?.('必填属性校验通过，正在读取运费模板和售后地址');
    const defaults = await resolveWxDraftSystemDefaults(input, client, logger);
    const multiplier = input.pricing?.multiplier;
    const template: ProductPublishingTemplate = {
      ...(input.templateSelection?.id ? { id: input.templateSelection.id } : {}),
      ...(input.templateSelection?.name ? { name: input.templateSelection.name } : {}),
      priceMultiplier: typeof multiplier === 'number' && Number.isFinite(multiplier) && multiplier > 0 ? multiplier : 1,
      minSkuPriceFen: input.sku?.minSkuPriceFen,
      expressTemplateId: defaults.expressTemplateId,
    };
    dependencies.onTemplateResolved?.(template);
    const selectedImages = selectProductCopyListingImages(listing, input.content);
    if (selectedImages.main.length < 3) throw new Error('微信小店商品主图至少需要 3 张');
    const limits = input.content?.platformImageLimits ?? WX_SHOP_IMAGE_LIMITS;
    dependencies.onProgress?.(`微信小店选图：主图 ${selectedImages.main.length}/${listing.images.main.length} 张（上限 ${limits.main}），详情图 ${selectedImages.detail.length}/${listing.images.detail.length} 张（上限 ${Math.min(limits.detail, input.content?.maxDetailImages ?? limits.detail)}）`);
    const uploadedImages = await uploadCopyRecordImages(listing, input, client, selectedImages, dependencies, logger);
    dependencies.onProgress?.(`图片上传完成（${uploadedImages.size} 张），正在组装草稿数据`);
    logger.info('开始生成微信小店新增商品请求体', {
      copyId: input.copyId,
      uploadedImageCount: uploadedImages.size,
      skuCount: listing.sku.matrix.length,
      attrCount: attrResult.attrs?.length ?? listing.params.length,
      defaultStockNum: defaults.defaultStockNum,
    });
    const addProductRequest = mapProductCopyRecordToWxAddProductRequest(listing, {
      catIds: input.catIds,
      expressTemplateId: defaults.expressTemplateId,
      afterSaleAddressId: defaults.afterSaleAddressId,
      brandId: input.brandId,
      defaultStockNum: defaults.defaultStockNum,
      pricing: input.pricing,
      content: input.content,
      sku: input.sku,
      attrs: attrResult.attrs,
      uploadedImages,
      selectedImages,
    }) as WxProductDraftBoxPreparedRequest;
    const prepared = summarizePreparedRequest(input, uploadedImages.size, addProductRequest, [...attrResult.warnings, ...skuWarnings]);

    prepared.template = template;
    prepared.reuseSnapshot = {
      categoryFingerprint: await categoryFingerprint(listing),
      attributeFingerprint: attrResult.attributeFingerprint,
    };
    await recordCompleted({
      ...activityBase,
      title: '微信小店草稿数据生成完成',
      detail: addProductRequest.title,
      summary: {
        uploadedImages: uploadedImages.size,
      },
      metadata: {
        ...activityBase.metadata,
        headImageCount: prepared.summary.headImageCount,
        detailImageCount: prepared.summary.detailImageCount,
        skuCount: prepared.summary.skuCount,
        attrCount: prepared.summary.attrCount,
        warningCount: prepared.warnings.length,
      },
    });
    return prepared;
  } catch (error) {
    const message = errorMessage(error, '微信小店草稿数据生成失败');
    await logger.error('微信小店草稿数据生成失败', { copyId: input.copyId, reason: message }, error);
    await recordFailed({
      ...activityBase,
      title: '微信小店草稿数据生成失败',
      detail: `采集商品：${input.copyId}`,
      error: { message },
    });
    throw error;
  }
}

export async function createPreparedWxDraftBoxProduct(
  input: CreatePreparedWxDraftBoxProductInput,
  dependencies: WxDraftBoxProductDependencies = {},
): Promise<WxProductDraftCreationResult> {
  validateInput(input);
  if (input.request.listing !== 0) {
    throw new Error('草稿箱创建命令只允许提交 listing=0 的微信商品请求');
  }

  const runId = createRunId(input);
  const logger = createDiagnosticLogger({
    domain: 'productCopy',
    component: 'WxDraftCreate',
    accountId: input.accountId,
  });
  const recordStarted = dependencies.recordStarted || defaultRecordStarted;
  const recordCompleted = dependencies.recordCompleted || defaultRecordCompleted;
  const recordFailed = dependencies.recordFailed || defaultRecordFailed;
  const recordCreatedProduct = dependencies.recordCreatedProduct || defaultRecordCreatedProduct;
  const recordProductSource = dependencies.recordProductSource || defaultRecordProductSource;
  const activityBase = {
    domain: 'productCopy' as const,
    scope: 'account' as const,
    accountId: input.accountId,
    trigger: 'manual' as const,
    runId,
    metadata: {
      copyId: input.copyId,
    },
  };

  await recordStarted({
    ...activityBase,
    title: '微信小店商品草稿创建开始',
    detail: input.request.title,
  });

  try {
    const getClient = dependencies.getClient || defaultGetClient;
    const client = await getClient(input.accountId);
    if (input.template && Number.isFinite(input.template.priceMultiplier) && input.template.priceMultiplier > 0) {
      dependencies.onTemplateResolved?.({
        priceMultiplier: input.template.priceMultiplier,
        expressTemplateId: String(input.request.express_info?.template_id ?? '') || undefined,
      });
    }
    const loadCopyRecord = dependencies.getCopyRecord || defaultGetCopyRecord;
    const source = !dependencies.getClient || dependencies.getCopyRecord ? await loadCopyRecord(input.copyId) : undefined;
    if (!source?.sourceUrl && !dependencies.getClient) throw new Error('缺少原商品链接，请重新采集后再上货');
    const destination = source ? await getListingSourceDestination().catch(() => undefined) : undefined;
    dependencies.onProgress?.('正在调用微信接口创建草稿');
    const created = await client.addProduct(input.request);
    if (created.shopAppId && source?.sourceUrl) {
      await recordListingSource(created.shopAppId, created.productId, source, destination).catch(() => {
        logger.warn('微信草稿已创建，来源关联写入本地失败', { productId: created.productId });
      });
      await trackPublishedProduct(input.accountId, created.productId, undefined, created.shopAppId).catch(() => {
        logger.warn('微信草稿已创建，正式商品回查登记失败', { productId: created.productId });
      });
    }
    dependencies.onProgress?.(`微信已返回草稿 ID ${created.productId}，正在回读并核对 SKU`);
    const skuReconciliation = await reconcileCreatedDraftSkuPrices(
      client,
      created.productId,
      input.request,
      logger,
      input.accountId,
      input.copyId,
    );
    dependencies.onProgress?.(skuReconciliation.status === 'verified'
      ? `SKU 售价核对通过（${skuReconciliation.actualSkuCount} 个）`
      : skuReconciliation.status === 'mismatch' ? '草稿已创建，SKU 售价核对有差异' : '草稿已创建，未能完成 SKU 回读核对');
    const result: WxProductDraftCreationResult = {
      accountId: input.accountId,
      copyId: input.copyId,
      productId: created.productId,
      createTime: created.createTime,
      listing: 0,
      uploadedImageCount: input.uploadedImageCount,
      skuReconciliation,
    };

    await rememberCreatedDraft(input).catch(error => {
      logger.warn('类目和属性复用记录写入失败', { copyId: input.copyId, error: errorMessage(error, '本地保存失败') });
    });
    const reconciliationDetail = describeReconciliationStatus(skuReconciliation);
    await recordCompleted({
      ...activityBase,
      title: '微信小店商品草稿创建完成',
      detail: `${input.request.title}，商品 ID：${created.productId}${reconciliationDetail}`,
      summary: {
        uploadedImages: input.uploadedImageCount,
        skuReconciliation: skuReconciliation.status,
      },
    });
    try {
      await recordCreatedProduct(result, source);
    } catch (error) {
      logger.warn('复制完成记录写入失败，微信小店草稿已创建', {
        copyId: input.copyId,
        productId: created.productId,
        error: errorMessage(error, '复制完成记录写入失败'),
      });
    }
    if (input.autoSourceBinding === true) {
      const bindingSource = source ?? await loadCopyRecord(input.copyId);
      try {
        await recordProductSource(result, bindingSource);
      } catch (error) {
        logger.warn('复制商品货源自动关联失败，微信小店草稿已创建', {
          copyId: input.copyId,
          productId: created.productId,
          error: errorMessage(error, '复制商品货源自动关联失败'),
        });
      }
    }
    return result;
  } catch (error) {
    const message = errorMessage(error, '微信小店商品草稿创建失败');
    await logger.error('微信小店商品草稿创建失败', { copyId: input.copyId, reason: message }, error);
    await recordFailed({
      ...activityBase,
      title: '微信小店商品草稿创建失败',
      error: { message },
    });
    throw error;
  }
}

export async function createWxDraftBoxProductFromCopyRecord(
  input: CreateWxDraftBoxProductInput,
  dependencies: WxDraftBoxProductDependencies = {},
): Promise<WxProductDraftCreationResult> {
  // 同一次草稿生成和来源关联复用同一份快照，避免期间的重新采集改变关联。
  const loadCopyRecord = dependencies.getCopyRecord || defaultGetCopyRecord;
  const source = await loadCopyRecord(input.copyId);
  const draftDependencies = { ...dependencies, getCopyRecord: async () => source };
  const prepared = await prepareWxDraftBoxProductFromCopyRecord(input, draftDependencies);
  return createPreparedWxDraftBoxProduct({
    accountId: prepared.accountId,
    copyId: prepared.copyId,
    request: prepared.request,
    uploadedImageCount: prepared.uploadedImageCount,
    autoSourceBinding: input.autoSourceBinding,
    reuseSnapshot: prepared.reuseSnapshot,
  }, draftDependencies);
}

export async function deleteCreatedWxDraftBoxProduct(
  input: DeleteCreatedWxDraftBoxProductInput,
  dependencies: Pick<WxDraftBoxProductDependencies, 'getClient' | 'removeCreatedProduct' | 'removeProductSourceBinding' | 'recordStarted' | 'recordCompleted' | 'recordFailed'> = {},
): Promise<DeleteCreatedWxDraftBoxProductResult> {
  validateDeleteInput(input);

  const productId = input.productId.trim();
  const productTitle = input.productTitle?.trim() || productId;
  const runId = createDeleteRunId({ ...input, productId });
  const logger = createDiagnosticLogger({
    domain: 'productCopy',
    component: 'WxDraftCleanup',
    accountId: input.accountId,
  });
  const recordStarted = dependencies.recordStarted || defaultRecordStarted;
  const recordCompleted = dependencies.recordCompleted || defaultRecordCompleted;
  const recordFailed = dependencies.recordFailed || defaultRecordFailed;
  const removeCreatedProduct = dependencies.removeCreatedProduct || defaultRemoveCreatedProduct;
  const removeProductSourceBinding = dependencies.removeProductSourceBinding || defaultRemoveProductSourceBinding;
  const activityBase = {
    domain: 'productCopy' as const,
    scope: 'account' as const,
    accountId: input.accountId,
    trigger: 'manual' as const,
    runId,
    metadata: {
      copyId: input.copyId,
      productId,
      submitMode: 'draftBoxCleanup',
    },
  };

  await recordStarted({
    ...activityBase,
    title: '微信小店测试草稿删除开始',
    detail: productTitle,
  });

  try {
    logger.info('开始删除复制商品测试创建的微信小店草稿', {
      copyId: input.copyId,
      productId,
    });
    const getClient = dependencies.getClient || defaultGetClient;
    const result = await (await getClient(input.accountId)).deleteProduct(productId);

    if (result.errcode === 0) {
      if (result.shopAppId) await markListingSourceDeleted(result.shopAppId, productId).catch(() => {
        logger.warn('微信草稿已删除，来源关联状态写入本地失败', { productId });
      });
      await recordCompleted({
        ...activityBase,
        title: '微信小店测试草稿删除完成',
        detail: productTitle,
      });
      try {
        await removeCreatedProduct(input.accountId, input.copyId);
      } catch (error) {
        logger.warn('复制完成记录移除失败，微信小店测试草稿已删除', {
          copyId: input.copyId,
          productId,
          error: errorMessage(error, '复制完成记录移除失败'),
        });
      }
      try {
        await removeProductSourceBinding(input.accountId, productId);
      } catch (error) {
        logger.warn('复制商品货源关联移除失败，微信小店测试草稿已删除', {
          copyId: input.copyId,
          productId,
          error: errorMessage(error, '复制商品货源关联移除失败'),
        });
      }
      return {
        accountId: input.accountId,
        copyId: input.copyId,
        productId,
        deleted: true,
      };
    }

    const message = result.errmsg || '微信小店删除商品草稿失败';
    await recordFailed({
      ...activityBase,
      title: '微信小店测试草稿删除失败',
      detail: productTitle,
      error: { message, code: result.errcode },
    });
    return {
      accountId: input.accountId,
      copyId: input.copyId,
      productId,
      deleted: false,
      errorCode: result.errcode,
      error: message,
    };
  } catch (error) {
    const message = errorMessage(error, '微信小店测试草稿删除失败');
    logger.error('删除复制商品测试创建的微信小店草稿失败', {
      copyId: input.copyId,
      productId,
      error: message,
    });
    await recordFailed({
      ...activityBase,
      title: '微信小店测试草稿删除失败',
      detail: productTitle,
      error: { message },
    });
    throw error;
  }
}
