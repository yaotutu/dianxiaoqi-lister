import type { RuntimeHandlerMap } from '../router/runtime-router';
import { clearDraftBoxSortCache, deleteDraftBoxItems, listDraftBox, requireDraftBoxFilter } from '../services/draft-box-service';
import { requireAuditAccount } from '../services/product-audit-service';
import { DRAFT_BOX_SORT_FIELDS } from '../../shared/draft-box';
import { readTableSort } from '../../shared/table-sort';

/** 草稿箱的读写都按 lister 当前绑定的店铺执行。 */
export function createDraftBoxRuntimeHandlers(): RuntimeHandlerMap {
  return {
    async 'draftBox:list'([accountId, filter, cursor = '', sort]) {
      if (typeof cursor !== 'string') throw new Error('草稿分页参数无效');
      return listDraftBox(await requireAuditAccount(accountId), requireDraftBoxFilter(filter), cursor, readTableSort(sort, DRAFT_BOX_SORT_FIELDS));
    },
    async 'draftBox:refresh'([accountId]) {
      clearDraftBoxSortCache(await requireAuditAccount(accountId));
    },
    async 'draftBox:delete'([accountId, selected]) {
      return deleteDraftBoxItems(await requireAuditAccount(accountId), selected);
    },
  };
}
