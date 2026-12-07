import Dexie from 'dexie';
import type { ProductAuditRun, ProductAuditRunItem } from '../../shared/product-audit.ts';
import type { DraftProduct, ProductAuditTaskResult, ProductCopyPublicationAction } from '../../shared/types.ts';
import { extensionDb } from '../db/extension-db.ts';
import { saveProductCopyPublication } from '../store/product-copy-created-product-repository.ts';
import { getListingClient } from '../wxshop/client-registry.ts';
import { ProductAuditSubmissionError, runPublicationAction } from '../wxshop/listing/publication.ts';
import { runProductAuditCycle } from '../modules/product-audit-cycle.ts';
import { decideProductAuditFailure } from '../modules/product-audit-failure-policy.ts';
import { DEFAULT_PRODUCT_AUDIT_FAILURE_RULES } from '../store/core.ts';
import { streamDraftProducts } from '../modules/fetch-draft-products.ts';
import { deleteStoreFailedDraft } from './failed-draft-cleanup.ts';
import { recordPublishingChange } from './product-copy-publishing-records.ts';

/** 单条入口与批量任务共用店铺写锁，避免两个页面同时向同一店铺提交。 */
const active = new Map<string, { controller: AbortController; runId?: string }>();

function auditErrorMessage(error: unknown): string {
  return (error instanceof Error ? error.message : '未知错误')
    .replace(/((?:access_token|app_?secret)\s*[:=]\s*)[^\s&,;]+/gi, '$1[已隐藏]').slice(0, 1000);
}

export async function getAuditQuota(accountId: string) {
  return (await getListingClient(accountId, 'productAudit')).getAuditQuota();
}

export function requireAuditProductId(value: unknown): string {
  if (typeof value !== 'string' || !/^\d{1,30}$/u.test(value)) throw new Error('请输入有效的微信商品 ID');
  return value;
}

export async function requireAuditAccount(value: unknown): Promise<string> {
  if (typeof value !== 'string' || !value || !(await extensionDb.accounts.get(value))) throw new Error('请选择有效的店铺');
  return value;
}

function notify(accountId: string): void {
  void chrome.runtime.sendMessage({ type: 'event', event: 'productAudit:changed', payload: { accountId } }).catch(() => {});
}

/** 以微信商品 ID 查本地来源。历史上传流水也能识别来源，避免绕开旧草稿的逐 SKU 门禁。 */
async function localOrigin(accountId: string, productId: string) {
  const current = await extensionDb.productCopyCreatedProducts.where('productId').equals(productId)
    .filter(row => row.accountId === accountId).first();
  const historical = current ? false : Boolean(await extensionDb.productPublishingAttempts.where('productId').equals(productId)
    .filter(row => row.accountId === accountId).first());
  return {
    current,
    blocked: historical || (current && !current.skuVerified) ? '缺少通过的逐 SKU 对账记录' : undefined,
  };
}

/** 共用真实状态核验、SKU 门禁和本地回写。onSubmit 只在准备向微信写入时调用。 */
async function auditPublication(
  accountId: string, productId: string, action: ProductCopyPublicationAction, onSubmit?: () => void,
) {
  const { current, blocked } = await localOrigin(accountId, productId);
  const writeInProgress = active.has(accountId);
  const api = await getListingClient(accountId, 'productAudit');
  const perform = async () => {
    if (action === 'submit' && blocked) throw new Error(blocked);
    return runPublicationAction(api, productId, action, onSubmit);
  };
  const publication = await perform().catch(async error => {
    if (current && action === 'submit') {
      await recordPublishingChange(current, `提审未完成：${auditErrorMessage(error)}`).catch(() => {});
    }
    throw error;
  });
  // 可随时查微信状态。批量提交期间的只读查询避免覆盖本地提审回写。
  if (current && (action === 'submit' || (!writeInProgress && !active.has(accountId)))) {
    await saveProductCopyPublication(accountId, current.copyId, productId, publication);
    await recordPublishingChange(current, action === 'submit' ? '提审请求处理完成' : '已查询审核状态', { publication });
  }
  return publication;
}

function takeStore(accountId: string, runId?: string): AbortController {
  if (active.has(accountId)) throw new Error('该店铺已有商品操作正在执行');
  const controller = new AbortController();
  active.set(accountId, { controller, runId });
  return controller;
}

/** 批量清理与提审共用店铺商品写锁。 */
export async function withProductStoreWriteLock<T>(accountId: string, operation: () => Promise<T>): Promise<T> {
  takeStore(accountId);
  try {
    return await operation();
  } finally {
    active.delete(accountId);
    notify(accountId);
  }
}

