// 按 UTF-16 字符分段，连同 JSON 转义后的每条消息也远小于浏览器上限。
export const COLLECTION_SEGMENT_LENGTH = 256 * 1024;
export const MAX_COLLECTION_SNAPSHOT_LENGTH = 96 * 1024 * 1024;

export interface CollectionSnapshotSegment {
  id: string;
  length: number;
  offset: number;
  text: string;
}

export type CollectionSnapshotInput = { text: string } | { transferId: string };
