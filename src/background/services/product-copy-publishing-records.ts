import type {
  ProductCopyCreatedProductRecord,
  ProductCopyPublication,
  ProductPublishingAttempt,
  ProductPublishingPageQuery,
  ProductPublishingPageResult,
  ProductPublishingProductOption,
  ProductPublishingRecord,
  ProductPublishingSummary,
  ProductPublishingTemplate,
  WxCategoryConversionRecord,
} from '../../shared/types.ts';
import { extensionDb } from '../db/extension-db.ts';
import {
  indexPublishingAttempt, interruptSummary, legacyAttempt, listDraftAccountIds, publishingRange,
} from '../db/publishing-index.ts';
import { getProductCopyCreatedProduct } from '../store/product-copy-created-product-repository.ts';
import { getProductCopyRecord } from '../store/product-copy-record-repository.ts';
import { DEFAULT_PUBLISHING_SORT } from '../../shared/table-sort.ts';

const activeAttempts = new Set<string>();
type Identity = { accountId: string; copyId: string };
type DraftResult = { productId: string; status?: 'created' | 'existing' };

function notify(): void {
  void globalThis.chrome?.runtime?.sendMessage?.({ type: 'event', event: 'productCopy:publishingRecordsChanged' }).catch(() => {});
}

/** 所有草稿入口共用此流程。先记录开始，再依次持久化步骤和结果。 */
export async function runDraftPublishingAttempt<T extends DraftResult>(
  input: Identity & { title?: string; sourceUrl?: string },
  perform: (
    progress: (message: string) => void,
    captureTemplate: (template: ProductPublishingTemplate) => void,
    captureCategoryConversion: (record: WxCategoryConversionRecord) => void,
  ) => Promise<T>,
  onProgress?: (message: string) => void,
): Promise<T> {
  const { accountId, copyId } = input;
  if (!accountId?.trim() || !copyId?.trim()) return perform(() => {}, () => {}, () => {});
  // 云端直传显式传入本次快照的链接，其余入口读取本地采集记录。
  const source = input.sourceUrl === undefined ? await getProductCopyRecord(copyId) : undefined;
  const title = input.title || source?.title || copyId;
  const sourceUrl = input.sourceUrl ?? source?.sourceUrl;
  const id = crypto.randomUUID();
  const createdAt = Date.now();
  const attempt: ProductPublishingAttempt = {
    id, accountId, copyId, title, sourceUrl, status: 'running',
    createdAt, updatedAt: createdAt, events: [{ timestamp: createdAt, message: '开始上传草稿箱' }],
  };
  const table = extensionDb.productPublishingAttempts;
  const index = extensionDb.productPublishingSummaries;
  const drafts = extensionDb.productCopyCreatedProducts;
  activeAttempts.add(id);
  try {
    await extensionDb.transaction('rw', table, index, async () => {
      await table.add(attempt);
      await indexPublishingAttempt(index, attempt);
    });
    notify();
    let pending = Promise.resolve();
    function append(message: string, patch: Partial<ProductPublishingAttempt> = {}) {
      const timestamp = Date.now();
      attempt.events.push({ timestamp, message });
      const change = { ...patch, updatedAt: timestamp, events: [...attempt.events] };
      pending = pending.then(async () => {
        await extensionDb.transaction('rw', table, index, drafts, async () => {
          const stored = await table.get(id);
          if (!stored) return;
          const next = { ...stored, ...change };
          const draft = next.status === 'created' ? await getProductCopyCreatedProduct(accountId, copyId) : null;
          await table.put(next);
          await indexPublishingAttempt(index, next, draft ?? undefined);
        });
        notify();
      }).catch(error => console.error('保存上架进度失败', error instanceof Error ? error.name : 'UnknownError'));
    }
    try {
      const result = await perform(message => {
        append(message);
        onProgress?.(message);
      }, template => {
        if (attempt.template?.id === template.id &&
            attempt.template?.priceMultiplier === template.priceMultiplier &&
            attempt.template?.expressTemplateId === template.expressTemplateId) return;
        const snapshot = { ...template };
        attempt.template = snapshot;
        const templateTitle = snapshot.name ? `${snapshot.name}（` : '';
        const templateClose = snapshot.name ? '）' : '';
        append(`使用上架模板：${templateTitle}价格系数 ${snapshot.priceMultiplier}，运费模板 ${snapshot.expressTemplateId ?? '未指定'}${templateClose}`,
          { template: snapshot });
      }, conversion => {
        attempt.categoryConversion = conversion;
        append(`已归档类目转换数据（记录 #${conversion.logId ?? '本地'}：${conversion.selectedPath}）`,
          { categoryConversion: conversion });
      });
      const status = result.status ?? 'created';
      append(status === 'created' ? `已创建草稿 ${result.productId}` : `已有草稿记录 ${result.productId}`,
        { status, productId: result.productId });
      return result;
    } catch (error) {
      const message = error instanceof Error ? error.message : '创建草稿失败';
      append(`上传失败：${message}`, { status: 'failed', error: message });
      throw error;
    } finally {
      await pending;
    }
  } finally {
    activeAttempts.delete(id);
  }
}

