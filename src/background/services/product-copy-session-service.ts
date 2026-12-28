import { captureCollectionEvidence, storeCollectionEvidence } from './collection-report-service.ts';
import { v4 as uuidv4 } from 'uuid';
import type {
  ProductCopyRecord,
  ProductCopyCollectionReceipt,
  CreateProductCopySessionInput,
  ProductCopySession,
  ProductCopySessionStatus,
  TaobaoProductSnapshot,
  TaobaoSecurityChallengeSnapshot,
} from '../../shared/types.ts';
import {
  recordActivityCompleted,
  recordActivityFailed,
  recordActivityStarted,
  recordActivityWaitingUser,
} from '../activity-logs/activity-log-service.ts';
import {
  listProductCopySummaries,
  removeProductCopyRecord,
  saveProductCopyRecord,
} from '../store/product-copy-record-repository.ts';
import { activateTaobaoWorkTab, reserveTaobaoWorkPage, restoreTaobaoTaskWorkTab } from '../taobao-workspace/work-tab-service.ts';
import { enrichTaobaoProductSnapshotWithItemcat } from './taobao-itemcat-lookup.ts';
import { archiveProductCopyImages } from './product-copy-image-transfer-service.ts';
import { collectCatalogImageUrls } from '../../shared/product-catalog.ts';
import { renderedCatalogImages } from './product-catalog-sync.ts';
import { createDiagnosticLogger } from '../logging/diagnostic-logger.ts';
import { SKU_PRICE_ACCOUNT_WARNING } from '../../shared/product-collection-fields.ts';

const imageArchiveLogger = createDiagnosticLogger({ domain: 'productCopy', component: 'image-opfs' });

const SESSION_TTL_MS = 30 * 60 * 1000;
const sessions = new Map<string, ProductCopySession>();
const sessionIdByTabId = new Map<number, string>();
const pageLeases = new Map<string, ReturnType<typeof reserveTaobaoWorkPage>>();
let activeSessionId: string | undefined;

function releaseSessionPage(id: string): void {
  pageLeases.get(id)?.release();
  pageLeases.delete(id);
}

// Chrome 会回收空闲 worker。当前会话和最近的终态跨 worker 保留，关闭浏览器后自动清除。
const SESSION_KEY = 'productCopy.activeSession.v1';
let hydration: Promise<void> | undefined;

export function restoreProductCopySession(): Promise<void> {
  hydration ??= (async () => {
    const stored = await chrome.storage.session?.get([SESSION_KEY]);
    const session = stored?.[SESSION_KEY] as ProductCopySession | undefined;
    if (!session || session.expiresAt <= Date.now()) return;
    sessions.set(session.id, session);
    if (session.tabId !== undefined) {
      restoreTaobaoTaskWorkTab(session.tabId);
      if (!isTerminalSession(session)) sessionIdByTabId.set(session.tabId, session.id);
    }
    if (!isTerminalSession(session)) {
      activeSessionId = session.id;
      pageLeases.set(session.id, reserveTaobaoWorkPage());
    }
  })();
  return hydration;
}

async function persistSession(session: ProductCopySession): Promise<void> {
  if (session.tabId === undefined && activeSessionId !== session.id) return;
  await chrome.storage.session?.set({ [SESSION_KEY]: session });
}

function now(): number {
  return Date.now();
}

export function normalizeTaobaoProductUrl(rawUrl: string): string {
  let url: URL;
  try {
    url = new URL(rawUrl.trim());
  } catch {
    throw new Error('请输入有效的淘宝或天猫商品链接');
  }
  const host = url.hostname.toLowerCase();
  const isTaobao = host === 'item.taobao.com';
  const isTmall = host === 'detail.tmall.com' || host.endsWith('.tmall.com');
  if (!['http:', 'https:'].includes(url.protocol) || (!isTaobao && !isTmall) || !/^\d+$/u.test(url.searchParams.get('id')?.trim() ?? '')) {
    throw new Error('请输入淘宝或天猫商品详情页链接');
  }
  const normalized = new URL(`${url.protocol}//${url.hostname}${url.pathname}`);
  normalized.searchParams.set('id', url.searchParams.get('id')!.trim());
  const skuId = url.searchParams.get('skuId')?.trim();
  if (skuId) normalized.searchParams.set('skuId', skuId);
  return normalized.toString();
}

