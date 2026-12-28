import type { RuntimeHandlerMap } from '../router/runtime-router';
import { deleteDraftBoxItems, listDraftBox, requireDraftBoxFilter } from '../services/draft-box-service';
import { requireAuditAccount } from '../services/product-audit-service';

/** 草稿箱的读写都按 lister 当前绑定的店铺执行。 */
export function createDraftBoxRuntimeHandlers(): RuntimeHandlerMap {
  return {
    async 'draftBox:list'([accountId, filter, cursor = '']) {
      if (typeof cursor !== 'string') throw new Error('草稿分页参数无效');
      return listDraftBox(await requireAuditAccount(accountId), requireDraftBoxFilter(filter), cursor);
    },
    async 'draftBox:delete'([accountId, selected]) {
      return deleteDraftBoxItems(await requireAuditAccount(accountId), selected);
    },
  };
}