const PAGE_SIZE = 12;
const currentStatus = (row: ProductPublishingAttempt) =>
  row.status === 'running' && !activeAttempts.has(row.id) ? 'interrupted' : row.status;

export async function listPublishingRecords(query: ProductPublishingPageQuery): Promise<ProductPublishingPageResult> {
  const index = extensionDb.productPublishingSummaries;
  const { accountId, copyId, status } = query;
  const { field, direction } = query.sort ?? DEFAULT_PUBLISHING_SORT;
  return extensionDb.transaction('rw', index, async () => {
    // 浏览器关闭时来不及写完的任务只会留在 running 索引里。
    const runningIds = await index.where('status').equals('running').primaryKeys();
    const inactive = runningIds.filter(id => !activeAttempts.has(id));
    if (inactive.length) {
      const rows = await index.bulkGet(inactive);
      await index.bulkPut(rows.flatMap(row => row ? [interruptSummary(row)] : []));
    }

    const total = await publishingRange(index, accountId, copyId, status).count();
    const requested = Number.isSafeInteger(query.page) ? query.page : 1;
    const page = Math.min(Math.max(1, requested), Math.max(1, Math.ceil(total / PAGE_SIZE)));
    const offset = (page - 1) * PAGE_SIZE;
    // 默认走筛选范围索引，其它排序沿对应索引过滤，不读取流水正文。
    const ordered = field === 'updatedAt' ? publishingRange(index, accountId, copyId, status) : index.orderBy(field).filter(row =>
      (!accountId || row.accountId === accountId) && (!copyId || row.copyId === copyId) && (!status || row.status === status));
    if (direction === 'desc') ordered.reverse();
    const rows = await ordered.offset(offset).limit(PAGE_SIZE).toArray();
    const items: ProductPublishingSummary[] = rows.map(row => {
      const { id, accountId, copyId, title, productId, status, publicationState, latestMessage, createdAt, updatedAt } = row;
      return { id, accountId, copyId, title, productId, status, publicationState, latestMessage, createdAt, updatedAt };
    });
    const hasRunning = (!status || status === 'running') &&
      (await publishingRange(index, accountId, copyId, 'running').limit(1).count()) > 0;
    return { items, total, page, pageSize: PAGE_SIZE, hasRunning };
  });
}

const PRODUCT_OPTION_LIMIT = 20;

/** 云端商品库只查当前表格页的店铺标记。 */
export async function getPublishingDraftStores(copyIds: string[]): Promise<Record<string, string[]>> {
  const index = extensionDb.productPublishingSummaries;
  return extensionDb.transaction('r', index, async () => Object.fromEntries(await Promise.all(
    [...new Set(copyIds)].map(async id => [id, await listDraftAccountIds(index, id)] as const),
  )));
}

