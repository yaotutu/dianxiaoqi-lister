import type { ActivityLogDomain } from '../../shared/activity-log';
import type { DiagnosticEntry, DiagnosticLevel } from '../../shared/diagnostic-log';
import { writeConsoleLog } from './console-log-sink.ts';
import { appendDiagnosticEntry } from './diagnostic-log-store.ts';

export interface DiagnosticLoggerContext {
  domain: ActivityLogDomain;
  component: string;
  accountId?: string;
}

const identifiers = new Set([
  'id', 'accountId', 'productId', 'shopAppId', 'copyId', 'itemId', 'taskId', 'runId', 'requestId',
  'catId', 'templateId', 'auditId', 'channel', 'errorCode', 'field', 'outcome', 'operation', 'method',
]);
const metrics = new Set(['status', 'attempts', 'durationMs', 'sizeBytes', 'count', 'quota', 'editStatus', 'errcode']);

/** 默认丢弃任意对象、请求正文、URL、错误原文和凭据。仅保存声明过的诊断字段。 */
function metadataFor(context: DiagnosticLoggerContext, args: unknown[]): DiagnosticEntry['metadata'] {
  const result: DiagnosticEntry['metadata'] = {};
  for (const value of [{ accountId: context.accountId }, ...args]) {
    if (!value || typeof value !== 'object') continue;
    for (const [key, item] of Object.entries(value)) {
      if (identifiers.has(key) && typeof item === 'string' && /^[\w.:-]{1,128}$/u.test(item) &&
          !/^(?:wsk_|wsa_|sk-)/u.test(item)) result[key] = item;
      if ((metrics.has(key) || identifiers.has(key)) && typeof item === 'number' && Number.isFinite(item)) result[key] = item;
    }
  }
  return result;
}

/** 已标注的敏感文本与完整 URL 在输出到任何日志目标之前移除。 */
function safeMessage(message: string): string {
  return message.slice(0, 1024)
    .replace(/https?:\/\/[^\s，；]+/giu, '[链接已隐藏]')
    .replace(/\b(?:wsk_|wsa_|sk-)[\w-]+/gu, '[已隐藏]')
    .replace(/(?:authorization|bearer|api[_ -]?key|app[_ -]?secret|(?:access[_ -]?)?token|cookie|password)\b[^\n]*/giu, '[凭据已隐藏]');
}

export function createDiagnosticLogger(context: DiagnosticLoggerContext) {
  async function write(level: DiagnosticLevel, message: string, args: unknown[]) {
    const entry: DiagnosticEntry = {
      timestamp: Date.now(), level, domain: context.domain, component: context.component,
      message: safeMessage(message), metadata: metadataFor(context, args),
    };
    writeConsoleLog({ method: level, args: [`[diagnostic:${entry.domain}:${entry.component}]`, entry.message, entry.metadata] });
    await appendDiagnosticEntry(entry).catch(() => { /* 日志故障不阻塞业务操作。 */ });
  }
  return {
    info: (message: string, ...args: unknown[]) => write('info', message, args),
    warn: (message: string, ...args: unknown[]) => write('warn', message, args),
    error: (message: string, ...args: unknown[]) => write('error', message, args),
  };
}
