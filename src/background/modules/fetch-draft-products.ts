import type { DraftProduct, WxShopListingClient } from '../wxshop/listing/types';

export async function* streamDraftProducts(api: Pick<WxShopListingClient, 'getDraftProducts' | 'getProductDetail'>, signal?: AbortSignal, onReadError?: (productId: string, error: unknown) => void): AsyncGenerator<DraftProduct> {
  const cursors = new Set<string>();
  const productIds = new Set<string>();
  let nextKey = '';
  let hasMore = true;

  while (hasMore) {
    if (signal?.aborted) return;
    const listResult = await api.getDraftProducts(30, nextKey);

    for (const rawId of listResult.productIds) {
      if (signal?.aborted) return;
      const productId = String(rawId);
      if (!/^\d{1,30}$/u.test(productId) || productIds.has(productId)) continue;
      productIds.add(productId);
      try {
        const detail = await api.getProductDetail(productId);
        if (String(detail.productId) !== productId) throw new Error('微信返回的商品 ID 不匹配');
        yield { ...detail, productId };
      } catch (error) {
        onReadError?.(productId, error);
      }
    }

    nextKey = listResult.nextKey;
    hasMore = listResult.hasMore && Boolean(nextKey) && !cursors.has(nextKey);
    cursors.add(nextKey);
  }
}