/** 从本地商品摘要和指定店铺的历史中搜索，只返回少量去重的候选项。 */
export async function searchPublishingProducts(search: string, accountId?: string): Promise<ProductPublishingProductOption[]> {
  const local = extensionDb.productLibrarySummaries;
  const publishing = extensionDb.productPublishingSummaries;
  const keyword = search.trim().toLowerCase();
  const matches = (id: string, title: string) => id.toLowerCase().includes(keyword) || title.toLowerCase().includes(keyword);
  return extensionDb.transaction('r', local, publishing, async () => {
    const products = await local.orderBy('updatedAt').reverse().filter(row => matches(row.id, row.title))
      .limit(PRODUCT_OPTION_LIMIT).toArray();
    const seen = new Set<string>();
    const history = await publishingRange(publishing, accountId).reverse().filter(row => {
      if (seen.has(row.copyId) || !matches(row.copyId, row.title)) return false;
      seen.add(row.copyId);
      return true;
    }).limit(PRODUCT_OPTION_LIMIT).toArray();
    const options = [...products.map(row => ({ copyId: row.id, title: row.title, updatedAt: row.updatedAt })),
      ...history.map(row => ({ copyId: row.copyId, title: row.title, updatedAt: row.updatedAt }))];
    options.sort((left, right) => right.updatedAt - left.updatedAt);
    const byId = new Map<string, ProductPublishingProductOption>();
    for (const { copyId, title } of options) {
      if (!byId.has(copyId)) byId.set(copyId, { copyId, title });
      if (byId.size === PRODUCT_OPTION_LIMIT) break;
    }
    return [...byId.values()];
  });
}

/** 只读取打开的详情，兼容没有上架尝试记录的旧版草稿。 */
export async function getPublishingRecord(id: string): Promise<ProductPublishingRecord | null> {
  const attempts = extensionDb.productPublishingAttempts;
  const drafts = extensionDb.productCopyCreatedProducts;
  const index = extensionDb.productPublishingSummaries;
  return extensionDb.transaction('r', attempts, drafts, index, async () => {
    const row = await attempts.get(id);
    if (row) {
      const draft = await getProductCopyCreatedProduct(row.accountId, row.copyId);
      const matching = draft?.productId === row.productId ? draft : null;
      return { ...row, status: currentStatus(row), sourceUrl: row.sourceUrl || matching?.sourceUrl,
        draft: row.status === 'created' ? matching ?? undefined : undefined };
    }
    const summary = await index.get(id);
    if (!summary?.legacy) return null;
    const draft = await getProductCopyCreatedProduct(summary.accountId, summary.copyId);
    return draft && draft.productId === summary.productId ? { ...legacyAttempt(draft), draft } : null;
  });
}

/** 保留提审、查询及删除的历史，旧草稿首次操作时补一条历史底稿。 */
export async function recordPublishingChange(
  draft: ProductCopyCreatedProductRecord,
  message: string,
  options: { deleted?: boolean; publication?: ProductCopyPublication } = {},
): Promise<void> {
  const table = extensionDb.productPublishingAttempts;
  const index = extensionDb.productPublishingSummaries;
  const drafts = extensionDb.productCopyCreatedProducts;
  await extensionDb.transaction('rw', table, index, drafts, async () => {
    const matches = await table.where('productId').equals(draft.productId)
      .filter(row => row.accountId === draft.accountId && row.copyId === draft.copyId && row.status === 'created').toArray();
    const latest = matches.sort((a, b) => b.createdAt - a.createdAt)[0] ?? legacyAttempt(draft);
    const changed = options.deleted && matches.length ? matches : [latest];
    const timestamp = Date.now();
    const currentDraft = await drafts.get(draft.id);
    const rows: ProductPublishingAttempt[] = changed.map(record => ({
      ...record, sourceUrl: record.sourceUrl || draft.sourceUrl, status: options.deleted ? 'deleted' : record.status, updatedAt: timestamp,
      events: [...record.events, { timestamp, message, publication: options.publication }],
    }));
    await table.bulkPut(rows);
    for (const row of rows) await indexPublishingAttempt(index, row, currentDraft);
  });
  notify();
}