function emitProductCopyEvent(event: string, payload: unknown): void {
  chrome.runtime.sendMessage({ type: 'event', event, payload }).catch(() => {});
}

function pruneExpiredSessions(): void {
  const timestamp = now();
  for (const [sessionId, session] of sessions.entries()) {
    if (session.expiresAt > timestamp) continue;
    sessions.delete(sessionId);
    if (session.tabId !== undefined) sessionIdByTabId.delete(session.tabId);
    if (activeSessionId === sessionId) activeSessionId = undefined;
    releaseSessionPage(sessionId);
  }

}

function getFreshSession(sessionId: string): ProductCopySession | undefined {
  pruneExpiredSessions();
  return sessions.get(sessionId);
}

/** 批量队列观察现有采集会话的状态，采集和本地保存仍走同一入口。 */
export const getProductCopySession = getFreshSession;
let batchSessionObserver: ((session: ProductCopySession) => Promise<void>) | undefined;

export function observeProductCopyBatchSessions(observer: (session: ProductCopySession) => Promise<void>): void {
  batchSessionObserver = observer;
}

function notifyBatch(session: ProductCopySession): void {
  void batchSessionObserver?.(session).catch(error => console.error('更新批量采集状态失败', error));
}

function isTerminalSession(session: ProductCopySession): boolean {
  return session.status === 'completed' || session.status === 'failed';
}

function productCopyLogBase(session: ProductCopySession) {
  return {
    domain: 'productCopy' as const,
    scope: 'global' as const,
    trigger: 'background' as const,
    runId: session.id,
    metadata: {
      url: session.url,
      source: 'productCopy',
    },
  };
}

function toProductCopyRecord(snapshot: TaobaoProductSnapshot): ProductCopyRecord {
  const timestamp = now();
  return {
    ...snapshot,
    id: `${snapshot.identity.platform}:${snapshot.identity.itemId}`,
    sourceUrl: snapshot.identity.url,
    missingFields: [],
    updatedAt: timestamp,
    collectedAt: snapshot.collectedAt || timestamp,
  };
}

async function startProductCopySession(sessionId: string, lease: ReturnType<typeof reserveTaobaoWorkPage>): Promise<void> {
  try {
    await lease.ready;
    const session = getFreshSession(sessionId);
    if (!session) return;
    activeSessionId = sessionId;
    const tab = await lease.open(session.url);
    if (tab.id === undefined) throw new Error('无法打开淘宝商品工作页');
    await bindProductCopySessionToTab(session.id, tab.id);
  } catch (error) {
    try {
      await failProductCopySession(sessionId, error instanceof Error ? error.message : '打开淘宝商品工作页失败');
    } finally {
      releaseSessionPage(sessionId);
    }
  }
}

export async function openProductCopySession(
  input: CreateProductCopySessionInput,
): Promise<ProductCopySession> {
  // Login and verification are observed on the actual product page, without an extra navigation.
  await restoreProductCopySession();
  const url = normalizeTaobaoProductUrl(input.url);
  pruneExpiredSessions();
  const existing = Array.from(sessions.values()).find(session => !isTerminalSession(session) && session.url === url);
  if (existing) return existing;

  const timestamp = now();
  const session: ProductCopySession = {
    id: uuidv4(),
    url,
    status: 'queued',
    createdAt: timestamp,
    updatedAt: timestamp,
    expiresAt: timestamp + SESSION_TTL_MS,
  };
  sessions.set(session.id, session);
  void recordActivityStarted({
    ...productCopyLogBase(session),
    title: '淘宝商品采集任务已创建',
    detail: `商品链接：${url}`,
  });

  const lease = reserveTaobaoWorkPage();
  pageLeases.set(session.id, lease);
  void startProductCopySession(session.id, lease).catch(error => console.error('商品采集任务失败', error));
  return session;
}

export async function bindProductCopySessionToTab(
  sessionId: string,
  tabId: number,
): Promise<ProductCopySession> {
  await restoreProductCopySession();
  const session = getFreshSession(sessionId);
  if (!session) throw new Error('商品采集会话已过期，请重新采集');
  const next = { ...session, tabId, status: 'opened' as const, updatedAt: now() };
  sessions.set(sessionId, next);
  sessionIdByTabId.set(tabId, sessionId);
  await persistSession(next);
  return next;
}

