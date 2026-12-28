import type { TableSort } from './table-sort';

/** 草稿列表显示的状态由微信草稿状态字段派生。 */
export const draftBoxStatusLabels = {
  pending: '待提审',
  reviewing: '审核中',
  uploading: '上传中',
  rejected: '审核未通过',
  approved: '审核通过',
  failed: '提审后失效',
  other: '其他状态',
} as const;

export type DraftBoxStatus = keyof typeof draftBoxStatusLabels;
export type DraftBoxFilter = 'all' | DraftBoxStatus;

export interface DraftBoxRow {
  productId: string;
  title: string;
  state: DraftBoxStatus;
  editStatus?: number;
  deletable: boolean;
}

export interface DraftBoxListResult {
  rows: DraftBoxRow[];
  failedReads: number;
  nextCursor: string | null;
}

export const DRAFT_BOX_PAGE_SIZE = 15;

export const DRAFT_BOX_SORT_FIELDS = ['title', 'productId', 'state'] as const;
export type DraftBoxSort = TableSort<(typeof DRAFT_BOX_SORT_FIELDS)[number]>;

export interface DraftBoxDeleteItem {
  productId: string;
  outcome: 'deleted' | 'skipped' | 'failed' | 'unconfirmed';
  message?: string;
}
