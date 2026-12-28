import { detectLoginHostRedirect, detectLoginPopupWidget } from '../dom/login-detector.ts';
import { mergeCollectedSkus, mergeCollectionParams } from '../../../shared/product-collection-merge.ts';
import { SKU_PRICE_ACCOUNT_WARNING } from '../../../shared/product-collection-fields.ts';
import { extensionApi } from '../../../shared/extension-api.ts';
import type { ProductCopySession, TaobaoProductSnapshot } from '../../../shared/types.ts';
import {
  buildTaobaoProductSnapshotFromPageModel,
  detectTaobaoProductDetailPage,
  isTaobaoProductSnapshotUseful,
  readTaobaoProductSnapshotFromDocument,
} from '../adapters/product-detail-collection-adapter.ts';
import { detectTaobaoSecurityChallenge } from '../adapters/security-challenge-adapter.ts';
import { collectTaobaoProductFromPageWorld, type PageWorldProductPayload } from './page-world-product-collector.ts';

function delay(ms: number): Promise<void> {
  return new Promise(resolve => window.setTimeout(resolve, ms));
}

function mergeSnapshot(primary: TaobaoProductSnapshot, fallback: TaobaoProductSnapshot): TaobaoProductSnapshot {
  const detailImages = primary.images.detail.length ? primary.images.detail : fallback.images.detail;
  const skuMatrix = primary.sku.matrix.length || primary.diagnostics.skuRosterRead
    ? mergeCollectedSkus(primary.sku.matrix, fallback.sku.matrix, false)
    : fallback.sku.matrix;
  const params = mergeCollectionParams(primary.params, fallback.params);
  const usedDocumentFallback = primary.diagnostics.usedDocumentFallback
    || !primary.title
    || !primary.shop.name
    || primary.images.main.length === 0
    || (!primary.images.detail.length && detailImages.length > 0)
    || params.length > primary.params.length
    || JSON.stringify(skuMatrix) !== JSON.stringify(primary.sku.matrix);
  return {
    ...primary,
    title: primary.title || fallback.title,
    shop: { name: primary.shop.name || fallback.shop.name },
    category: { source: primary.category.source || fallback.category.source },
    seller: primary.seller.shopName ? primary.seller : fallback.seller,
    price: { rangeText: primary.price.rangeText || fallback.price.rangeText },
    images: {
      main: primary.images.main.length > 0 ? primary.images.main : fallback.images.main,
      detail: detailImages,
      assets: shouldUseFallbackImageAssets(primary) ? mergeImageAssets(primary.images.assets, fallback.images.assets) : primary.images.assets,
    },
    detail: {
      text: primary.detail.text || fallback.detail.text,
      source: primary.detail.source !== 'none' ? primary.detail.source : fallback.detail.source,
      images: detailImages,
    },
    params,
    sku: {
      groups: primary.sku.groups.length > 0 ? primary.sku.groups : fallback.sku.groups,
      properties: primary.sku.properties.length > 0 ? primary.sku.properties : fallback.sku.properties,
      matrix: skuMatrix,
    },
    sales: { text: primary.sales.text || fallback.sales.text },
    delivery: { text: primary.delivery.text || fallback.delivery.text },
    diagnostics: {
      ...primary.diagnostics,
      usedDocumentFallback,
      sources: {
        ...fallback.diagnostics.sources,
        ...primary.diagnostics.sources,
        mainImages: primary.images.main.length ? 'pageModel' : fallback.diagnostics.sources.mainImages,
        sku: primary.sku.matrix.length || primary.diagnostics.skuRosterRead ? 'pageModel' : fallback.diagnostics.sources.sku,
        detail: primary.detail.source !== 'none' ? primary.detail.source : fallback.detail.source,
        params: [primary.params.length ? 'pageModel' : '', fallback.params.length ? 'documentDom' : ''].filter(Boolean).join('+') || 'none',
      },
      warnings: Array.from(new Set([...fallback.diagnostics.warnings, ...primary.diagnostics.warnings])),
    },
  };
}

function shouldUseFallbackImageAssets(snapshot: TaobaoProductSnapshot): boolean {
  return snapshot.images.assets.length === 0
    || snapshot.images.main.length === 0
    || snapshot.images.detail.length === 0;
}

function isTaobaoPlatformTpsImageUrl(url: string): boolean {
  return /!!600000\d+-\d+-tps-\d+-\d+/iu.test(url);
}

function shouldKeepMergedImageAsset(asset: TaobaoProductSnapshot['images']['assets'][number]): boolean {
  if (!asset.normalizedUrl) return false;
  /**
   * document fallback 可能扫到淘宝平台自己的说明图、角标和保障图。
   * 这些图片的 seller 段通常是 `!!600000...-tps-宽-高`，不是商家的商品素材。
   */
  if (isTaobaoPlatformTpsImageUrl(asset.normalizedUrl)) return false;
  if (asset.flags?.includes('platformPriceDescription')) return false;
  return true;
}

function mergeImageAssets(
  primary: TaobaoProductSnapshot['images']['assets'],
  fallback: TaobaoProductSnapshot['images']['assets'],
): TaobaoProductSnapshot['images']['assets'] {
  const seen = new Set<string>();
  const merged: TaobaoProductSnapshot['images']['assets'] = [];
  for (const asset of [...primary, ...fallback]) {
    if (!shouldKeepMergedImageAsset(asset) || seen.has(asset.normalizedUrl)) continue;
    seen.add(asset.normalizedUrl);
    merged.push(asset);
  }
  return merged;
}

