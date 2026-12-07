import type {
  Account,
  CreateWxDraftBoxProductInput,
  ProductCopyDefaultSettings,
  ProductCopyRecord,
  ProductCopyStoreUploadResult,
  ProductPublishingTemplate,
  WxCategoryConversionRecord,
} from '../../shared/types.ts';
import { getAccounts } from '../store/account-repository.ts';
import { getProductCopyCreatedProduct } from '../store/product-copy-created-product-repository.ts';
import { getProductCopyDefaultSettings } from '../store/product-copy-default-settings-repository.ts';
import { getProductCopyRecord } from '../store/product-copy-record-repository.ts';
import {
  resolveWishopAttributes,
  resolveWishopCategory,
  resolveWishopCategoryDetail,
  type WishopCategoryResolution,
} from './wishop-category-client.ts';
import { getOrFetchWxCategoryProductRule } from './wx-category-product-rule-cache-service.ts';
import { MissingWxProductAttributesError } from './product-copy-wx-attribute-ai-service.ts';
import { ensureListingCategory } from './listing-category-admission.ts';
import { createWxDraftBoxProductFromCopyRecord } from './product-copy-wx-draft-service.ts';

export interface StoreDraftUploadDependencies {
  getAccounts: () => Promise<Pick<Account, 'id'>[]>;
  getCreatedProduct: (accountId: string, copyId: string) => Promise<{ productId: string } | null>;
  getDefaults: (accountId: string) => Promise<ProductCopyDefaultSettings>;
  getCopyRecord: (copyId: string) => Promise<ProductCopyRecord | null>;
  resolveCategory: (product: ProductCopyRecord, options?: { forceRefresh?: boolean }) => Promise<string[][]>;
  resolveCategoryDetail?: (product: ProductCopyRecord, options?: { forceRefresh?: boolean }) => Promise<WishopCategoryResolution>;
  ensureCategory?: typeof ensureListingCategory;
  createDraft: (
    input: CreateWxDraftBoxProductInput,
    onProgress?: (message: string) => void,
    onTemplateResolved?: (template: ProductPublishingTemplate) => void,
    uploadOptions?: { forceRefreshCache?: boolean; cloudProduct?: ProductCopyRecord },
  ) => Promise<{ productId: string }>;
}

const defaultDependencies: StoreDraftUploadDependencies = {
  getAccounts,
  ensureCategory: ensureListingCategory,
  getCreatedProduct: getProductCopyCreatedProduct,
  getDefaults: getProductCopyDefaultSettings,
  getCopyRecord: getProductCopyRecord,
  resolveCategory: (product, options) => resolveWishopCategory(product, undefined, options),
  resolveCategoryDetail: (product, options) => resolveWishopCategoryDetail(product, undefined, options),
  createDraft: (input, onProgress, onTemplateResolved, uploadOptions) => createWxDraftBoxProductFromCopyRecord(input, {
    onProgress,
    onTemplateResolved,
    getCopyRecord: uploadOptions?.cloudProduct ? async () => uploadOptions.cloudProduct! : undefined,
    getCategoryProductRule: () => getOrFetchWxCategoryProductRule(input.accountId, input.catIds),
    resolveAttributes: facts => resolveWishopAttributes(facts, undefined, {
      forceRefresh: Boolean(uploadOptions?.forceRefreshCache),
    }),
  }),
};

const uploads = new Map<string, { source: 'cloud' | 'local'; request: Promise<ProductCopyStoreUploadResult> }>();

function fallbackConversion(listing: ProductCopyRecord, paths: string[][]): WxCategoryConversionRecord {
  const primary = paths[0] ?? [];
  const source = listing.category.source;
  const sourceCategory = (source?.path?.filter(Boolean).join(' / ') || source?.name)?.trim() || undefined;
  return {
    sourceCategory,
    sourceCategoryId: source?.id?.trim() || undefined,
    selectedLeafId: primary.at(-1) ?? '',
    selectedCatIds: primary,
    selectedPath: primary.join(' / '),
    alternatives: paths.slice(1).map(catIds => ({
      leafId: catIds.at(-1) ?? '',
      catIds,
      path: catIds.join(' / '),
    })),
    cacheHit: false,
    candidateCount: 0,
    candidates: [],
    recordedAt: Date.now(),
  };
}

/** 把类目转换明细清晰地输出到执行日志，便于在上传弹窗与上架记录中直接核查。 */
function emitCategoryConversionLogs(
  conversion: WxCategoryConversionRecord,
  onProgress?: (message: string) => void,
): void {
  if (!onProgress) return;
  const sourceText = conversion.sourceCategory
    ? `${conversion.sourceCategory}${conversion.sourceCategoryId ? ` (${conversion.sourceCategoryId})` : ''}`
    : (conversion.sourceCategoryId ? `ID ${conversion.sourceCategoryId}` : '未采集到来源类目');

  onProgress(`类目转换结果：来源「${sourceText}」 → 微信「${conversion.selectedPath} (${conversion.selectedLeafId})」`);
  if (conversion.alternatives.length > 0) {
    const altText = conversion.alternatives.map(item => `${item.path} (${item.leafId})`).join('；');
    onProgress(`备选类目：${altText}`);
  }
  const cacheLabel = conversion.forcedRefresh
    ? '已跳过缓存强制重新推理'
    : conversion.cacheSource === 'title'
      ? '命中标题永久缓存'
      : conversion.cacheSource === 'source_category'
        ? '命中来源类目永久映射'
        : conversion.cacheHit
          ? '命中服务端缓存'
          : '模型实时推理';

  const detailParts = [
    cacheLabel,
    conversion.model ? `模型 ${conversion.model}` : '',
    conversion.candidateCount > 0 ? `召回 ${conversion.candidateCount} 个候选` : '',
    typeof conversion.durationMs === 'number' ? `耗时 ${conversion.durationMs}ms` : '',
    conversion.logId !== undefined ? `服务端记录 #${conversion.logId}` : '',
    conversion.requestId ? `requestId ${conversion.requestId}` : '',
  ].filter(Boolean);
  if (detailParts.length > 0) {
    onProgress(`转换详情：${detailParts.join('，')}`);
  }
}

