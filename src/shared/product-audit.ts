import type { ProductAuditTaskResult, ProductCopyPublication } from './types';

export interface ProductAuditRunItem {
  productId: string;
  productTitle?: string;
  timestamp?: number;
  operation?: 'delete';
  outcome: 'deleted' | 'submitted' | 'skipped' | 'failed' | 'unconfirmed';
  publication?: ProductCopyPublication;
  message?: string;
}

export interface ProductAuditRun {
  id: string;
  accountId: string;
  state: 'running' | 'completed' | 'stopped' | 'failed' | 'interrupted';
  startedAt: number;
  pendingProductId?: string;
  pendingOperation?: 'delete';
  total: number;
  result?: ProductAuditTaskResult;
  message?: string;
  items: ProductAuditRunItem[];
}
