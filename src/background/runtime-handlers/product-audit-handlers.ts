import type { RuntimeHandlerMap } from '../router/runtime-router';
import {
  checkAuditRunItem, getAuditQuota, listAuditRuns,
  requireAuditAccount, requireAuditProductId, startAuditRun, stopAuditRun,
} from '../services/product-audit-service';

/** 所有提审查询和命令在后台校验店铺与商品定位参数。 */
export function createProductAuditRuntimeHandlers(): RuntimeHandlerMap {
  return {
    async 'productAudit:check'([accountId, runId, productId]) {
      if (typeof runId !== 'string' || !runId) throw new Error('缺少提审任务 ID');
      await checkAuditRunItem(await requireAuditAccount(accountId), runId, requireAuditProductId(productId));
    },
    async 'productAudit:quota'([accountId]) {
      return getAuditQuota(await requireAuditAccount(accountId));
    },
    async 'productAudit:runs'([accountId]) {
      return listAuditRuns(await requireAuditAccount(accountId));
    },
    async 'productAudit:runManual'([accountId, deleteFailedDrafts]) {
      return startAuditRun(await requireAuditAccount(accountId), deleteFailedDrafts === true);
    },
    async 'productAudit:stop'([accountId, runId]) {
      if (typeof runId !== 'string' || !runId) throw new Error('缺少提审任务 ID');
      stopAuditRun(await requireAuditAccount(accountId), runId);
    },
  };
}
