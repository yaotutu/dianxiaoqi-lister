import type { DraftProduct, WxShopListingClient } from '../wxshop/listing/types';

type DraftReader = Pick<WxShopListingClient, 'getDraftProducts' | 'getProductDetail'>;

/** 列表有时返回重复 ID。读详情时仍校验它确实属于请求的商品。 */
async function* readDraftDetails(api: DraftReader, ids: string[], seen: Set<string>, signal?: AbortSignal,
  onReadError?: (productId: string, error: unknown) => void | Promise<void>): AsyncGenerator<DraftProduct> {
  for (const rawId of ids) {
    if (signal?.aborted) return;
    const productId = String(rawId);
    if (!/^\d{1,30}$/u.test(productId) || seen.has(productId)) continue;
    seen.add(productId);
    try {
      const detail = await api.getProductDetail(productId);
      if (String(detail.productId) !== productId) throw new Error('微信返回的商品 ID 不匹配');
      yield { ...detail, productId };
    } catch (error) {
      await onReadError?.(productId, error);
    }
  }
}

/** 草稿箱界面按微信游标读一页，逐条补齐筛选所需的草稿状态。 */
export async function readDraftProductPage(api: DraftReader, cursor: string, pageSize: number,
  onReadError: () => void) {
  const page = await api.getDraftProducts(pageSize, cursor);
  const products: DraftProduct[] = [];
  for await (const draft of readDraftDetails(api, page.productIds, new Set(), undefined, onReadError)) products.push(draft);
  const nextCursor = page.hasMore && page.nextKey && page.nextKey !== cursor ? page.nextKey : null;
  return { products, nextCursor };
}

export async function* streamDraftProducts(api: DraftReader, signal?: AbortSignal, onReadError?: (productId: string, error: unknown) => void | Promise<void>, restartAfterPage?: () => boolean): AsyncGenerator<DraftProduct> {
  const cursors = new Set<string>();
  const productIds = new Set<string>();
  let nextKey = '';
  let hasMore = true;

  while (hasMore) {
    if (signal?.aborted) return;
    const listResult = await api.getDraftProducts(30, nextKey);

    yield* readDraftDetails(api, listResult.productIds, productIds, signal, onReadError);
    if (signal?.aborted) return;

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