export async function runSingleAuditPublication(accountId: string, productId: string, action: ProductCopyPublicationAction) {
  if (action === 'check') return auditPublication(accountId, productId, action);
  return withProductStoreWriteLock(accountId, () => auditPublication(accountId, productId, action));
}

/** 用户在执行记录行中查询时，把微信状态写回该条记录。 */
export async function checkAuditRunItem(accountId: string, runId: string, productId: string): Promise<void> {
  const run = await extensionDb.productAuditRuns.get(runId);
  if (!run || run.accountId !== accountId || active.get(accountId)?.runId === runId) throw new Error('请在本次提审结束后查询');
  if (run.state === 'running') await saveRun(asInterrupted(run));
  const current = await extensionDb.productAuditRuns.get(runId);
  if (!current?.items.some(item => item.productId === productId)) throw new Error('未找到该商品的提审记录');
  const publication = await auditPublication(accountId, productId, 'check');
  const table = extensionDb.productAuditRuns;
  await extensionDb.transaction('rw', table, async () => {
    const latest = await table.get(runId);
    if (!latest) return;
    await table.update(runId, { items: latest.items.map(item => item.productId === productId ? { ...item, publication } : item) });
  });
  notify(accountId);
}

async function saveRun(run: ProductAuditRun): Promise<void> {
  await extensionDb.productAuditRuns.put(run);
  notify(run.accountId);
}

/** 后台重启后保留已知结果，并提示核对上次进行中的商品。 */
export async function listAuditRuns(accountId: string): Promise<ProductAuditRun[]> {
  const rows = await extensionDb.productAuditRuns.where('[accountId+startedAt]')
    .between([accountId, Dexie.minKey], [accountId, Dexie.maxKey], true, true).reverse().limit(20).toArray();
  return rows.map(run => run.state === 'running' && active.get(accountId)?.runId !== run.id ? asInterrupted(run) : run);
}

function asInterrupted(run: ProductAuditRun): ProductAuditRun {
  const { pendingProductId, pendingOperation, ...rest } = run;
  return {
    ...rest, state: 'interrupted',
    message: pendingProductId ? '后台执行中断，请核对待确认商品的状态' : '后台执行中断',
    items: pendingProductId
      ? [...run.items, { productId: pendingProductId, operation: pendingOperation, outcome: 'unconfirmed' }]
      : run.items,
  };
}

/** 一次点击启动店铺级手动提审，候选商品由后台从微信草稿中读取。 */
export async function startAuditRun(accountId: string, deleteFailedDrafts = false) {
  const run: ProductAuditRun = {
    id: crypto.randomUUID(), accountId, state: 'running', startedAt: Date.now(), items: [], total: 0,
  };
  const controller = takeStore(accountId, run.id);
  try {
    const stale = await extensionDb.productAuditRuns.where('state').equals('running').filter(row => row.accountId === accountId).toArray();
    await extensionDb.productAuditRuns.bulkPut(stale.map(asInterrupted));
    await saveRun(run);
  } catch (error) {
    active.delete(accountId);
    throw error;
  }
  void runShopAudit(run, controller.signal, deleteFailedDrafts).catch(() => {
    // 保存失败时，执行记录仍能显示上次持久化的结果和中断状态。
  }).finally(() => {
    active.delete(accountId);
    notify(accountId);
  });
  return run.id;
}

/** 先读完候选页再删除，防止删除改变分页集合造成漏扫。 */
async function cleanFailedDrafts(
  run: ProductAuditRun,
  api: Awaited<ReturnType<typeof getListingClient>>,
  signal: AbortSignal,
) {
  const result: ProductAuditTaskResult = { scanned: 0, submitted: 0, kept: 0, deleted: 0, errors: 0, skipped: 0, stopped: false };
  const candidates: Array<Pick<DraftProduct, 'productId' | 'title'>> = [];
  const remainingDrafts: DraftProduct[] = [];
  for await (const product of streamDraftProducts(api, signal, (productId, error) => {
    result.errors++;
    run.items.push({ productId, operation: 'delete', outcome: 'failed', timestamp: Date.now(), message: auditErrorMessage(error) });
  })) {
    result.scanned++;
    if (product.status === 0 && product.editStatus === 8) candidates.push(product);
    else remainingDrafts.push(product);
  }
  for (const { productId, title } of candidates) {
    if (signal.aborted) break;
    run.pendingProductId = productId;
    run.pendingOperation = 'delete';
    await saveRun(run);
    const { outcome, message } = await deleteStoreFailedDraft(api, run.accountId, productId, signal);
    if (outcome === 'deleted') result.deleted++;
    else if (outcome === 'skipped') result.skipped++;
    else result.errors++;
    delete run.pendingProductId;
    delete run.pendingOperation;
    run.items.push({ productId, productTitle: title, operation: 'delete', timestamp: Date.now(), outcome, message });
    run.result = result;
    await saveRun(run);
  }
  return { result, remainingDrafts };
}

