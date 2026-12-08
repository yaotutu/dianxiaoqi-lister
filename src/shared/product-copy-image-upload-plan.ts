import { WX_SHOP_IMAGE_LIMITS } from './settings.ts';
import { selectSourceSkus } from './product-copy-sku-prices.ts';
import type {
  ProductCopyContentSettings,
  ProductCopyPricingSettings,
  ProductCopyRecord,
  ProductCopySkuSettings,
  TaobaoProductImageAsset,
  TaobaoProductImageRole,
} from './types.ts';

export interface ProductCopyImageUploadPlanOptions {
  pricing?: ProductCopyPricingSettings;
  content?: ProductCopyContentSettings;
  sku?: ProductCopySkuSettings;
}

export interface ProductCopyImageUploadPlanSource {
  sourceUrl: string;
  role: TaobaoProductImageRole;
  candidates: string[];
}

function uniqueStrings(values: string[]): string[] {
  return Array.from(new Set(values.map(value => value.trim()).filter(Boolean)));
}

function normalizeImageCandidate(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  return trimmed.startsWith('//') ? `https:${trimmed}` : trimmed.replace(/^http:\/\//i, 'https://');
}

function normalizeTaobaoImageIdentity(rawUrl: string): string {
  return normalizeImageCandidate(rawUrl)
    .replace(/~(?:crop|tplv|resize|q\d+|webp)[^~?#]*~/iu, '')
    .replace(/(\.(?:jpe?g|png|webp|gif))_(?:\d+x\d+(?:q\d+)?|q\d+|sum|webp)\.(?:jpe?g|png|webp|gif)_?(?:\.(?:webp))?(?=$|[?#])/iu, '$1')
    .replace(/_(?:\d+x\d+(?:q\d+)?|sum|webp)\.(jpe?g|png|webp|gif)(?=$|[?#])/iu, '.$1');
}

function normalizeImageCount(value: number | undefined): number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : 0;
}

function selectImages(
  sourceImages: string[],
  options: {
    skipFirst?: number;
    skipLast?: number;
    max?: number;
  },
): string[] {
  const unique = uniqueStrings(sourceImages);
  const skipFirst = normalizeImageCount(options.skipFirst);
  const skipLast = normalizeImageCount(options.skipLast);
  const end = skipLast > 0 ? Math.max(skipFirst, unique.length - skipLast) : unique.length;
  const selected = unique.slice(skipFirst, end);
  return options.max === undefined ? selected : selected.slice(0, Math.max(0, options.max));
}

function resolveMainSourceImages(listing: ProductCopyRecord, content?: ProductCopyContentSettings): string[] {
  return selectImages(listing.images.main, {
    skipFirst: content?.mainImageSkipFirst,
    skipLast: content?.mainImageSkipLast,
    max: content?.platformImageLimits?.main ?? WX_SHOP_IMAGE_LIMITS.main,
  });
}

function resolveDetailSourceImages(listing: ProductCopyRecord, mainSourceImages: string[], content?: ProductCopyContentSettings): string[] {
  const mainImageSet = new Set(mainSourceImages);
  return selectImages(listing.images.detail, {
    skipFirst: content?.detailImageSkipFirst,
    skipLast: content?.detailImageSkipLast,
  }).filter(url => !mainImageSet.has(url)).slice(0, Math.min(
    content?.maxDetailImages ?? Infinity, content?.platformImageLimits?.detail ?? WX_SHOP_IMAGE_LIMITS.detail,
  ));
}

function assetMatchesSource(asset: TaobaoProductImageAsset, sourceUrl: string): boolean {
  const normalizedSourceUrl = normalizeImageCandidate(sourceUrl);
  const sourceImageIdentity = normalizeTaobaoImageIdentity(sourceUrl);
  if (normalizeImageCandidate(asset.url) === normalizedSourceUrl) return true;
  if (normalizeImageCandidate(asset.normalizedUrl) === normalizedSourceUrl) return true;
  if (Object.values(asset.lazyAttrs || {}).some(value => normalizeImageCandidate(value) === normalizedSourceUrl)) return true;
  if (normalizeTaobaoImageIdentity(asset.url) === sourceImageIdentity) return true;
  if (normalizeTaobaoImageIdentity(asset.normalizedUrl) === sourceImageIdentity) return true;
  return Object.values(asset.lazyAttrs || {}).some(value => normalizeTaobaoImageIdentity(value) === sourceImageIdentity);
}

function candidatesFromAsset(asset: TaobaoProductImageAsset): string[] {
  return uniqueStrings([
    // 页面真实记录的原始 URL 往往是浏览器实际加载过的尺寸图，比强行还原出的“原图”更稳定。
    normalizeImageCandidate(asset.url),
    normalizeImageCandidate(asset.lazyAttrs?.src || ''),
    normalizeImageCandidate(asset.lazyAttrs?.['data-src'] || ''),
    normalizeImageCandidate(asset.lazyAttrs?.['data-ks-lazyload'] || ''),
    normalizeImageCandidate(asset.lazyAttrs?.['data-original'] || ''),
    normalizeImageCandidate(asset.lazyAttrs?.['data-lazy-src'] || ''),
    normalizeImageCandidate(asset.normalizedUrl),
  ]);
}

function resolveImageRole(listing: ProductCopyRecord, sourceUrl: string): TaobaoProductImageRole {
  const matchedAsset = listing.images.assets.find(asset => assetMatchesSource(asset, sourceUrl));
  if (matchedAsset?.role) return matchedAsset.role;
  if (listing.images.main.includes(sourceUrl)) return 'main';
  if (listing.images.detail.includes(sourceUrl)) return 'detail';
  if (listing.sku.matrix.some(sku => sku.imageUrl === sourceUrl)) return 'sku';
  return 'unknown';
}

function resolveImageCandidates(listing: ProductCopyRecord, sourceUrl: string): string[] {
  const matchedAssets = listing.images.assets.filter(asset => assetMatchesSource(asset, sourceUrl));
  return uniqueStrings([
    ...matchedAssets.flatMap(candidatesFromAsset),
    normalizeImageCandidate(sourceUrl),
  ]);
}

/** 主图和详情图按同一份选图结果生成上传与草稿字段。 */
export function selectProductCopyListingImages(listing: ProductCopyRecord, content?: ProductCopyContentSettings) {
  const main = resolveMainSourceImages(listing, content);
  return { main, detail: resolveDetailSourceImages(listing, main, content) };
}

export function collectProductCopyUploadSourceImages(
  listing: ProductCopyRecord,
  options: ProductCopyImageUploadPlanOptions = {},
  images = selectProductCopyListingImages(listing, options.content),
): string[] {
  const { accepted } = selectSourceSkus(listing, options.sku?.minSkuPriceFen);
  return uniqueStrings([
    ...images.main,
    ...images.detail,
    ...accepted.map(item => item.sku.imageUrl).filter(Boolean),
  ]);
}

export function buildProductCopyImageUploadPlan(
  listing: ProductCopyRecord,
  options: ProductCopyImageUploadPlanOptions = {},
  images?: ReturnType<typeof selectProductCopyListingImages>,
): ProductCopyImageUploadPlanSource[] {
  return collectProductCopyUploadSourceImages(listing, options, images).map(sourceUrl => ({
    sourceUrl,
    role: resolveImageRole(listing, sourceUrl),
    candidates: resolveImageCandidates(listing, sourceUrl),
  }));
}
