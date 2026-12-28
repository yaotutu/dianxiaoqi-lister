import { DRAFT_BOX_PAGE_SIZE, draftBoxStatusLabels, type DraftBoxDeleteItem, type DraftBoxFilter, type DraftBoxListResult } from '../../shared/draft-box.ts';
import { toDraftBoxRow } from '../modules/draft-box-operations.ts';
import { readDraftProductPage } from '../modules/fetch-draft-products.ts';
import { getListingClient } from '../wxshop/client-registry.ts';
import { requireAuditProductId, withProductStoreWriteLock } from './product-audit-service.ts';

import { deleteStoreFailedDraft } from './failed-draft-cleanup.ts';

export function requireDraftBoxFilter(filter: unknown): DraftBoxFilter {
  if (filter === 'all' || (typeof filter === 'string' && Object.hasOwn(draftBoxStatusLabels, filter))) {
    return filter as DraftBoxFilter;
  }
  throw new Error('请选择有效的草稿状态');
}

/** 微信接口在详情中返回审核状态。筛选当前游标的结果，后续页继续应用同一个筛选。 */
export async function listDraftBox(accountId: string, filter: DraftBoxFilter, cursor: string): Promise<DraftBoxListResult> {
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
    const results: DraftBoxDeleteItem[] = [];
    for (const id of ids) {
      results.push(await deleteStoreFailedDraft(api, accountId, id));
    }
    return results;
  });
}
