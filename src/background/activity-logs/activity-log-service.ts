import { v4 as uuidv4 } from 'uuid';
import type {
  ActivityLogEntry,
  ActivityLogEvent,
  ActivityLogInput,
  ActivityLogLevel,
  ActivityLogSummary,
} from '../../shared/activity-log';
import { createDiagnosticLogger } from '../logging/diagnostic-logger.ts';

type ActivityRecordInput = Omit<ActivityLogInput, 'event' | 'level'> & { level?: ActivityLogLevel };
export type ActivityRecorderInput = Pick<ActivityLogInput, 'title' | 'detail' | 'summary' | 'error' | 'notification' | 'metadata'> & {
  level?: ActivityLogLevel;
};

function levelForEvent(event: ActivityLogEvent): ActivityLogLevel {
  if (event === 'completed') return 'success';
  if (event === 'failed') return 'error';
  if (event === 'skipped' || event === 'waiting_user') return 'warning';
  return 'info';
}

function formatSummary(summary?: ActivityLogSummary): string | undefined {
  if (!summary) return undefined;
  const parts = [
    summary.succeeded !== undefined ? `成功 ${summary.succeeded}` : '',
    summary.failed !== undefined ? `失败 ${summary.failed}` : '',
    summary.fetched !== undefined ? `拉取 ${summary.fetched}` : '',
    summary.updated !== undefined ? `更新 ${summary.updated}` : '',
    summary.scanned !== undefined ? `扫描 ${summary.scanned}` : '',
    summary.listed !== undefined ? `提审 ${summary.listed}` : '',
    summary.deleted !== undefined ? `删除 ${summary.deleted}` : '',
    summary.uploadedImages !== undefined ? `上传图片 ${summary.uploadedImages}` : '',
    summary.skipped !== undefined ? `跳过 ${summary.skipped}` : '',
    summary.errors !== undefined ? `错误 ${summary.errors}` : '',
  ].filter(Boolean);
  return parts.length > 0 ? parts.join('，') : undefined;
}

export async function recordActivity(input: ActivityLogInput): Promise<ActivityLogEntry> {
  const summaryText = formatSummary(input.summary);
  const detail = [summaryText, input.detail].filter(Boolean).join('，') || undefined;
  const entry: ActivityLogEntry = {
    ...input,
    id: uuidv4(),
    timestamp: Date.now(),
    level: input.level || levelForEvent(input.event),
    detail,
  };

  // 活动事件复用统一日志。详细业务字段由诊断模块筛选，通知文本和错误原文留在原调用方。
  const logger = createDiagnosticLogger({ domain: entry.domain, component: 'activity', accountId: entry.accountId });
  const write = entry.level === 'error' ? logger.error : entry.level === 'warning' ? logger.warn : logger.info;
  await write(entry.title, { ...entry.metadata, runId: entry.runId, taskId: entry.taskId,
    outcome: entry.event, errcode: entry.error?.code });

  return entry;
}

export async function recordActivityStarted(input: ActivityRecordInput): Promise<ActivityLogEntry> {
  return recordActivity({ ...input, event: 'started', level: input.level || 'info' });
}

export async function recordActivityQueued(input: ActivityRecordInput): Promise<ActivityLogEntry> {
  return recordActivity({ ...input, event: 'queued', level: input.level || 'info' });
}

export async function recordActivityWaitingUser(input: ActivityRecordInput): Promise<ActivityLogEntry> {
  return recordActivity({ ...input, event: 'waiting_user', level: input.level || 'warning' });
}

export async function recordActivityCompleted(input: ActivityRecordInput): Promise<ActivityLogEntry> {
  return recordActivity({ ...input, event: 'completed', level: input.level || 'success' });
}

export async function recordActivitySkipped(input: ActivityRecordInput): Promise<ActivityLogEntry> {
  return recordActivity({ ...input, event: 'skipped', level: input.level || 'warning' });
}

export async function recordActivityFailed(input: ActivityRecordInput): Promise<ActivityLogEntry> {
  return recordActivity({ ...input, event: 'failed', level: input.level || 'error' });
}

export function createActivityRecorder(base: Omit<ActivityLogInput, 'event' | 'level' | 'title'> & { level?: ActivityLogLevel }) {
  function withBase(input: ActivityRecorderInput): ActivityRecordInput {
    return {
      ...base,
      ...input,
      metadata: {
        ...(base.metadata || {}),
        ...(input.metadata || {}),
      },
    };
  }

  return {
    started: (input: ActivityRecorderInput) => recordActivityStarted(withBase(input)),
    queued: (input: ActivityRecorderInput) => recordActivityQueued(withBase(input)),
    waitingUser: (input: ActivityRecorderInput) => recordActivityWaitingUser(withBase(input)),
    completed: (input: ActivityRecorderInput) => recordActivityCompleted(withBase(input)),
    skipped: (input: ActivityRecorderInput) => recordActivitySkipped(withBase(input)),
    failed: (input: ActivityRecorderInput) => recordActivityFailed(withBase(input)),
  };
}
