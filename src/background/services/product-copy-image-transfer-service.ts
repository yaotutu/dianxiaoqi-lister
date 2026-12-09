import type {
  ProductCopyContentSettings,
  ProductCopyPricingSettings,
  ProductCopyRecord,
  ProductCopySkuSettings,
} from '../../shared/types.ts';
import {
  buildProductCopyImageUploadPlan,
  type selectProductCopyListingImages,
  type ProductCopyImageUploadPlanSource,
} from '../../shared/product-copy-image-upload-plan.ts';
import type { WxShopListingClient } from '../wxshop/listing/types.ts';
import { getCloudProduct, hasCatalogImageIndex, readCatalogImage } from './product-catalog-client.ts';
import { readProductCopyImage, writeProductCopyImage } from './product-copy-image-opfs.ts';

type ImageTransferLogger = Record<'info' | 'warn' | 'error', (message: string, ...args: unknown[]) => void | Promise<void>>;

export type WxDraftImageUploadSource = ProductCopyImageUploadPlanSource;

export interface ProductCopyImageDownloadResult {
  sourceUrl: string;
  fetchedUrl: string;
  filename: string;
  mimeType: string;
  data: ArrayBuffer;
}

export interface ProductCopyImageDownloadDependencies {
  fetch?: typeof fetch;
  maxBytes?: number;
  validateImage?: (image: Blob) => Promise<void>;
}

export interface UploadWxDraftSourceImagesOptions {
  onProgress?: (message: string) => void;
  logger?: ImageTransferLogger;
  pricing?: ProductCopyPricingSettings;
  content?: ProductCopyContentSettings;
  sku?: ProductCopySkuSettings;
  downloadImage?: (source: WxDraftImageUploadSource) => Promise<ProductCopyImageDownloadResult>;
  selectedImages?: ReturnType<typeof selectProductCopyListingImages>;
  readLocalImage?: typeof readProductCopyImage;
}

export function buildWxDraftImageUploadSources(
  listing: ProductCopyRecord,
  options: Pick<UploadWxDraftSourceImagesOptions, 'pricing' | 'content' | 'sku'> = {},
): WxDraftImageUploadSource[] {
  return buildProductCopyImageUploadPlan(listing, options);
}

function extensionFromMimeType(mimeType: string): string {
  if (mimeType.includes('png')) return 'png';
  if (mimeType.includes('webp')) return 'webp';
  if (mimeType.includes('gif')) return 'gif';
  return 'jpg';
}

