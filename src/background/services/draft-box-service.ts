import { DRAFT_BOX_PAGE_SIZE, draftBoxStatusLabels, type DraftBoxDeleteItem, type DraftBoxFilter, type DraftBoxListResult, type DraftBoxRow, type DraftBoxSort } from '../../shared/draft-box.ts';
import { sortDraftBoxRows, toDraftBoxRow } from '../modules/draft-box-operations.ts';
import { readDraftProductPage, streamDraftProducts } from '../modules/fetch-draft-products.ts';
import { getListingClient } from '../wxshop/client-registry.ts';
import { requireAuditProductId, withProductStoreWriteLock } from './product-audit-service.ts';

import { deleteStoreFailedDraft } from './failed-draft-cleanup.ts';

const SORT_CACHE_MS = 5 * 60_000;
const MAX_SORTED_SHOPS = 3;
const draftSortCache = new Map<string, {
  id: string;
  expiresAt: number;
  snapshot: Promise<{ rows: DraftBoxRow[]; failedReads: number }>;
  sorted?: { scope: string; rows: DraftBoxRow[] };
}>();

export function clearDraftBoxSortCache(accountId: string): void {
  draftSortCache.delete(accountId);
}

/** 微信接口只给原始游标。用户主动排序时逐页读取摘要，再返回当前页。 */
async function listSortedDraftBox(accountId: string, filter: DraftBoxFilter, cursor: string, sort: DraftBoxSort): Promise<DraftBoxListResult> {
  const now = Date.now();
  for (const [id, entry] of draftSortCache) if (entry.expiresAt <= now) draftSortCache.delete(id);
  const scope = `${filter}:${sort.field}:${sort.direction}`;
  let entry = draftSortCache.get(accountId);
  let offset = 0;
  if (cursor) {
    const [id, position, ...scopeParts] = cursor.split(':');
    offset = Number(position);
    if (entry?.id !== id || scopeParts.join(':') !== scope || !Number.isSafeInteger(offset) || offset < DRAFT_BOX_PAGE_SIZE) {
      throw new Error('草稿排序结果已过期，请刷新后重试');
    }
  }
  if (!entry) {
    const snapshot = (async () => {
      const api = await getListingClient(accountId, 'productCopy');
      const rows: DraftBoxRow[] = [];
      let failedReads = 0;
      for await (const draft of streamDraftProducts(api, undefined, () => { failedReads++; })) rows.push(toDraftBoxRow(draft));
      return { rows, failedReads };
    })();
    if (draftSortCache.size >= MAX_SORTED_SHOPS) draftSortCache.delete(draftSortCache.keys().next().value!);
    // 从读取完成开始计时，多个排序请求可共用正在读取的同一份摘要。
    entry = { id: crypto.randomUUID(), expiresAt: Number.POSITIVE_INFINITY, snapshot };
    draftSortCache.set(accountId, entry);
  }
  try {
    const { rows, failedReads } = await entry.snapshot;
    if (draftSortCache.get(accountId) !== entry) throw new Error('草稿列表已更新，请刷新后重试');
    entry.expiresAt = Date.now() + SORT_CACHE_MS;
    if (entry.sorted?.scope !== scope) entry.sorted = { scope, rows: sortDraftBoxRows(rows, filter, sort) };
    const end = offset + DRAFT_BOX_PAGE_SIZE;
    return { rows: entry.sorted.rows.slice(offset, end), failedReads: offset === 0 ? failedReads : 0,
      nextCursor: end < entry.sorted.rows.length ? `${entry.id}:${end}:${scope}` : null };
  } catch (error) {
    if (draftSortCache.get(accountId) === entry) clearDraftBoxSortCache(accountId);
    throw error;
  }
}

export function requireDraftBoxFilter(filter: unknown): DraftBoxFilter {
  if (filter === 'all' || (typeof filter === 'string' && Object.hasOwn(draftBoxStatusLabels, filter))) {
    return filter as DraftBoxFilter;
  }
  throw new Error('请选择有效的草稿状态');
}

/** 微信接口在详情中返回审核状态。筛选当前游标的结果，后续页继续应用同一个筛选。 */
export async function listDraftBox(accountId: string, filter: DraftBoxFilter, cursor: string, sort?: DraftBoxSort): Promise<DraftBoxListResult> {
  if (sort) return listSortedDraftBox(accountId, filter, cursor, sort);
  const api = await getListingClient(accountId, 'productCopy');
  let failedReads = 0;
  const { products, nextCursor } = await readDraftProductPage(api, cursor, DRAFT_BOX_PAGE_SIZE, () => { failedReads++; });
  const rows = products.map(toDraftBoxRow).filter(row => filter === 'all' || row.state === filter);
  return { rows, failedReads, nextCursor };
}

export async function deleteDraftBoxItems(accountId: string, selected: unknown): Promise<DraftBoxDeleteItem[]> {
  if (!Array.isArray(selected) || selected.length === 0 || selected.length > DRAFT_BOX_PAGE_SIZE) {
    throw new Error(`每次可删除 1–${DRAFT_BOX_PAGE_SIZE} 条失效草稿`);
  }
  const ids = [...new Set(selected.map(requireAuditProductId))];
  return withProductStoreWriteLock(accountId, async () => {
    const api = await getListingClient(accountId, 'productCopy');
    try {
      const results: DraftBoxDeleteItem[] = [];
      for (const id of ids) results.push(await deleteStoreFailedDraft(api, accountId, id));
      return results;
    } finally {
      clearDraftBoxSortCache(accountId);
    }
  });
}
