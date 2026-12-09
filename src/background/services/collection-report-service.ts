import { readProductImageAndSkuReplayModel } from '../../content/taobao/adapters/product-detail-collection-adapter.ts';
import type { CollectionReportInput } from '../../shared/collection-report.ts';
import type { TaobaoProductSnapshot } from '../../shared/types.ts';
import { extensionDb } from '../db/extension-db.ts';
import { createDiagnosticLogger } from '../logging/diagnostic-logger.ts';
import { getShopCloudConnection } from '../store/account-repository.ts';
import { requestWishop } from './wishop-transport.ts';

const PAGE_LIMIT = 50 * 1024 * 1024;
const TOTAL_LIMIT = 256 * 1024 * 1024;
const logger = createDiagnosticLogger({ domain: 'productCopy', component: 'collection-evidence' });

export interface CollectionEvidenceRecord {
  id: string;
  collectedAt: number;
  evidence: Record<string, unknown>;
  page?: Blob;
  bytes: number;
}

function cleanUrl(value?: string) {
  if (!value) return undefined;
  const url = URL.parse(value, 'https://item.taobao.com');
  if (!url || !['http:', 'https:'].includes(url.protocol)) return undefined;
  return `${url.origin}${url.pathname}`.slice(0, 512);
}

function sameProduct(url: string | undefined, snapshot: TaobaoProductSnapshot) {
  const target = URL.parse(url ?? '');
  if (!target || target.pathname !== '/item.htm' || target.searchParams.get('id') !== snapshot.identity.itemId) return false;
  return snapshot.identity.platform === 'taobao' ? target.hostname === 'item.taobao.com'
    : target.hostname.endsWith('.tmall.com');
}

/** 从触发采集的标签页保存页面。切页、超限或权限错误时仍保留采集报告。 */
export async function captureCollectionEvidence(tabId: number, snapshot: TaobaoProductSnapshot): Promise<CollectionEvidenceRecord> {
  const id = `${snapshot.identity.platform}:${snapshot.identity.itemId}`;
  let page: Blob | undefined;
  let pageStatus = '未捕获';
  try {
    const before = await chrome.tabs.get(tabId);
    if (!sameProduct(before.url, snapshot)) throw new Error('采集标签页已变化');
    const api = chrome as typeof chrome & { pageCapture?: { saveAsMHTML(input: { tabId: number }): Promise<Blob | undefined> } };
    const file = await api.pageCapture?.saveAsMHTML({ tabId });
    const after = await chrome.tabs.get(tabId);
    if (before.url !== after.url || !sameProduct(after.url, snapshot)) throw new Error('保存页面时商品已变化');
    if (file?.size && file.size <= PAGE_LIMIT) {
      page = file;
      pageStatus = '已保存';
    } else if (file?.size) pageStatus = '页面超过 50 MiB';
  } catch {
    await logger.warn('未能保留采集页面快照', { copyId: id });
  }
  const replayModel = readProductImageAndSkuReplayModel(snapshot.rawModel);
  const evidence = {
    productId: id, collectedAt: snapshot.collectedAt, version: chrome.runtime.getManifest().version,
    pageStatus, detailSource: snapshot.detail.source,
    imageCounts: { main: snapshot.images.main.length, detail: snapshot.images.detail.length, sku: snapshot.sku.matrix.length },
    images: snapshot.images.assets.slice(0, 180).map(asset => ({
      role: asset.role, source: asset.source, selector: asset.sourceSelector?.slice(0, 100),
      url: cleanUrl(asset.url), selectedUrl: cleanUrl(asset.normalizedUrl), currentSrc: cleanUrl(asset.currentSrc),
    })),
    selectedImages: { main: snapshot.images.main.slice(0, 80).map(cleanUrl), detail: snapshot.images.detail.slice(0, 100).map(cleanUrl) },
  };
  const budget = 120 * 1024;
  const encoder = new TextEncoder();
  const sizeOf = (value: unknown) => encoder.encode(JSON.stringify(value)).length;
  const diagnostics: Record<string, unknown> = { ...evidence, images: [] };
  let remaining = budget - sizeOf(diagnostics);
  // 优先保留能重跑的输入。超限时标明缺失的部分，避免把截断数据误当成原始模型。
  if (replayModel) {
    const { skuBase, skuCore, ...imageModel } = replayModel;
    const replay = { model: { ...imageModel, skuBase, skuCore }, collectedSkuMatrix: snapshot.sku.matrix, skuStatus: 'complete' };
    if (sizeOf(replay) + 32 <= remaining) {
      diagnostics.imageAndSkuReplay = replay;
    } else if (sizeOf(imageModel) + 128 <= remaining) {
      diagnostics.imageAndSkuReplay = { model: imageModel, skuStatus: 'overSizeLimit' };
    } else {
      diagnostics.imageAndSkuReplay = { status: 'overSizeLimit' };
    }
  }
  remaining = budget - sizeOf(diagnostics);
  const images: typeof evidence.images = [];
  for (const image of evidence.images) {
    remaining -= sizeOf(image) + 1;
    if (remaining < 0) break;
    images.push(image);
  }
  diagnostics.images = images;
  return { id, collectedAt: snapshot.collectedAt, evidence: diagnostics, page,
    bytes: (page?.size ?? 0) + sizeOf(diagnostics) };
}

