import { draftBoxStatusLabels, type DraftBoxDeleteItem, type DraftBoxFilter, type DraftBoxListResult } from '../../shared/draft-box.ts';
import { extensionDb } from '../db/extension-db.ts';
import { deleteFailedDraft, toDraftBoxRow } from '../modules/draft-box-operations.ts';
import { streamDraftProducts } from '../modules/fetch-draft-products.ts';
import { removeProductCopyCreatedProduct } from '../store/product-copy-created-product-repository.ts';
import { setProductSources } from '../store/product-source-repository.ts';
import { getListingClient } from '../wxshop/client-registry.ts';
import { requireAuditProductId, withProductStoreWriteLock } from './product-audit-service.ts';
import { recordPublishingChange } from './product-copy-publishing-records.ts';

export function requireDraftBoxFilter(filter: unknown): DraftBoxFilter {
  if (filter === 'all' || (typeof filter === 'string' && Object.hasOwn(draftBoxStatusLabels, filter))) {
    return filter as DraftBoxFilter;
  }
  throw new Error('请选择有效的草稿状态');
}

/** 从完整微信分页读取草稿后按状态筛选，避免只筛选微信返回的第一页。 */
export async function listDraftBox(accountId: string, filter: DraftBoxFilter): Promise<DraftBoxListResult> {
  const api = await getListingClient(accountId, 'productCopy');
  const rows: DraftBoxListResult['rows'] = [];
  let failedReads = 0;
  for await (const draft of streamDraftProducts(api, undefined, () => { failedReads++; })) {
    const row = toDraftBoxRow(draft);
    if (filter === 'all' || row.state === filter) rows.push(row);
  }
  return { rows, failedReads };
}

export async function deleteDraftBoxItems(accountId: string, selected: unknown): Promise<DraftBoxDeleteItem[]> {
  if (!Array.isArray(selected) || selected.length === 0) throw new Error('请选择要删除的草稿');
  const ids = [...new Set(selected.map(requireAuditProductId))];
  return withProductStoreWriteLock(accountId, async () => {
    const api = await getListingClient(accountId, 'productCopy');
    const results: DraftBoxDeleteItem[] = [];
    for (const id of ids) {
      const result = await deleteFailedDraft(api, id);
      if (result.outcome === 'deleted') {
        try {
          await cleanLocalDraft(accountId, id);
        } catch {
          result.message = '微信已删除草稿，本地上架记录同步失败';
        }
      }
      results.push(result);
    }
    return results;
  });
}

/** 微信确认删除后，保留历史流水并释放相应的复制映射。 */
async function cleanLocalDraft(accountId: string, productId: string): Promise<void> {
  const copies = await extensionDb.productCopyCreatedProducts.where('productId').equals(productId)
    .filter(row => row.accountId === accountId).toArray();
  for (const draft of copies) {
    await recordPublishingChange(draft, '已从草稿箱删除失效草稿', { deleted: true });
    await removeProductCopyCreatedProduct(accountId, draft.copyId, productId);
  }
  await setProductSources(accountId, productId, []);
}