export async function getProductCopySessionByTab(tabId: number): Promise<ProductCopySession | null> {
  await restoreProductCopySession();
  const sessionId = sessionIdByTabId.get(tabId);
  if (!sessionId) return null;
  const session = getFreshSession(sessionId);
  return session && !isTerminalSession(session) ? session : null;
}

export async function updateProductCopySessionStatus(
  sessionId: string,
  status: ProductCopySessionStatus,
  lastError?: string,
): Promise<ProductCopySession> {
  await restoreProductCopySession();
  const session = getFreshSession(sessionId);
  if (!session) throw new Error('商品采集会话已过期，请重新采集');
  if (isTerminalSession(session) || activeSessionId !== sessionId) throw new Error('商品采集任务已结束');
  const next = { ...session, status, lastError, updatedAt: now() };
  sessions.set(sessionId, next);
  await persistSession(next);
  return next;
}

export async function reportProductCopyChallenge(
  sessionId: string,
  snapshot: TaobaoSecurityChallengeSnapshot,
): Promise<ProductCopySession> {
  await restoreProductCopySession();
  const session = getFreshSession(sessionId);
  if (!session) throw new Error('商品采集会话已过期，请重新采集');
  const next: ProductCopySession = {
    ...session,
    status: 'waiting-user-verification',
    challenge: snapshot,
    lastError: snapshot.reason || '淘宝商品页需要用户处理验证',
    updatedAt: now(),
  };
  sessions.set(sessionId, next);
  await persistSession(next);
  void recordActivityWaitingUser({
    ...productCopyLogBase(next),
    title: '淘宝商品采集需要用户处理验证',
    detail: next.lastError,
    notification: {
      topic: 'taobao.security_challenge',
      urgency: 'important',
    },
  });
  emitProductCopyEvent('productCopy:challenge', {
    url: next.url,
    reason: next.lastError,
  });
  notifyBatch(next);
  await activateTaobaoWorkTab();
  return next;
}

export async function resolveProductCopyChallenge(sessionId: string): Promise<ProductCopySession> {
  await restoreProductCopySession();
  const session = getFreshSession(sessionId);
  if (!session) throw new Error('商品采集会话已过期，请重新采集');
  const next: ProductCopySession = {
    ...session,
    status: 'page-ready',
    challenge: undefined,
    lastError: undefined,
    updatedAt: now(),
  };
  sessions.set(sessionId, next);
  await persistSession(next);
  return next;
}

async function persistProductSnapshot(snapshot: TaobaoProductSnapshot, tabId: number): Promise<ProductCopyRecord> {
  const capture = captureCollectionEvidence(tabId, snapshot).catch(() => undefined);
  const enriched = await enrichTaobaoProductSnapshotWithItemcat(snapshot);
  const listing = await saveProductCopyRecord(toProductCopyRecord(enriched));
  const evidence = await capture;
  if (evidence && evidence.id === listing.id && evidence.collectedAt === listing.collectedAt) {
    await storeCollectionEvidence({ ...evidence, evidence: { ...evidence.evidence, missingFields: listing.missingFields,
      savedImageCounts: { main: listing.images.main.length, detail: listing.images.detail.length },
    } }).catch(() => {});
  }
  // 商品资料先保存，图片下载在后台继续，个别图片失败不会中断采集。
  void archiveProductCopyImages(`${listing.id}:${listing.collectedAt}`, listing.id, collectCatalogImageUrls(listing),
    renderedCatalogImages(listing), imageArchiveLogger).catch(() => {});
  return listing;
}

/** 即使保留了人工编辑版，也使用本次页面读取的缺价判断。 */
function collectionReceipt(listing: ProductCopyRecord, snapshot: TaobaoProductSnapshot): ProductCopyCollectionReceipt {
  return { id: listing.id, title: listing.title.slice(0, 512),
    missingFields: listing.missingFields.slice(0, 50).map(field => field.slice(0, 512)),
    skuPriceMissingCount: snapshot.diagnostics.skuPriceMissingCount };
}

