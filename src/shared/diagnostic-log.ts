import type { ActivityLogDomain } from './activity-log';

export type DiagnosticLevel = 'info' | 'warn' | 'error';

export interface DiagnosticEntry {
  id?: number;
  timestamp: number;
  level: DiagnosticLevel;
  domain: ActivityLogDomain;
  component: string;
  message: string;
  metadata: Record<string, string | number | boolean>;
}

export interface DiagnosticFilter {
  level?: DiagnosticLevel;
  domain?: ActivityLogDomain;
  since?: number;
  search?: string;
}
