import { draftBoxStatusLabels, type DraftBoxDeleteItem, type DraftBoxFilter, type DraftBoxRow, type DraftBoxSort } from '../../shared/draft-box.ts';
import { compareTableText } from '../../shared/table-sort.ts';
import type { DraftProduct } from '../../shared/types.ts';
import type { WxShopListingClient } from '../wxshop/listing/types.ts';
import { isFailedDraftDeletionCandidate } from '../wxshop/listing/publication.ts';

/** 排序只影响摘要视图。同名或同状态时用商品 ID 确定顺序。 */
export function sortDraftBoxRows(rows: DraftBoxRow[], filter: DraftBoxFilter, sort: DraftBoxSort): DraftBoxRow[] {
  const direction = sort.direction === 'desc' ? -1 : 1;
  const value = (row: DraftBoxRow) => sort.field === 'state' ? draftBoxStatusLabels[row.state] : row[sort.field];
  return rows.filter(row => filter === 'all' || row.state === filter).sort((a, b) =>
    direction * (compareTableText(value(a), value(b)) || compareTableText(a.productId, b.productId)));
}

/** 仅允许用户清理仍处于状态 8 的草稿，其他状态仍可浏览。 */
export function toDraftBoxRow(draft: DraftProduct): DraftBoxRow {
  const { productId, title, status, editStatus } = draft;
  let state: DraftBoxRow['state'] = 'other';
  if (editStatus === 8) state = 'failed';
  else if (editStatus === 2) state = 'reviewing';
  else if (editStatus === 7) state = 'uploading';
  else if (editStatus === 3) state = 'rejected';
  else if (editStatus === 4) state = 'approved';
  else if (status === 0 && (editStatus === 0 || editStatus === 1)) state = 'pending';
  return { productId, title: title?.slice(0, 512) || productId, state, editStatus, deletable: isFailedDraftDeletionCandidate(undefined, { status, edit_status: editStatus }) };
}

function errorText(error: unknown): string {
  return (error instanceof Error ? error.message : '请求失败')
    .replace(/((?:access_token|app_?secret)\s*[:=]\s*)[^\s&,;]+/gi, '$1[已隐藏]').slice(0, 1000);
}

/** 每条删除前重新读取微信数据，只有仍可清理的草稿才发出删除请求。 */
export async function deleteFailedDraft(
  api: Pick<WxShopListingClient, 'isDeletableFailedDraft' | 'deleteProduct'>, productId: string, signal?: AbortSignal,
): Promise<DraftBoxDeleteItem & { shopAppId?: string }> {
  if (signal?.aborted) return { productId, outcome: 'skipped', message: '任务已停止' };
  try {
    if (!(await api.isDeletableFailedDraft(productId))) {
      return { productId, outcome: 'skipped', message: '草稿状态已变化或存在正式商品' };
    }
  } catch (error) {
    return { productId, outcome: 'failed', message: errorText(error) };
  }
  if (signal?.aborted) return { productId, outcome: 'skipped', message: '任务已停止' };
  try {
    const result = await api.deleteProduct(productId);
    if (result?.errcode === 0) return { productId, outcome: 'deleted', ...(result.shopAppId ? { shopAppId: result.shopAppId } : {}) };
    if (Number.isInteger(result?.errcode)) {
      return { productId, outcome: 'failed', message: `微信错误 ${result.errcode}：${errorText(new Error(result.errmsg || '删除失败'))}` };
    }
    return { productId, outcome: 'unconfirmed', message: '微信未返回明确的删除结果，请刷新列表确认' };
  } catch (error) {
    return { productId, outcome: 'unconfirmed', message: `请刷新列表确认：${errorText(error)}` };
  }
}
