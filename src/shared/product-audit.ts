import type { ProductAuditTaskResult, ProductCopyPublication } from './types';

export interface ProductAuditRunItem {
  productId?: string;
  productTitle?: string;
  editStatus?: number;
  timestamp?: number;
  operation?: 'delete' | 'scan' | 'quota' | 'check' | 'task';
  outcome: 'recorded' | 'running' | 'deleted' | 'submitted' | 'skipped' | 'failed' | 'unconfirmed';
  publication?: ProductCopyPublication;
  message?: string;
}

export interface ProductAuditRun {
  id: string;
  accountId: string;
  state: 'running' | 'completed' | 'stopped' | 'failed' | 'interrupted';
  startedAt: number;
  pendingProductId?: string;
  pendingProductTitle?: string;
  pendingEditStatus?: number;
  pendingOperation?: 'delete';
  pendingStartedAt?: number;
  total: number;
  result?: ProductAuditTaskResult;
  message?: string;
  items: ProductAuditRunItem[];
}
