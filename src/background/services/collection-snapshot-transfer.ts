import {
  COLLECTION_SEGMENT_LENGTH, MAX_COLLECTION_SNAPSHOT_LENGTH, type CollectionSnapshotInput, type CollectionSnapshotSegment,
} from '../../shared/collection-snapshot-transfer.ts';
import type { TaobaoProductSnapshot } from '../../shared/types.ts';

interface Transfer {
  owner: string;
  length: number;
  received: number;
  segments: string[];
  expiresAt: number;
}

const TTL_MS = 120_000;
const MAX_RESERVED_LENGTH = 128 * 1024 * 1024;
const transfers = new Map<string, Transfer>();

function pruneExpired(now: number) {
  for (const [id, transfer] of transfers) {
    if (transfer.expiresAt <= now) transfers.delete(id);
  }
}

/** 只有同一商品文档能按顺序追加。完整接收前不会开始写商品库。 */
export function stageCollectionSnapshot(owner: string, segment: CollectionSnapshotSegment) {
  const { id, length, offset, text } = segment ?? {};
  if (typeof id !== 'string' || !/^[\da-f-]{36}$/iu.test(id) ||
      !Number.isSafeInteger(length) || length < 1 || length > MAX_COLLECTION_SNAPSHOT_LENGTH ||
      !Number.isSafeInteger(offset) || offset < 0 ||
      typeof text !== 'string' || !text.length || text.length > COLLECTION_SEGMENT_LENGTH ||
      offset + text.length > length) {
    throw new Error('采集数据分段无效，请重新采集');
  }

  const now = Date.now();
  pruneExpired(now);
  let transfer = transfers.get(id);
  if (!transfer && offset === 0) {
    const reserved = [...transfers.values()].reduce((sum, item) => sum + item.length, 0);
    if (transfers.size >= 4 || reserved + length > MAX_RESERVED_LENGTH) {
      throw new Error('有其他商品正在传输，请稍后重新采集');
    }
    transfer = { owner, length, received: 0, segments: [], expiresAt: now + TTL_MS };
    transfers.set(id, transfer);
  }
  if (!transfer || transfer.owner !== owner || transfer.length !== length || transfer.received !== offset) {
    throw new Error('采集数据传输中断，请重新采集');
  }
  transfer.segments.push(text);
  transfer.received += text.length;
  transfer.expiresAt = now + TTL_MS;
}

export function discardCollectionSnapshot(owner: string, id: string) {
  if (transfers.get(id)?.owner === owner) transfers.delete(id);
}

function parseSnapshot(text: string): TaobaoProductSnapshot {
  try {
    const snapshot = JSON.parse(text) as TaobaoProductSnapshot;
    if (!snapshot?.identity || !snapshot.diagnostics || !Array.isArray(snapshot.sku?.matrix)) throw new Error();
    return snapshot;
  } catch {
    throw new Error('采集数据无法读取，请重新采集');
  }
}

/** 小快照一次提交，大快照读完即释放缓冲。同一份传输只能提交一次。 */
export function takeCollectionSnapshot(owner: string, input: CollectionSnapshotInput): TaobaoProductSnapshot {
  if (input && typeof input === 'object' && 'text' in input &&
      typeof input.text === 'string' && input.text.length <= COLLECTION_SEGMENT_LENGTH) {
    return parseSnapshot(input.text);
  }
  pruneExpired(Date.now());
  const id = input && typeof input === 'object' && 'transferId' in input ? input.transferId : undefined;
  const transfer = id && transfers.get(id);
  if (!id || !transfer || transfer.owner !== owner || transfer.received !== transfer.length) {
    throw new Error('采集数据传输未完成，请重新采集');
  }
  transfers.delete(id);
  return parseSnapshot(transfer.segments.join(''));
}