function filenameForImage(source: WxDraftImageUploadSource, mimeType: string): string {
  const role = source.role === 'unknown' ? 'image' : source.role;
  const extension = extensionFromMimeType(mimeType);
  const signature = source.sourceUrl
    .replace(/^https?:\/\//iu, '')
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return `dianxiaoqi-taobao-${role}-${signature || 'image'}.${extension}`;
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

function uniqueUploadUrls(values: string[]): string[] {
  return Array.from(new Set(values.map(value => normalizeWxUploadUrl(value.trim())).filter(Boolean)));
}

function normalizeWxUploadUrl(url: string): string {
  // 微信会拒绝路径里的连续斜杠。只转换已验证的两种淘宝 CDN 格式，
  // 保留路径后缀和查询参数，也保留原始地址作为图片映射的键。
  return url
    .replace(/^(?:https?:)?\/\/img\.alicdn\.com\/bao\/uploaded\/{3}(?=asearch\.alicdn\.com\/bao\/uploaded\/)/iu, 'https://')
    .replace(/^(?:https?:)?\/\/gw\.alicdn\.com\/bao\/uploaded\/{2}(?=imgextra\/)/iu, 'https://gw.alicdn.com/bao/uploaded/');
}

function normalizeMimeType(value: string | null, url: string): string {
  const contentType = value?.split(';')[0]?.trim().toLowerCase() || '';
  if (contentType.startsWith('image/')) return contentType;
  if (/\.(png)(?:$|[?#])/iu.test(url)) return 'image/png';
  if (/\.(webp)(?:$|[?#])/iu.test(url)) return 'image/webp';
  if (/\.(gif)(?:$|[?#])/iu.test(url)) return 'image/gif';
  if (/\.(jpe?g)(?:$|[?#])/iu.test(url)) return 'image/jpeg';
  return '';
}

export async function downloadProductCopyImage(
  source: WxDraftImageUploadSource,
  dependencies: ProductCopyImageDownloadDependencies = {},
): Promise<ProductCopyImageDownloadResult> {
  const fetchImage = dependencies.fetch || fetch;
  const failures: string[] = [];
  for (const candidate of source.candidates) {
    try {
      const response = await fetchImage(candidate, {
        method: 'GET',
        credentials: 'include',
        ...(dependencies.validateImage ? { cache: 'force-cache' as const, redirect: 'error' as const } : {}),
        signal: AbortSignal.timeout(12_000),
      });
      if (!response.ok) {
        failures.push(`${candidate} HTTP ${response.status}`);
        continue;
      }

      const mimeType = normalizeMimeType(response.headers.get('content-type'), candidate);
      if (!mimeType) {
        failures.push(`${candidate} 不是图片响应`);
        continue;
      }

      if (dependencies.maxBytes && Number(response.headers.get('content-length')) > dependencies.maxBytes) {
        await response.body?.cancel();
        failures.push(`${candidate} 图片超过本地归档大小限制`);
        continue;
      }
      const data = await response.arrayBuffer();
      if (dependencies.maxBytes && data.byteLength > dependencies.maxBytes) {
        failures.push(`${candidate} 图片超过本地归档大小限制`);
        continue;
      }
      if (data.byteLength === 0) {
        failures.push(`${candidate} 图片内容为空`);
        continue;
      }

      await dependencies.validateImage?.(new Blob([data], { type: mimeType }));
      return {
        sourceUrl: source.sourceUrl,
        fetchedUrl: candidate,
        filename: filenameForImage(source, mimeType),
        mimeType,
        data,
      };
    } catch (error) {
      failures.push(`${candidate} ${errorMessage(error, '请求失败')}`);
    }
  }

  throw new Error(`图片下载失败：${failures.join('；') || source.sourceUrl}`);
}

/** 防止本地归档和云同步同时下载同一张图片。 */
const imageDownloads = new Map<string, Promise<void>>();
const archiveRuns = new Map<string, { expires: number; run: Promise<void> }>();

function archiveCandidate(value: string): string {
  const url = URL.parse(value.startsWith('//') ? `https:${value}` : value.replace(/^http:/iu, 'https:'));
  if (!url || url.protocol !== 'https:' || url.port || url.username || url.password ||
    !/\.(alicdn\.com|taobaocdn\.com|tbcdn\.cn)$/u.test(url.hostname)) return '';
  url.hash = '';
  return url.href;
}

async function decodeImage(image: Blob) {
  const bitmap = await createImageBitmap(image);
  try {
    if (!bitmap.width || !bitmap.height) throw new Error('图片尺寸无效');
  } finally {
    bitmap.close();
  }
}

function archiveImage(sourceUrl: string, renderedUrl?: string): Promise<void> {
  const previous = imageDownloads.get(sourceUrl);
  if (previous) return previous;
  const task = (async () => {
    const stored = await readProductCopyImage(sourceUrl).catch(() => undefined);
    if (stored) {
      try { await decodeImage(stored); return; } catch { /* 已有文件无法解码，重新取图。 */ }
    }
    const candidates = [...new Set([sourceUrl, renderedUrl ?? ''].map(archiveCandidate).filter(Boolean))];
    const result = await downloadProductCopyImage({ sourceUrl, role: 'unknown', candidates },
      { maxBytes: 10 * 1024 * 1024, validateImage: decodeImage });
    await writeProductCopyImage(sourceUrl, new Blob([result.data], { type: result.mimeType }));
  })().finally(() => imageDownloads.delete(sourceUrl));
  imageDownloads.set(sourceUrl, task);
  return task;
}

/** 最多四路取图。同一次采集供本地归档和云同步共同等待。 */
export function archiveProductCopyImages(
  archiveKey: string, copyId: string, urls: string[], rendered: Record<string, string>, logger: ImageTransferLogger,
): Promise<void> {
  const recent = archiveRuns.get(archiveKey);
  if (recent && recent.expires > Date.now()) return recent.run;
  for (const [key, value] of archiveRuns) if (value.expires <= Date.now()) archiveRuns.delete(key);
  let next = 0;
  const run = Promise.all(Array.from({ length: Math.min(4, urls.length) }, async () => {
    while (next < urls.length) {
      const index = next++;
      const sourceUrl = urls[index]!;
      try {
        await archiveImage(sourceUrl, rendered[sourceUrl]);
      } catch (error) {
        await logger.warn('本地归档商品图片失败', { copyId, imageIndex: index + 1, imageCount: urls.length,
          reason: errorMessage(error, '图片归档失败') });
      }
    }
  })).then(() => {});
  archiveRuns.set(archiveKey, { expires: Date.now() + 300000, run });
  return run;
}

async function resolveUploadCandidateUrls(
  source: WxDraftImageUploadSource,
  downloadImage: (source: WxDraftImageUploadSource) => Promise<ProductCopyImageDownloadResult>,
  logger?: ImageTransferLogger,
): Promise<{ urls: string[]; localDownloadFailure?: string }> {
  try {
    const downloaded = await downloadImage(source);
    return {
      urls: uniqueUploadUrls([downloaded.fetchedUrl, ...source.candidates]),
    };
  } catch (error) {
    const localDownloadFailure = errorMessage(error, '图片下载失败');
    logger?.warn('商品图片本地下载校验失败，改由微信小店按候选链接上传', {
      role: source.role,
      sourceUrl: source.sourceUrl,
      candidateCount: source.candidates.length,
      reason: localDownloadFailure,
    });

    // 淘宝 CDN 有时会拒绝扩展后台 fetch，但微信小店服务端仍可能可以按 URL 拉取。
    // 本地下载失败时不能直接中断，应把页面采集到的候选链接逐个交给微信上传接口验证。
    return {
      urls: uniqueUploadUrls([...source.candidates, source.sourceUrl]),
      localDownloadFailure,
    };
  }
}

async function uploadImageByCandidateUrls(
  client: WxShopListingClient,
  source: WxDraftImageUploadSource,
  urls: string[],
  localDownloadFailure?: string,
  onFailure?: (error: unknown, url: string) => void,
): Promise<{ uploaded: Awaited<ReturnType<WxShopListingClient['uploadImageByUrl']>>; uploadUrl: string }> {
  const failures: string[] = [];
  const failureMessages: string[] = [];

  for (const url of urls) {
    try {
      return {
        uploaded: await client.uploadImageByUrl(url),
        uploadUrl: url,
      };
    } catch (error) {
      onFailure?.(error, url);
      const message = errorMessage(error, '微信小店图片上传失败');
      failureMessages.push(message);
      failures.push(`${url} ${message}`);
    }
  }

  if (!localDownloadFailure && failureMessages.length === 1) {
    throw new Error(failureMessages[0]);
  }

  const localDownloadText = localDownloadFailure ? `本地图片下载失败：${localDownloadFailure}；` : '';
  throw new Error(`${localDownloadText}微信小店按链接上传失败：${failures.join('；') || source.sourceUrl}`);
}

export async function uploadWxDraftSourceImages(
  listing: ProductCopyRecord,
  client: WxShopListingClient,
  options: UploadWxDraftSourceImagesOptions = {},
): Promise<Map<string, string>> {
  const uploadedImages = new Map<string, string>();
  const sources = buildProductCopyImageUploadPlan(listing, {
    pricing: options.pricing,
    content: options.content,
    sku: options.sku,
  }, options.selectedImages);
  const downloadImage = options.downloadImage || (source => downloadProductCopyImage(source));
  const readLocalImage = options.readLocalImage ?? readProductCopyImage;
  let cloudProduct: Promise<ProductCopyRecord> | undefined;
  async function readCloudImage(sourceUrl: string) {
    // 本地商品也可能有云归档。一次上架至多查询一次索引，按当前账号权限读取。
    cloudProduct ??= hasCatalogImageIndex(listing)
      ? Promise.resolve(listing)
      : getCloudProduct(listing.id);
    return readCatalogImage(await cloudProduct, sourceUrl);
  }
  options.logger?.info('开始本地校验并上传微信小店商品图片', {
    copyId: listing.id,
    imageCount: sources.length,
  });

  for (const [index, source] of sources.entries()) {
    const trace = { copyId: listing.id, imageIndex: index + 1, imageCount: sources.length, role: source.role };
    const decisions: string[] = [];
    options.onProgress?.(`正在检查并上传第 ${index + 1}/${sources.length} 张图片`);
    try {
      if (client.uploadImageFile) {
        // 优先使用已经持久化的文件，逐个尝试 OPFS、云归档，再走原链接。
        const archives = [
          { name: '本机', read: () => readLocalImage(source.sourceUrl) },
          { name: '云端', read: () => readCloudImage(source.sourceUrl) },
        ];
        for (const archive of archives) {
          let found = false;
          try {
            const image = await archive.read();
            if (!image?.size) {
              decisions.push(`${archive.name}归档未找到图片`);
              continue;
            }
            found = true;
            const uploaded = await client.uploadImageFile(image, filenameForImage(source, image.type));
            uploadedImages.set(source.sourceUrl, uploaded.imgUrl);
            options.onProgress?.(`第 ${index + 1}/${sources.length} 张图片上传完成`);
            options.logger?.info(`商品图片使用${archive.name}归档上传完成`, {
              ...trace, imageSource: archive.name === '本机' ? 'opfs' : 's3', sizeBytes: image.size,
            });
            break;
          } catch (error) {
            const failure = `${archive.name}归档${found ? '文件上传失败' : '读取失败'}`;
            decisions.push(failure);
            options.logger?.warn(`${failure}，尝试其他来源`, {
              ...trace, imageSource: archive.name === '本机' ? 'opfs' : 's3',
              reason: errorMessage(error, '归档图片上传失败'),
            }, error);
          }
        }
        if (uploadedImages.has(source.sourceUrl)) continue;
      } else {
        decisions.push('未启用文件上传');
      }
      const candidateResult = await resolveUploadCandidateUrls(source, downloadImage, options.logger);
      decisions.push(candidateResult.localDownloadFailure ? '原链接下载失败' : '原链接下载成功');
      const { uploaded } = await uploadImageByCandidateUrls(
        client,
        source,
        candidateResult.urls,
        candidateResult.localDownloadFailure,
        (error, url) => {
          let imageHost: string | undefined;
          try { imageHost = new URL(url).hostname; } catch { /* 无效链接不写入日志。 */ }
          void options.logger?.warn('微信按链接传图失败', {
            ...trace, imageSource: 'url', imageHost, reason: errorMessage(error, '微信小店图片上传失败'),
          }, error);
        },
      );
      uploadedImages.set(source.sourceUrl, uploaded.imgUrl);
      options.onProgress?.(`第 ${index + 1}/${sources.length} 张图片上传完成`);
      options.logger?.info('商品图片本地校验后上传完成', {
        ...trace, imageSource: 'url', reason: decisions.join('；'),
      });
    } catch (error) {
      const message = errorMessage(error, '微信小店图片上传失败');
      const summary = [...decisions, '微信按链接上传失败'].join('；');
      await options.logger?.error('商品图片上传失败', {
        copyId: listing.id,
        imageIndex: index + 1,
        imageCount: sources.length,
        role: source.role,
        sourceUrl: source.sourceUrl,
        reason: `${summary}。 ${message}`,
      }, error);
      throw new Error(`第 ${index + 1}/${sources.length} 张商品图片上传失败：${message}。图片来源检查：${summary}`, { cause: error });
    }
  }

  return uploadedImages;
}