async function upload(
  copyId: string,
  accountId: string,
  dependencies: StoreDraftUploadDependencies,
  onProgress?: (message: string) => void,
  onTemplateResolved?: (template: ProductPublishingTemplate) => void,
  confirmedSettings?: ProductCopyDefaultSettings,
  onCategoryConversionResolved?: (record: WxCategoryConversionRecord) => void,
  options?: { force?: boolean; forceRefreshCache?: boolean; cloudProduct?: ProductCopyRecord },
): Promise<ProductCopyStoreUploadResult> {
  onProgress?.('检查店铺绑定和已有草稿记录');
  const accounts = await dependencies.getAccounts();
  if (!accounts.some(account => account.id === accountId)) throw new Error('目标店铺已解绑，请重新选择');
  const existing = await dependencies.getCreatedProduct(accountId, copyId);
  if (existing) {
    if (!options?.force) return { status: 'existing', productId: existing.productId };
    onProgress?.(`已有草稿记录 ${existing.productId}，本次将强制重新创建新草稿`);
  }

  onProgress?.(options?.cloudProduct ? '使用云端商品快照' : '读取本地采集商品');
  const listing = options?.cloudProduct ?? await dependencies.getCopyRecord(copyId);
  if (!listing) throw new Error('采集商品不存在或已删除');

  const forceRefresh = Boolean(options?.forceRefreshCache);
  onProgress?.(forceRefresh ? '正在强制请求店小七服务端重新匹配微信类目（跳过缓存）' : '正在请求店小七服务端匹配微信类目');
  const resolution: WishopCategoryResolution = dependencies.resolveCategoryDetail
    ? await dependencies.resolveCategoryDetail(listing, { forceRefresh })
    : await (async () => {
        const paths = await dependencies.resolveCategory(listing, { forceRefresh });
        return { paths, conversion: fallbackConversion(listing, paths) };
      })();

  const categoryPaths = resolution.paths;
  onProgress?.(`类目匹配完成，共 ${categoryPaths.length} 个候选`);
  emitCategoryConversionLogs(resolution.conversion, onProgress);
  onCategoryConversionResolved?.(resolution.conversion);

  const labelByLeafId = new Map<string, string>([
    [resolution.conversion.selectedLeafId, resolution.conversion.selectedPath],
    ...resolution.conversion.alternatives.map(item => [item.leafId, item.path] as const),
  ]);

  const defaults = confirmedSettings ?? await dependencies.getDefaults(accountId);
  const { expressTemplateId, afterSaleAddressId, brandId, pricing, content, sku, autoSourceBinding } = defaults;
  const missing: string[] = [];
  for (const catIds of categoryPaths) {
    const leafId = catIds.at(-1) ?? '';
    const label = labelByLeafId.get(leafId);
    onProgress?.(label ? `开始校验微信类目 ${label} (${leafId})` : `开始校验微信类目 ${leafId}`);
    try {
      await dependencies.ensureCategory?.(accountId, catIds, defaults.categoryPolicy, onProgress);
      const { productId } = await dependencies.createDraft({
        accountId, copyId, catIds, expressTemplateId, afterSaleAddressId, brandId,
        pricing, content, sku, defaultStockNum: sku.defaultStockNum, autoSourceBinding,
      }, onProgress, onTemplateResolved, { forceRefreshCache: forceRefresh, cloudProduct: options?.cloudProduct });
      return { status: 'created', productId };
    } catch (error) {
      if (!(error instanceof MissingWxProductAttributesError)) throw error;
      missing.push(error.message);
      onProgress?.(`跳过候选类目：${error.message}`);
    }
  }
  throw new Error(missing.join('；') || '没有可用的微信小店类目');
}

/** 同一商品和店铺共享正在运行的请求，连续点击时只创建一次草稿。 */
export function uploadProductCopyToStore(
  copyId: string,
  accountId: string,
  dependencies = defaultDependencies,
  onProgress?: (message: string) => void,
  onTemplateResolved?: (template: ProductPublishingTemplate) => void,
  confirmedSettings?: ProductCopyDefaultSettings,
  onCategoryConversionResolved?: (record: WxCategoryConversionRecord) => void,
  options?: { force?: boolean; forceRefreshCache?: boolean; cloudProduct?: ProductCopyRecord },
): Promise<ProductCopyStoreUploadResult> {
  const key = JSON.stringify([accountId, copyId]);
  const source = options?.cloudProduct ? 'cloud' : 'local';
  const existing = uploads.get(key);
  if (existing) {
    if (existing.source !== source) throw new Error('同一商品正在从另一商品库上传，请稍后重试');
    onProgress?.('同一商品已在上传，等待该请求完成');
    return existing.request;
  }
  const request = upload(
    copyId,
    accountId,
    dependencies,
    onProgress,
    onTemplateResolved,
    confirmedSettings,
    onCategoryConversionResolved,
    options,
  ).finally(() => uploads.delete(key));
  uploads.set(key, { source, request });
  return request;
}
