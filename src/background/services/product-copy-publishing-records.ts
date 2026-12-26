import type {
  ProductCopyCreatedProductRecord,
  ProductCopyPublication,
  ProductPublishingAttempt,
  ProductPublishingPageQuery,
  ProductPublishingPageResult,
  ProductPublishingProduct,
  ProductPublishingRecord,
  ProductPublishingSummary,
  ProductPublishingTemplate,
  WxCategoryConversionRecord,
} from '../../shared/types.ts';
import { extensionDb } from '../db/extension-db.ts';
import type { Table } from 'dexie';
import { getProductCopyCreatedProduct } from '../store/product-copy-created-product-repository.ts';
import { getProductCopyRecord } from '../store/product-copy-record-repository.ts';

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
  activeAttempts.add(id);
  try {
    await table.add(attempt);
    notify();
    let pending = Promise.resolve();
    function append(message: string, patch: Partial<ProductPublishingAttempt> = {}) {
      const timestamp = Date.now();
      attempt.events.push({ timestamp, message });
      const change = { ...patch, updatedAt: timestamp, events: [...attempt.events] };
      pending = pending.then(async () => {
        await table.update(id, change);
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

function legacyAttempt(draft: ProductCopyCreatedProductRecord): ProductPublishingAttempt {
  return {
    id: `legacy:${draft.id}:${draft.productId}`, accountId: draft.accountId, copyId: draft.copyId,
    title: draft.title, sourceUrl: draft.sourceUrl, productId: draft.productId, status: 'created',
    createdAt: draft.createdAt, updatedAt: draft.updatedAt,
    events: [{ timestamp: draft.createdAt, message: '已创建草稿' }],
  };
}

const PAGE_SIZE = 12;
const draftKey = ({ accountId, copyId, productId }: Identity & { productId?: string }) =>
  JSON.stringify([accountId, copyId, productId]);
const currentStatus = (row: ProductPublishingAttempt) =>
  row.status === 'running' && !activeAttempts.has(row.id) ? 'interrupted' : row.status;
const coversLegacyDraft = (row: ProductPublishingAttempt) => row.status === 'created' || row.status === 'deleted';

function summarize(row: ProductPublishingAttempt, draft?: ProductCopyCreatedProductRecord): ProductPublishingSummary {
  const { id, accountId, copyId, title, productId, createdAt, updatedAt } = row;
  const publication = draft?.publication ?? row.events.findLast(event => event.publication)?.publication;
  const message = row.error || row.events.at(-1)?.message;
  return {
    id, accountId, copyId, title: title.slice(0, 512), productId, createdAt, updatedAt,
    status: currentStatus(row), publicationState: publication?.state,
    latestMessage: message && (message.length > 512 ? `${message.slice(0, 512)}…` : message),
  };
}

/** 逐条读取 IndexedDB，只在内存中保留用于分页和筛选的摘要。 */
async function readPublishingSummaries(accountId?: string, copyId?: string): Promise<ProductPublishingSummary[]> {
  const attempts = extensionDb.productPublishingAttempts;
  const drafts = extensionDb.productCopyCreatedProducts;
  const collection = <T extends Identity>(table: Table<T, string>) =>
    copyId ? table.where('copyId').equals(copyId).filter(row => !accountId || row.accountId === accountId)
      : accountId ? table.where('accountId').equals(accountId) : table.toCollection();

  return extensionDb.transaction('r', attempts, drafts, async () => {
    const legacy = new Map<string, ProductPublishingSummary>();
    await collection(drafts).each(draft => {
      legacy.set(draftKey(draft), summarize(legacyAttempt(draft), draft));
    });
    const records: ProductPublishingSummary[] = [];
    const recorded = new Set<string>();
    await collection(attempts).each(row => {
      const key = draftKey(row);
      if (coversLegacyDraft(row)) recorded.add(key);
      const summary = summarize(row);
      if (row.status === 'created') summary.publicationState = legacy.get(key)?.publicationState ?? summary.publicationState;
      records.push(summary);
    });
    for (const [key, row] of legacy) {
      if (!recorded.has(key)) records.push(row);
    }
    return records.sort((left, right) =>
      right.updatedAt - left.updatedAt || right.createdAt - left.createdAt || left.id.localeCompare(right.id));
  });
}

export async function listPublishingRecords(query: ProductPublishingPageQuery): Promise<ProductPublishingPageResult> {
  const records = await readPublishingSummaries(query.accountId, query.copyId);
  const matching = query.status ? records.filter(row => row.status === query.status) : records;
  const requested = Number.isSafeInteger(query.page) ? query.page : 1;
  const page = Math.min(Math.max(1, requested), Math.max(1, Math.ceil(matching.length / PAGE_SIZE)));
  const offset = (page - 1) * PAGE_SIZE;
  return { items: matching.slice(offset, offset + PAGE_SIZE), total: matching.length, page, pageSize: PAGE_SIZE,
    hasRunning: matching.some(row => row.status === 'running') };
}

/** 商品下拉框与商品库的店铺标记共用去重结果。 */
export async function listPublishingProducts(accountId?: string): Promise<ProductPublishingProduct[]> {
  const products = new Map<string, ProductPublishingProduct>();
  for (const { copyId, title, accountId: shopId, status } of await readPublishingSummaries(accountId)) {
    let product = products.get(copyId);
    if (!product) {
      product = { copyId, title, draftAccountIds: [] };
      products.set(copyId, product);
    }
    if ((status === 'created' || status === 'existing') && !product.draftAccountIds.includes(shopId)) {
      product.draftAccountIds.push(shopId);
    }
  }
  return [...products.values()];
}

/** 只读取打开的详情，兼容没有上架尝试记录的旧版草稿。 */
export async function getPublishingRecord(id: string): Promise<ProductPublishingRecord | null> {
  const attempts = extensionDb.productPublishingAttempts;
  const drafts = extensionDb.productCopyCreatedProducts;
  return extensionDb.transaction('r', attempts, drafts, async () => {
    const row = await attempts.get(id);
    if (row) {
      const draft = await getProductCopyCreatedProduct(row.accountId, row.copyId);
      const matching = draft?.productId === row.productId ? draft : null;
      return { ...row, status: currentStatus(row), sourceUrl: row.sourceUrl || matching?.sourceUrl,
        draft: row.status === 'created' ? matching ?? undefined : undefined };
    }
    const end = id.lastIndexOf(':');
    if (!id.startsWith('legacy:') || end <= 'legacy:'.length) return null;
    const draft = await drafts.get(id.slice('legacy:'.length, end));
    if (!draft || draft.productId !== id.slice(end + 1)) return null;
    const recorded = await attempts.where('productId').equals(draft.productId)
      .filter(attempt => draftKey(attempt) === draftKey(draft) && coversLegacyDraft(attempt)).first();
    return recorded ? null : { ...legacyAttempt(draft), draft };
  });
}

/** 保留提审、查询及删除的历史，旧草稿首次操作时补一条历史底稿。 */
export async function recordPublishingChange(
  draft: ProductCopyCreatedProductRecord,
  message: string,
  options: { deleted?: boolean; publication?: ProductCopyPublication } = {},
): Promise<void> {
  const table = extensionDb.productPublishingAttempts;
  await extensionDb.transaction('rw', table, async () => {
    const matches = await table.where('productId').equals(draft.productId)
      .filter(row => row.accountId === draft.accountId && row.copyId === draft.copyId && row.status === 'created').toArray();
    const latest = matches.sort((a, b) => b.createdAt - a.createdAt)[0] ?? legacyAttempt(draft);
    const changed = options.deleted && matches.length ? matches : [latest];
    const timestamp = Date.now();
    await table.bulkPut(changed.map(record => ({
      ...record, sourceUrl: record.sourceUrl || draft.sourceUrl, status: options.deleted ? 'deleted' : record.status, updatedAt: timestamp,
      events: [...record.events, { timestamp, message, publication: options.publication }],
    })));
  });
  notify();
}