async function runShopAudit(run: ProductAuditRun, signal: AbortSignal, deleteFailedDrafts: boolean): Promise<void> {
  const accountId = run.accountId;
  try {
    const api = await getListingClient(accountId, 'productAudit');
    const cleanup = deleteFailedDrafts ? await cleanFailedDrafts(run, api, signal) : undefined;
    if (cleanup) run.result = cleanup.result;
    if (signal.aborted) {
      run.state = 'stopped';
      run.message = '用户手动停止';
      await saveRun(run);
      return;
    }
    const { quota } = await api.getAuditQuota();
    if (!Number.isSafeInteger(quota) || quota < 0) throw new Error('微信返回的提审额度无效');
    if (quota === 0) {
      run.state = 'stopped';
      run.message = '今日提审配额已用完';
      await saveRun(run);
      return;
    }

    run.total = quota;
    let remaining = quota;
    let lastSubmitAt = 0;
    // Manager 单店任务按三秒间隔提交，继续沿用 lister 已有的状态检查和发布回写。
    run.result = await runProductAuditCycle({
      api, signal, products: cleanup?.remainingDrafts,
      shouldStop: () => remaining <= 0,
      config: { submitUnauditedDrafts: true, submitLimit: quota },
      onReadError: (productId, error) => {
        run.items.push({ productId, timestamp: Date.now(), outcome: 'failed', message: auditErrorMessage(error) });
      },
      submitDraft: async product => {
        const { productId, title: productTitle } = product;
        if (signal.aborted || remaining <= 0) return 'stopTask';
        const waitMs = Math.max(0, 3_000 - (Date.now() - lastSubmitAt));
        if (waitMs) await new Promise(resolve => setTimeout(resolve, waitMs));
        if (signal.aborted) return 'stopTask';

        run.pendingProductId = productId;
        await saveRun(run);
        let attempted = false;
        let item: ProductAuditRunItem;
        let action: 'success' | 'keepDraft' | 'stopTask' | 'skipped';
        try {
          const publication = await auditPublication(accountId, productId, 'submit', () => {
            signal.throwIfAborted();
            attempted = true;
            lastSubmitAt = Date.now();
            remaining--;
          });
          action = attempted ? 'success' : 'skipped';
          item = { productId, outcome: attempted ? 'submitted' : 'skipped', publication };
        } catch (error) {
          if (signal.aborted && !attempted) {
            delete run.pendingProductId;
            return 'stopTask';
          }
          const decision = error instanceof ProductAuditSubmissionError
            ? decideProductAuditFailure({
              errcode: error.code, errmsg: error.message, rules: DEFAULT_PRODUCT_AUDIT_FAILURE_RULES, defaultAction: 'keepDraft',
            })
            : undefined;
          const uncertain = !decision && attempted;
          action = uncertain || decision?.action === 'stopTask' ? 'stopTask' : 'keepDraft';
          if (action === 'stopTask') run.message = decision?.reason ?? '提交结果待确认，请先查询审核状态';
          item = { productId, outcome: uncertain ? 'unconfirmed' : 'failed', message: auditErrorMessage(error) };
        }
        delete run.pendingProductId;
        run.items.push({ ...item, productTitle, timestamp: Date.now() });
        if (remaining === 0 && action !== 'stopTask') {
          run.message = '本次提审已达到可用额度';
          if (action !== 'success') action = 'stopTask';
        }
        await saveRun(run);
        return action;
      },
    });
    if (cleanup) {
      run.result.scanned = cleanup.result.scanned;
      run.result.deleted = cleanup.result.deleted;
      run.result.skipped += cleanup.result.skipped;
      run.result.errors += cleanup.result.errors;
    }
    run.state = run.result.stopped ? 'stopped' : 'completed';
    run.message ??= run.result.reason ?? (run.result.submitted === 0 && !run.items.length ? '没有找到可提审的草稿' : undefined);
    await saveRun(run);
  } catch (error) {
    run.state = 'failed';
    run.message = auditErrorMessage(error);
    await saveRun(run);
  }
}

export function stopAuditRun(accountId: string, runId: string): void {
  const task = active.get(accountId);
  if (task?.runId === runId) task.controller.abort();
}
