import type { DraftProduct, WxShopListingClient } from '../wxshop/listing/types';

export async function* streamDraftProducts(api: Pick<WxShopListingClient, 'getDraftProducts' | 'getProductDetail'>, signal?: AbortSignal, onReadError?: (productId: string, error: unknown) => void | Promise<void>, restartAfterPage?: () => boolean): AsyncGenerator<DraftProduct> {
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
        await onReadError?.(productId, error);
      }
    }

    // 写入可能缩短草稿集合。重读分页时保留商品去重，避免旧游标跨过未处理的草稿。
    if (listResult.hasMore && restartAfterPage?.()) {
      nextKey = '';
      cursors.clear();
      continue;
    }
    nextKey = listResult.nextKey;
    hasMore = listResult.hasMore && Boolean(nextKey) && !cursors.has(nextKey);
    cursors.add(nextKey);
  }
}