async function collectProductSnapshot(mode: 'manual' | 'batch'): Promise<TaobaoProductSnapshot> {
  const url = location.href;
  if (mode === 'manual' && detectLoginHostRedirect().matched) {
    throw new Error('淘宝已跳转到登录页，请返回商品详情页后再采集');
  }
  if (!detectTaobaoProductDetailPage(url)) {
    throw new Error('当前页面不是淘宝或天猫商品详情页');
  }
  function assertSamePage() {
    if (location.href !== url) throw new Error('当前商品已变化，请重新采集');
    if (mode === 'batch' && detectTaobaoSecurityChallenge().detected) throw new Error('请先完成淘宝页面验证，再采集商品');
  }
  const snapshot = await collectWithSkuPriceRetry(async () => {
    assertSamePage();
    const result = await collectTaobaoProductSnapshotFromSources(() => {
      assertSamePage();
      return readTaobaoProductSnapshotFromDocument(document, url);
    }, collectTaobaoProductFromPageWorld);
    assertSamePage();
    return result;
  }, () => delay(600));
  if (!isTaobaoProductSnapshotUseful(snapshot) || (mode === 'manual' && !hasReadableProductData(snapshot))) {
    if (mode === 'manual' && detectLoginPopupWidget().matched) {
      throw new Error('当前页面未读取到商品资料，请先处理淘宝登录弹窗');
    }
    throw new Error('当前页面未读取到商品资料');
  }
  return snapshot;
}

function countMissingSkuPrices(snapshot: TaobaoProductSnapshot): number {
  if (!snapshot.diagnostics.usedPageModel) return 0;
  return snapshot.sku.matrix.filter(sku => sku.skuId?.trim() && sku.priceMoney == null && !sku.priceText.trim()).length;
}

/** 仅重读一次，同款同规格的本次数据可补齐价格，历史价格留到入库阶段处理。 */
export async function collectWithSkuPriceRetry(
  read: () => Promise<TaobaoProductSnapshot>,
  wait: () => Promise<void>,
): Promise<TaobaoProductSnapshot> {
  const initial = await read();
  if (!countMissingSkuPrices(initial)) return initial;

  await wait();
  const reread = await read();
  const sameProduct = reread.identity.itemId === initial.identity.itemId && reread.identity.platform === initial.identity.platform;
  const current = sameProduct && reread.diagnostics.usedPageModel
    ? { ...initial, sku: { ...initial.sku, matrix: mergeCollectedSkus(initial.sku.matrix, reread.sku.matrix, false) } }
    : initial;
  const missingCount = countMissingSkuPrices(current);
  if (!missingCount) return current;
  return { ...current, diagnostics: { ...current.diagnostics, skuPriceMissingCount: missingCount,
    warnings: [...current.diagnostics.warnings, SKU_PRICE_ACCOUNT_WARNING] } };
}

// 手动采集以实际读到的商品内容为准，URL 中的 ID 只用于识别商品。
function hasReadableProductData(snapshot: TaobaoProductSnapshot): boolean {
  return Boolean(snapshot.title || snapshot.price.rangeText || snapshot.images.main.length ||
    snapshot.images.detail.length || snapshot.detail.text || snapshot.sku.matrix.length || snapshot.params.length);
}

export async function collectCurrentProductPage() {
  return extensionApi.productCopy.saveCurrentPage(await collectProductSnapshot('manual'));
}

function documentFallback(snapshot: TaobaoProductSnapshot, warning: string): TaobaoProductSnapshot {
  return {
    ...snapshot,
    diagnostics: { ...snapshot.diagnostics, warnings: [...snapshot.diagnostics.warnings, warning] },
  };
}

export async function collectTaobaoProductSnapshotFromSources(
  readDocumentFallback: TaobaoProductSnapshot | (() => TaobaoProductSnapshot),
  pageWorldCollector: () => Promise<PageWorldProductPayload>,
): Promise<TaobaoProductSnapshot> {
  const readFallback = () => typeof readDocumentFallback === 'function' ? readDocumentFallback() : readDocumentFallback;
  let pageWorldPayload: PageWorldProductPayload;
  try {
    pageWorldPayload = await pageWorldCollector();
  } catch {
    return documentFallback(readFallback(), '商品快照读取失败，已使用页面可见数据');
  }
  const fallback = pageWorldPayload.documentSnapshot ?? readFallback();
  const snapshot = buildTaobaoProductSnapshotFromPageModel({
    pageModel: pageWorldPayload.pageModel,
    url: fallback.identity.url,
    detailContent: pageWorldPayload.detailContent,
  });
  if (snapshot.identity.itemId !== fallback.identity.itemId) {
    return documentFallback(fallback, '页面模型商品 ID 与当前页面不一致，已使用页面可见数据');
  }
  const merged = mergeSnapshot(snapshot, fallback);
  // 页面模型优先提供原始地址，渲染地址仅作为同一图片的取图候选。
  const rendered = new Map(fallback.images.assets.filter(asset => asset.currentSrc)
    .map(asset => [asset.normalizedUrl, asset.currentSrc]));
  for (const asset of merged.images.assets) asset.currentSrc ??= rendered.get(asset.normalizedUrl);

  return pageWorldPayload.pageModel
    ? merged
    : documentFallback(merged, '源页面未提供可读的商品模型，已保留页面可见数据');
}

export async function runProductCopyWorkflow(
  session: ProductCopySession,
): Promise<void> {
  try {
    await extensionApi.productCopy.markPageReady(session.id);
    const challenge = detectTaobaoSecurityChallenge();
    if (challenge.detected) {
      await extensionApi.productCopy.reportChallenge(session.id, challenge);
      return;
    }
    await delay(1200);
    await extensionApi.productCopy.complete(session.id, await collectProductSnapshot('batch'));
  } catch (error) {
    const message = error instanceof Error ? error.message : '淘宝商品采集失败';
    await extensionApi.productCopy.fail(session.id, message).catch(() => {});
  }
}