export async function saveCurrentPageProductCopy(
  senderUrl: string,
  tabId: number,
  snapshot: TaobaoProductSnapshot,
): Promise<ProductCopyCollectionReceipt> {
  const url = normalizeTaobaoProductUrl(senderUrl);
  const page = new URL(url);
  const platform = page.hostname === 'item.taobao.com' ? 'taobao' : 'tmall';
  if (!page.pathname.endsWith('/item.htm') ||
      snapshot?.identity?.itemId !== page.searchParams.get('id') ||
      snapshot.identity.platform !== platform) {
    throw new Error('当前商品已变化，请重新采集');
  }
  const listing = await persistProductSnapshot(snapshot, tabId);
  const receipt = collectionReceipt(listing, snapshot);
  emitProductCopyEvent('productCopy:currentPageSaved', receipt);
  return receipt;
}

export async function completeProductCopySession(
  sessionId: string,
  snapshot: TaobaoProductSnapshot,
  senderTabId?: number,
): Promise<ProductCopyCollectionReceipt> {
  await restoreProductCopySession();
  const session = getFreshSession(sessionId);
  if (!session) throw new Error('商品采集会话已过期，请重新采集');
  if (isTerminalSession(session) || activeSessionId !== sessionId) throw new Error('商品采集任务已结束');
  if (senderTabId === undefined || senderTabId !== session.tabId) throw new Error('采集标签页不匹配');
  const listing = await persistProductSnapshot(snapshot, senderTabId);
  const receipt = collectionReceipt(listing, snapshot);
  const next = {
    ...session,
    status: 'completed' as const,
    copyId: listing.id,
    warning: receipt.skuPriceMissingCount ? SKU_PRICE_ACCOUNT_WARNING : undefined,
    challenge: undefined,
    updatedAt: now(),
  };
  sessions.set(sessionId, next);
  await persistSession(next);
  if (activeSessionId === sessionId) activeSessionId = undefined;
  void recordActivityCompleted({
    ...productCopyLogBase(next),
    title: '淘宝商品采集完成',
    detail: `${listing.title || listing.identity.itemId}，SKU ${listing.sku.matrix.length} 个，参数 ${listing.params.length} 项`,
  });
  emitProductCopyEvent('productCopy:completed', receipt);
  notifyBatch(next);
  releaseSessionPage(sessionId);
  return receipt;
}

export async function failProductCopySession(
  sessionId: string,
  error: string,
): Promise<ProductCopySession> {
  const session = await updateProductCopySessionStatus(sessionId, 'failed', error);
  if (activeSessionId === sessionId) activeSessionId = undefined;
  void recordActivityFailed({
    ...productCopyLogBase(session),
    title: '淘宝商品采集失败',
    error: { message: error },
  });
  notifyBatch(session);
  emitProductCopyEvent('productCopy:failed', {
    url: session.url,
    error,
  });
  releaseSessionPage(sessionId);
  return session;
}

export function installProductCopyTabCleanup(): void {
  chrome.tabs.onRemoved.addListener(async (tabId) => {
    await restoreProductCopySession();
    const sessionId = sessionIdByTabId.get(tabId);
    if (!sessionId) return;
    sessionIdByTabId.delete(tabId);
    const session = sessions.get(sessionId);
    if (!session || isTerminalSession(session)) return;
    if (activeSessionId === sessionId) activeSessionId = undefined;
    const next: ProductCopySession = {
      ...session,
      tabId: undefined,
      status: 'failed',
      lastError: '淘宝商品工作页已关闭，无法继续采集商品',
      updatedAt: now(),
    };
    sessions.set(sessionId, next);
    await persistSession({ ...next, tabId });
    void recordActivityFailed({
      ...productCopyLogBase(next),
      title: '淘宝商品采集失败',
      error: { message: next.lastError || '淘宝商品工作页已关闭' },
    });
    notifyBatch(next);
    emitProductCopyEvent('productCopy:failed', {
      url: session.url,
      error: next.lastError,
    });
    releaseSessionPage(sessionId);
  });
}

export const productCopyRecordStore = {
  listSummaries: listProductCopySummaries,
  remove: removeProductCopyRecord,
};