export async function storeCollectionEvidence(record: CollectionEvidenceRecord) {
  const table = extensionDb.collectionEvidence;
  await extensionDb.transaction('rw', table, async () => {
    const previous = await table.get(record.id);
    if (previous && previous.collectedAt > record.collectedAt) return;
    await table.put(record);
    const entries = await table.orderBy('collectedAt').primaryKeys();
    const rows = await table.bulkGet(entries);
    let bytes = rows.reduce((sum, row) => sum + (row?.bytes ?? 0), 0);
    for (const row of rows) {
      if (bytes <= TOTAL_LIMIT) break;
      if (row) {
        await table.delete(row.id);
        bytes -= row.bytes;
      }
    }
  });
}

async function findEvidence(id: string, collectedAt: number) {
  const entry = await extensionDb.collectionEvidence.get(id);
  return entry?.collectedAt === collectedAt ? entry : undefined;
}

export async function collectionReportAvailability(id: string, collectedAt: number) {
  const entry = await findEvidence(id, collectedAt);
  return { pageBytes: entry?.page?.size ?? 0, pageStatus: typeof entry?.evidence.pageStatus === 'string' ? entry.evidence.pageStatus : undefined };
}

export async function submitCollectionReport(input: CollectionReportInput) {
  const connection = await getShopCloudConnection();
  if (!connection) throw new Error('请先在设置中绑定店小七账号');
  const entry = await findEvidence(input.productId, input.collectedAt);
  if (!entry?.page) throw new Error('页面快照已不可用，请重新采集后提交');
  const bytes = new Uint8Array(await entry.page.arrayBuffer());
  // 按 3 字节的倍数编码，避免构建与整份附件等大的中间二进制字符串。
  const chunks: string[] = [];
  const chunkSize = 8190;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    chunks.push(btoa(String.fromCharCode(...bytes.subarray(i, i + chunkSize))));
  }
  const page = chunks.join('');
  const response = await requestWishop(`${connection.baseUrl}/v1/collection-reports`, {
    method: 'POST', signal: AbortSignal.timeout(90000),
    headers: { Authorization: `Bearer ${connection.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: input.id, productId: input.productId, category: input.category,
      description: input.description, evidence: entry.evidence, page }),
  });
  const result = await response.json().catch(() => undefined) as { id?: string; error?: { message?: string } } | undefined;
  if (!response.ok || !result?.id) throw new Error(result?.error?.message || '报错提交失败');
  return result.id;
}
