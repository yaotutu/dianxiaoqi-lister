import { createDiagnosticLogger } from '../logging/diagnostic-logger.ts';
import Dexie from 'dexie';
import type { ProductAuditRun, ProductAuditRunItem } from '../../shared/product-audit.ts';
import type { DraftProduct, ProductCopyPublicationAction } from '../../shared/types.ts';
import { extensionDb } from '../db/extension-db.ts';
import { saveProductCopyPublication } from '../store/product-copy-created-product-repository.ts';
import { getListingClient } from '../wxshop/client-registry.ts';
import { ProductAuditSubmissionError, runPublicationAction } from '../wxshop/listing/publication.ts';
import { runProductAuditCycle } from '../modules/product-audit-cycle.ts';
import { decideProductAuditFailure } from '../modules/product-audit-failure-policy.ts';
import { DEFAULT_PRODUCT_AUDIT_FAILURE_RULES } from '../store/core.ts';
import { deleteStoreFailedDraft } from './failed-draft-cleanup.ts';
import { recordPublishingChange } from './product-copy-publishing-records.ts';
import { trackPublishedProduct } from './published-product-sync.ts';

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
  let submitted = false;
  const track = (publication: Awaited<ReturnType<typeof api.getPublication>>) =>
    trackPublishedProduct(accountId, productId, publication).catch(() => {});
  const perform = async () => {
    if (action === 'submit' && blocked) throw new Error(blocked);
    return runPublicationAction(api, productId, action, async () => {
      onSubmit?.();
      submitted = true;
      // 先登记回查，浏览器中断或微信响应超时也能恢复。
      if (current) await track({ state: 'unknown', status: null, editStatus: null });
    });
  };
  const publication = await perform().catch(async error => {
    const uncertain = submitted && !(error instanceof ProductAuditSubmissionError);
    if (current && action === 'submit') {
      await recordPublishingChange(current, uncertain ? '提审结果待确认，后台将回查微信状态'
        : `提审未完成：${auditErrorMessage(error)}`).catch(() => {});
    }
    if (uncertain) throw new Error('提审结果待确认，请先查询微信审核状态', { cause: error });
    throw error;
  });
  if (current || publication.publishedProduct) await track(publication);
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

