import Dexie, { type Table, type Transaction } from 'dexie';
import type {
  ProductCopyCreatedProductRecord, ProductPublishingAttempt, ProductPublishingStatus, ProductPublishingSummary,
} from '../../shared/types.ts';

type Identity = Pick<ProductPublishingSummary, 'accountId' | 'copyId' | 'productId'>;
type ListKey = [scope: string, updatedAt: number, createdAt: number, id: string];
type PublicationState = ProductPublishingSummary['publicationState'];

export interface IndexedPublishingSummary extends ProductPublishingSummary {
  listKeys: ListKey[];
  draftKey?: string;
  timelineState?: PublicationState;
  legacy: boolean;
}

export type PublishingIndex = Table<IndexedPublishingSummary, string>;

// 全部列表与各筛选组合各有一个范围，同一个范围内按时间排序。
const scopeKey = (accountId?: string, copyId?: string, status?: ProductPublishingStatus) =>
  JSON.stringify([accountId || null, copyId || null, status ?? null]);

export function publishingRange(index: PublishingIndex, accountId?: string, copyId?: string, status?: ProductPublishingStatus) {
  const scope = scopeKey(accountId, copyId, status);
  return index.where('listKeys').between([scope, Dexie.minKey], [scope, Dexie.maxKey]);
}

/** 商品库只查当前商品成功或已存在的草稿店铺。使用索引键去重，避免读取流水正文。 */
export async function listDraftAccountIds(index: PublishingIndex, copyId: string): Promise<string[]> {
  const keys = await Promise.all(['created', 'existing'].map(status =>
    index.where('[copyId+status+accountId]').between([copyId, status, Dexie.minKey], [copyId, status, Dexie.maxKey]).uniqueKeys()));
  const accounts = new Set<string>();
  for (const key of keys.flat()) {
    if (Array.isArray(key) && typeof key[2] === 'string') accounts.add(key[2]);
  }
  return [...accounts];
}

function listKeys({ accountId, copyId, status, updatedAt, createdAt, id }: ProductPublishingSummary): ListKey[] {
  return [undefined, accountId].flatMap(shop =>
    [undefined, copyId].flatMap(product =>
      [undefined, status].map(filter => [scopeKey(shop, product, filter), updatedAt, createdAt, id] as ListKey)));
}

const draftKey = ({ accountId, copyId, productId }: Identity) =>
  JSON.stringify([accountId, copyId, productId]);
const coversLegacyDraft = ({ status }: Pick<ProductPublishingAttempt, 'status'>) =>
  status === 'created' || status === 'deleted';
const legacyId = ({ accountId, copyId, productId }: Identity) => `legacy:${accountId}:${copyId}:${productId}`;

export function legacyAttempt(draft: ProductCopyCreatedProductRecord): ProductPublishingAttempt {
  return {
    id: legacyId(draft), accountId: draft.accountId, copyId: draft.copyId,
    title: draft.title, sourceUrl: draft.sourceUrl, productId: draft.productId, status: 'created',
    createdAt: draft.createdAt, updatedAt: draft.updatedAt,
    events: [{ timestamp: draft.createdAt, message: '已创建草稿' }],
  };
}

function summarize(row: ProductPublishingAttempt, publicationState?: PublicationState, legacy = false): IndexedPublishingSummary {
  const { id, accountId, copyId, title, productId, status, createdAt, updatedAt } = row;
  const timelineState = row.events.findLast(event => event.publication)?.publication?.state;
  const message = row.error || row.events.at(-1)?.message;
  const summary: ProductPublishingSummary = {
    id, accountId, copyId, title: title.slice(0, 512), productId, createdAt, updatedAt, status,
    publicationState: publicationState ?? timelineState,
    latestMessage: message && (message.length > 512 ? `${message.slice(0, 512)}…` : message),
  };
  return { ...summary, listKeys: listKeys(summary), legacy, timelineState, draftKey: productId ? draftKey(row) : undefined };
}

export function interruptSummary(row: IndexedPublishingSummary): IndexedPublishingSummary {
  const interrupted = { ...row, status: 'interrupted' as const };
  return { ...interrupted, listKeys: listKeys(interrupted) };
}

/** 与流水的写入放在同一笔事务内。真实流水接替历史草稿生成的摘要。 */
export async function indexPublishingAttempt(
  index: PublishingIndex,
  row: ProductPublishingAttempt,
  draft?: ProductCopyCreatedProductRecord,
): Promise<void> {
  const publication = row.status === 'created' && draft?.productId === row.productId ? draft?.publication?.state : undefined;
  await index.put(summarize(row, publication));
  if (coversLegacyDraft(row)) {
    const id = legacyId(row);
    if (id !== row.id && (await index.get(id))?.legacy) await index.delete(id);
  }
}

/** 更新一条草稿对应的列表状态。移除草稿时，真实的历史流水仍留在列表。 */
export async function indexPublishingDraft(index: PublishingIndex, draft: ProductCopyCreatedProductRecord, available: boolean) {
  const entries = await index.where('draftKey').equals(draftKey(draft)).toArray();
  const legacy = entries.find(row => row.legacy);
  const attempts = entries.filter(row => !row.legacy);
  if (available && !attempts.some(coversLegacyDraft)) {
    await index.put(summarize(legacyAttempt(draft), draft.publication?.state, true));
  } else if (legacy) {
    await index.delete(legacy.id);
  }
  for (const row of attempts) {
    if (row.status !== 'created') continue;
    const state = (available ? draft.publication?.state : undefined) ?? row.timelineState;
    if (state !== row.publicationState) await index.update(row.id, { publicationState: state });
  }
}

/** 升级只遍历历史明细一次，暂存的都是摘要。旧工作进程的未完成记录标记为中断。 */
export async function upgradePublishingIndex(transaction: Transaction) {
  const draftSummaries = new Map<string, IndexedPublishingSummary>();
  await transaction.table<ProductCopyCreatedProductRecord>('productCopyCreatedProducts').each(draft => {
    draftSummaries.set(draftKey(draft), summarize(legacyAttempt(draft), draft.publication?.state, true));
  });
  const entries: IndexedPublishingSummary[] = [];
  const covered = new Set<string>();
  await transaction.table<ProductPublishingAttempt>('productPublishingAttempts').each(row => {
    const key = draftKey(row);
    const summary = summarize(row, row.status === 'created' ? draftSummaries.get(key)?.publicationState : undefined);
    entries.push(row.status === 'running' ? interruptSummary(summary) : summary);
    if (coversLegacyDraft(row)) covered.add(key);
  });
  for (const [key, summary] of draftSummaries) {
    if (!covered.has(key)) entries.push(summary);
  }
  await transaction.table<IndexedPublishingSummary>('productPublishingSummaries').bulkAdd(entries);
}
