/**
 * 后台 IPC 总入口。
 *
 * 把所有「复制商品」业务域的 channel 统一接入 chrome.runtime.onMessage。
 * 业务实现全部由 runtime router 调度；这里只负责把消息分发到 router。
 */
import { createDiagnosticLogger } from './logging/diagnostic-logger';
import type { ActivityLogDomain } from '../shared/activity-log';
import { createBackgroundRouter } from './router/create-background-router';
import { getProductCopySessionByTab } from './services/product-copy-session-service';

type RuntimeRequest = {
  channel: string;
  args: unknown[];
};

const runtimeRouter = createBackgroundRouter({
  getCurrentTabProductCopySession,
});

async function getCurrentTabProductCopySession(
  sender?: chrome.runtime.MessageSender,
): Promise<unknown> {
  if (sender?.tab?.id !== undefined) {
    return getProductCopySessionByTab(sender.tab.id);
  }
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  const tabId = tabs[0]?.id;
  if (tabId === undefined) return null;
  return getProductCopySessionByTab(tabId);
}

/** 仅从已知业务入口提取关联 ID，避免把 IPC 参数和商品快照写进日志。 */
function operationContext(channel: string, args: unknown[]) {
  if (channel === 'productCopy:uploadToStore') {
    const [copyId, accountId, requestId] = args;
    return { copyId, accountId, requestId };
  }
  if (['productCopy:createWxDraftBoxProduct', 'productCopy:prepareWxDraftBoxProduct',
    'productCopy:createPreparedWxDraftBoxProduct'].includes(channel)) {
    const input = args[0] as { copyId?: unknown; accountId?: unknown } | undefined;
    return { copyId: input?.copyId, accountId: input?.accountId };
  }
  return {};
}

async function handleMessage(
  channel: string,
  args: unknown[],
  sender?: chrome.runtime.MessageSender,
): Promise<unknown> {
  const routedHandler = runtimeRouter.resolve(channel);
  if (!routedHandler) throw new Error(`Unknown runtime channel: ${channel}`);
  if (channel.startsWith('diagnostics:') || channel === 'productLibrary:previewImage') return routedHandler(args, sender);

  const group = channel.split(':', 1)[0];
  const domain: ActivityLogDomain = group === 'accounts' || group === 'config' ? 'store'
    : group === 'productAudit' || group === 'draftBox' ? 'productAudit'
    : group === 'productCopy' || group === 'shopCollection' || group === 'productCatalog' ? 'productCopy' : 'system';
  const logger = createDiagnosticLogger({ domain, component: 'runtime' });
  const runId = crypto.randomUUID();
  const started = Date.now();
  const trace = { channel, runId, ...operationContext(channel, args) };
  // 读取失败也记录。高频轮询成功时无需逐次落库。
  const tracked = !/:(?:get|list|checkAccess|read|quota|version|syncStatus|access|runs|stageSnapshot|discardSnapshot)/u.test(channel);
  if (tracked) await logger.info('操作开始', trace);
  try {
    const result = await routedHandler(args, sender);
    if (tracked) await logger.info('操作完成', { ...trace, durationMs: Date.now() - started });
    return result;
  } catch (error) {
    await logger.error('操作失败', {
      ...trace, durationMs: Date.now() - started,
      errorName: error instanceof Error ? error.name : undefined,
      // 有外部错误时日志器会补充接口、错误码和请求 ID。
      reason: error instanceof Error && !('isAxiosError' in error) ? error.message : undefined,
    }, error);
    throw error;
  }
}

export function installRuntimeHandlers(): void {
  chrome.runtime.onMessage.addListener((request: RuntimeRequest, sender, sendResponse) => {
    if (!request?.channel) return false;
    handleMessage(request.channel, request.args || [], sender)
      .then(result => sendResponse({ ok: true, result }))
      .catch(error => sendResponse({ ok: false, error: error instanceof Error ? error.message : String(error) }));
    return true;
  });
}
