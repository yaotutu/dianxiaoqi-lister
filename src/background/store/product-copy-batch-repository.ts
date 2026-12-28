import Dexie from 'dexie';
import type { ProductCopyBatch, ProductCopyBatchItem, ProductCopyBatchPage } from '../../shared/types.ts';
import { DEFAULT_COLLECTION_QUEUE_SORT } from '../../shared/table-sort.ts';
import { extensionDb, type StoredCollectionQueue, type StoredCollectionQueueItem } from '../db/extension-db.ts';

export const LEGACY_COLLECTION_QUEUE_KEY = 'productCopyBatch.v1';
const QUEUE_ID = 'current';
const PAGE_SIZE = 10;
const states = extensionDb.productCopyBatchState;
const items = extensionDb.productCopyBatchItems;
let migration: Promise<void> | undefined;

/** 先事务性导入旧队列，再删除旧键。重启后以已写入的元数据作为导入完成标记。 */
export function migrateProductCopyBatch(): Promise<void> {
  migration ??= (async () => {
    const old = (await chrome.storage.local.get([LEGACY_COLLECTION_QUEUE_KEY]))[LEGACY_COLLECTION_QUEUE_KEY] as ProductCopyBatch | undefined;
    if (!await states.get(QUEUE_ID)) {
      const { items: rows, ...state } = old ?? { items: [], running: false, intervalMinutes: 2, nextAt: 0 };
      await extensionDb.transaction('rw', [states, items], async () => {
        if (await states.get(QUEUE_ID)) return;
        await items.bulkPut(rows.map((row, position) => ({ ...row, position })));
        await states.put({ ...state, id: QUEUE_ID });
      });
    }
    if (old) {
      const storage = chrome.storage.local as typeof chrome.storage.local & { remove(key: string): Promise<void> };
      await storage.remove(LEGACY_COLLECTION_QUEUE_KEY);
    }
  })().catch(error => {
    migration = undefined;
    throw error;
  });
  return migration;
}

export async function getCollectionQueueState(): Promise<StoredCollectionQueue> {
  await migrateProductCopyBatch();
  return (await states.get(QUEUE_ID))!;
}

function withStatus(status: ProductCopyBatchItem['status']) {
  return items.where('[status+position]').between([status, Dexie.minKey], [status, Dexie.maxKey]);
}

export function firstCollectionQueueItem(status: ProductCopyBatchItem['status'], exceptKey?: string) {
  const candidates = withStatus(status);
  return exceptKey ? candidates.filter(item => item.key !== exceptKey).first() : candidates.first();
}

export function getCollectionQueueItem(key: string) {
  return items.get(key);
}

/** 状态和单条任务一起提交，页面翻页时读取的是同一笔提交结果。 */
export async function writeCollectionQueueState(state: StoredCollectionQueue, item?: StoredCollectionQueueItem) {
  await extensionDb.transaction('rw', [states, items], async () => {
    if (item) await items.put(item);
    await states.put(state);
  });
}

export async function appendCollectionQueueItems(state: StoredCollectionQueue, additions: ProductCopyBatchItem[]) {
  await extensionDb.transaction('rw', [states, items], async () => {
    const existing = await items.bulkGet(additions.map(item => item.key));
    const last = await items.orderBy('position').last();
    const position = last ? last.position + 1 : 0;
    const pending = additions.filter((_, index) => !existing[index]);
    await items.bulkAdd(pending.map((item, index) => ({ ...item, position: position + index })));
    await states.put(state);
  });
}

export async function readProductCopyBatchPage(requested: number, sort = DEFAULT_COLLECTION_QUEUE_SORT): Promise<ProductCopyBatchPage> {
  await migrateProductCopyBatch();
  return extensionDb.transaction('r', [states, items], async () => {
    const [stored, total, pending, collecting] = await Promise.all([
      states.get(QUEUE_ID), items.count(), withStatus('pending').limit(1).count(), withStatus('collecting').limit(1).count(),
    ]);
    const { id: _id, ...state } = stored!;
    const page = Math.min(Math.max(1, Number.isSafeInteger(requested) ? requested : 1), Math.max(1, Math.ceil(total / PAGE_SIZE)));
    // 只改变队列显示顺序，调度仍按原有入队位置取任务。
    const ordered = items.orderBy(sort.field === 'status' ? '[status+position]' : sort.field);
    if (sort.direction === 'desc') ordered.reverse();
    const rows = await ordered.offset((page - 1) * PAGE_SIZE).limit(PAGE_SIZE).toArray();
    return {
      ...state, pauseReason: state.pauseReason?.slice(0, 512), page, pageSize: PAGE_SIZE, total, hasWork: pending + collecting > 0,
      items: rows.map(({ key, position, url, status, error, warning }) => ({
        key, position, url: url.slice(0, 4096), status, error: error?.slice(0, 512), warning: warning?.slice(0, 512),
      })),
    };
  });
}