/** 回写提审记录的最新状态，并单独保存本次查审的结果。 */
export async function checkAuditRunItem(accountId: string, runId: string, productId: string): Promise<void> {
  const run = await extensionDb.productAuditRuns.get(runId);
  if (!run || run.accountId !== accountId || active.get(accountId)?.runId === runId) throw new Error('请在本次提审结束后查询');
  if (run.state === 'running') await saveRun(asInterrupted(run));
  const current = await extensionDb.productAuditRuns.get(runId);
  if (!current?.items.some(item => item.productId === productId)) throw new Error('未找到该商品的提审记录');
  const appendCheck = async (item: ProductAuditRunItem) => {
    const table = extensionDb.productAuditRuns;
    await extensionDb.transaction('rw', table, async () => {
      const latest = await table.get(runId);
      if (!latest) return;
      const { publication } = item;
      const items = publication ? latest.items.map(previous =>
        previous.productId === productId && !previous.operation ? { ...previous, publication } : previous,
      ) : latest.items;
      await table.update(runId, { items: [...items, { ...item, productId, operation: 'check', timestamp: Date.now() }] });
    });
    notify(accountId);
  };
  let publication;
  try {
    publication = await auditPublication(accountId, productId, 'check');
  } catch (error) {
    await appendCheck({ outcome: 'failed', message: auditErrorMessage(error) });
    throw error;
  }
  await appendCheck({ outcome: 'recorded', publication });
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

/** 每个操作完成后立即落盘，再通知执行记录刷新。 */
async function logRunItem(run: ProductAuditRun, item: ProductAuditRunItem): Promise<void> {
  run.items.push({ timestamp: Date.now(), ...item });
  await saveRun(run);
  const logger = createDiagnosticLogger({ domain: 'productAudit', component: 'audit-run', accountId: run.accountId });
  const write = item.outcome === 'failed' || item.outcome === 'unconfirmed' ? logger.warn : logger.info;
  await write('提审批次处理结果', { runId: run.id, productId: item.productId, editStatus: item.editStatus,
    operation: item.operation ?? 'submit', outcome: item.outcome });
}

function asInterrupted(run: ProductAuditRun): ProductAuditRun {
  const { pendingProductId, pendingProductTitle, pendingEditStatus, pendingOperation, pendingStartedAt, ...rest } = run;
  return {
    ...rest, state: 'interrupted',
    message: pendingProductId ? '后台执行中断，请核对待确认商品的状态' : '后台执行中断',
    items: pendingProductId
      ? [...run.items, { productId: pendingProductId, productTitle: pendingProductTitle, editStatus: pendingEditStatus,
        operation: pendingOperation, timestamp: pendingStartedAt, outcome: 'unconfirmed', message: '后台执行中断，结果待确认' }]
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
    await logRunItem(run, { operation: 'task', outcome: 'recorded', message: '开始商品提审任务' });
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

/** 遇到状态 8 的草稿立即复核、删除，并记录这一次操作。 */
async function deleteAuditDraft(
  run: ProductAuditRun,
  api: Awaited<ReturnType<typeof getListingClient>>,
  { productId, title, editStatus }: DraftProduct,
  signal: AbortSignal,
) {
  run.pendingProductId = productId;
  run.pendingProductTitle = title;
  run.pendingEditStatus = editStatus;
  run.pendingOperation = 'delete';
  run.pendingStartedAt = Date.now();
  await saveRun(run);
  const { outcome, message } = await deleteStoreFailedDraft(api, run.accountId, productId, signal);
  delete run.pendingProductId;
  delete run.pendingProductTitle;
  delete run.pendingEditStatus;
  delete run.pendingOperation;
  delete run.pendingStartedAt;
  await logRunItem(run, { productId, productTitle: title, editStatus, operation: 'delete', outcome,
    message: outcome === 'deleted' ? message ?? '微信已确认删除' : message });
  return outcome;
}

async function runShopAudit(run: ProductAuditRun, signal: AbortSignal, deleteFailedDrafts: boolean): Promise<void> {
  const accountId = run.accountId;
  try {
    const api = await getListingClient(accountId, 'productAudit');
    if (signal.aborted) {
      run.state = 'stopped';
      run.message = '用户手动停止';
      await logRunItem(run, { operation: 'task', outcome: 'recorded', message: run.message });
      return;
    }
    const { quota } = await api.getAuditQuota();
    if (!Number.isSafeInteger(quota) || quota < 0) throw new Error('微信返回的提审额度无效');
    await logRunItem(run, { operation: 'quota', outcome: 'recorded', message: `微信返回剩余提审配额 ${quota}` });
    if (quota === 0 && !deleteFailedDrafts) {
      run.state = 'stopped';
      run.message = '今日提审配额已用完';
      await logRunItem(run, { operation: 'task', outcome: 'recorded', message: run.message });
      return;
    }

    run.total = quota;
    let remaining = quota;
    let lastSubmitAt = 0;
    await logRunItem(run, { operation: 'scan', outcome: 'recorded',
      message: deleteFailedDrafts ? '按草稿顺序执行，遇到状态 8 就清理' : '开始扫描待提审草稿' });
    // Manager 单店任务按三秒间隔提交，继续沿用 lister 已有的状态检查和发布回写。
    run.result = await runProductAuditCycle({
      api, signal,
      deleteFailedDraft: deleteFailedDrafts ? product => deleteAuditDraft(run, api, product, signal) : undefined,
      shouldStop: () => remaining <= 0,
      config: { submitUnauditedDrafts: true, submitLimit: quota },
      onReadError: (productId, error) => logRunItem(run, {
        productId, operation: 'scan', outcome: 'failed', message: auditErrorMessage(error),
      }),
      onSkip: (product, reason) => logRunItem(run, {
        productId: product.productId, productTitle: product.title, editStatus: product.editStatus, outcome: 'skipped',
        message: reason === 'quota' ? '本次提审配额已用完，保留草稿'
          : product.editStatus === 8 && !deleteFailedDrafts ? '已拒绝的草稿无法直接重提，未勾选清理'
          : `草稿状态不符合提审条件（商品状态 ${product.status}）`,
      }),
      submitDraft: async product => {
        const { productId, title: productTitle, editStatus } = product;
        if (signal.aborted || remaining <= 0) return 'stopTask';
        const waitMs = Math.max(0, 3_000 - (Date.now() - lastSubmitAt));
        if (waitMs) await new Promise(resolve => setTimeout(resolve, waitMs));
        if (signal.aborted) {
          await logRunItem(run, { productId, productTitle, editStatus, outcome: 'skipped', message: '任务已停止' });
          return 'stopTask';
        }

        run.pendingProductId = productId;
        run.pendingProductTitle = productTitle;
        run.pendingEditStatus = editStatus;
        run.pendingStartedAt = Date.now();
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
          item = { productId, outcome: attempted ? 'submitted' : 'skipped', publication,
            message: attempted ? '已向微信提交审核' : '复核时发现草稿已不需要提交' };
        } catch (error) {
          if (signal.aborted && !attempted) {
            delete run.pendingProductId;
            delete run.pendingProductTitle;
            delete run.pendingEditStatus;
            delete run.pendingStartedAt;
            await logRunItem(run, { productId, productTitle, editStatus, outcome: 'skipped', message: '任务已停止' });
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
        delete run.pendingProductTitle;
        delete run.pendingEditStatus;
        delete run.pendingStartedAt;
        if (remaining === 0 && action !== 'stopTask') {
          run.message = '本次提审已达到可用额度';
          if (action !== 'success' && !deleteFailedDrafts) action = 'stopTask';
        }
        await logRunItem(run, { ...item, productTitle, editStatus });
        return action;
      },
    });
    run.state = run.result.stopped ? 'stopped' : 'completed';
    if (signal.aborted) run.message = '用户手动停止';
    run.message ??= run.result.reason ?? (run.result.submitted === 0 && !run.items.some(item => item.productId) ? '没有找到可提审的草稿' : undefined);
    await logRunItem(run, { operation: 'task', outcome: 'recorded', message: run.message ?? '提审任务已完成' });
  } catch (error) {
    run.state = 'failed';
    run.message = auditErrorMessage(error);
    await logRunItem(run, { operation: 'task', outcome: 'failed', message: run.message });
  }
}

export function stopAuditRun(accountId: string, runId: string): void {
  const task = active.get(accountId);
  if (task?.runId === runId) task.controller.abort();
}
