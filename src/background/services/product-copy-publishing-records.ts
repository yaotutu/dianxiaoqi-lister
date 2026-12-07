import type {
  ProductCopyCreatedProductRecord,
  ProductCopyPublication,
  ProductPublishingAttempt,
  ProductPublishingRecord,
  ProductPublishingTemplate,
  WxCategoryConversionRecord,
} from '../../shared/types.ts';
import { extensionDb } from '../db/extension-db.ts';
import { listCreatedProductsForCopy, listProductCopyCreatedProducts } from '../store/product-copy-created-product-repository.ts';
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

export async function listPublishingRecords(accountId: string, copyId?: string): Promise<ProductPublishingRecord[]> {
  const table = extensionDb.productPublishingAttempts;
  const [attempts, drafts] = await Promise.all([
    copyId ? table.where('copyId').equals(copyId).toArray()
      : accountId ? table.where('accountId').equals(accountId).toArray() : table.toArray(),
    copyId ? listCreatedProductsForCopy(copyId)
      : accountId ? listProductCopyCreatedProducts(accountId) : extensionDb.productCopyCreatedProducts.toArray(),
  ]);
  const key = (row: Identity & { productId?: string }) => JSON.stringify([row.accountId, row.copyId, row.productId]);
  const draftsByKey = new Map(drafts.map(draft => [key(draft), draft]));
  const recorded = new Set(attempts.filter(row => row.status === 'created' || row.status === 'deleted').map(key));
  const records: ProductPublishingRecord[] = attempts.map(row => ({
    ...row,
    sourceUrl: row.sourceUrl || draftsByKey.get(key(row))?.sourceUrl,
    status: row.status === 'running' && !activeAttempts.has(row.id) ? 'interrupted' : row.status,
    draft: row.status === 'created' ? draftsByKey.get(key(row)) : undefined,
  }));
  for (const draft of drafts) {
    if (!recorded.has(key(draft))) records.push({ ...legacyAttempt(draft), draft });
  }
  return records.filter(row => !accountId || row.accountId === accountId).sort((left, right) => right.updatedAt - left.updatedAt || right.createdAt - left.createdAt);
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
