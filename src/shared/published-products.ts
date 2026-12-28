export type PublishedProductSyncPhase = 'checking' | 'pending' | 'synced' | 'missingSource' | 'unpublished' | 'error';

export interface PublishedProductObservation {
  title: string;
  state: 'online' | 'offline';
  observedAt: number;
}

/** context 标识云账号和环境，shopScope 另含实际微信店铺 AppID。 */
export interface PublishedProductTask {
  context: string;
  shopScope: string;
  shopAppId: string;
  productId: string;
  version: string;
  nextAt?: number;
  startedAt: number;
  attempts: number;
  runId?: string;
  phase: PublishedProductSyncPhase;
  operation: 'check' | 'upload';
  observed?: PublishedProductObservation;
  issue?: string;
}

export interface PublishedProductBackfillRun {
  shopScope: string;
  context: string;
  shopAppId: string;
  id: string;
  stage: 'online' | 'offline' | 'done';
  cursor: string;
  nextAt?: number;
  issue?: string;
}

export interface PublishedProductBackfillStatus {
  scanning: boolean;
  issue?: string;
  checked: number;
  synced: number;
  missingSource: number;
  pending: number;
  failed: number;
  unpublished: number;
}

export interface PublishedProductSyncStatus {
  phase: PublishedProductSyncPhase;
  state?: PublishedProductObservation['state'];
  issue?: string;
}
