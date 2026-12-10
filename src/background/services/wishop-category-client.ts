import { requestWishop } from './wishop-transport.ts';
import {
  type AppSettings,
  type WishopServerConnectionTestInput,
  type WishopServerConnectionTestResult,
} from '../../shared/settings.ts';
import type {
  ProductCopyRecord,
  WxCategoryConversionCandidate,
  WxCategoryConversionRecord,
} from '../../shared/types.ts';
import { normalizeWishopServerBaseUrl } from '../../shared/wishop-server.ts';
import type { RuleDrivenAttributeFacts } from './product-copy-wx-attribute-ai-service.ts';

export interface WishopCategoryResolution {
  paths: string[][];
  conversion: WxCategoryConversionRecord;
}

export interface WishopClientDependencies {
  fetch?: typeof fetch;
  getSettings?: () => Promise<AppSettings>;
}

interface ServerErrorPayload {
  error?: { code?: unknown; message?: unknown } | unknown;
  requestId?: unknown;
}

async function defaultGetSettings(): Promise<AppSettings> {
  const repository = await import('../store/settings-repository.ts');
  return repository.getAppSettings();
}

function isCategoryPath(value: unknown): value is string[] {
  return Array.isArray(value) && value.length >= 3 && value.length <= 4 &&
    value.every(id => typeof id === 'string' && /^\d+$/u.test(id));
}

function normalizeDependencies(
  fetchOrDeps?: typeof fetch | WishopClientDependencies,
): { fetcher: typeof fetch; getSettings: () => Promise<AppSettings> } {
  if (typeof fetchOrDeps === 'function') {
    return { fetcher: fetchOrDeps, getSettings: defaultGetSettings };
  }
  return {
    fetcher: fetchOrDeps?.fetch ?? requestWishop,
    getSettings: fetchOrDeps?.getSettings ?? defaultGetSettings,
  };
}

function buildAuthHeaders(token: string, extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = { ...extra };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

const MODEL_RESPONSE_TIMEOUT_MS = 265_000;

/** 重试沿用请求键。模型等待期间维持扩展后台的活动状态。 */
async function postModelRequest(fetcher: typeof fetch, url: string, token: string, body: object, action: string) {
  const signal = AbortSignal.timeout(MODEL_RESPONSE_TIMEOUT_MS);
  const request: RequestInit = {
    method: 'POST',
    headers: buildAuthHeaders(token, { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() }),
    body: JSON.stringify(body),
    redirect: 'error',
    signal,
  };
  const activity = setInterval(() => {
    void globalThis.chrome?.runtime?.getPlatformInfo().catch(() => {});
  }, 20_000);
  try {
    try {
      return await fetcher(url, request);
    } catch (error) {
      if (signal.aborted) throw error;
      return await fetcher(url, request);
    }
  } catch (error) {
    if (signal.aborted || (error instanceof Error && error.name === 'TimeoutError')) {
      throw new Error(`${action}超时（等待店小七响应超过 ${MODEL_RESPONSE_TIMEOUT_MS / 1000} 秒）`);
    }
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`${action}请求失败：${reason || '连接中断'}`, { cause: error });
  } finally {
    clearInterval(activity);
  }
}

/** 统一解析店小七服务端错误响应体（兼容新结构 { error: { code, message }, requestId }）。 */
function formatServerError(response: Response, payload: unknown, prefix: string): Error {
  const record = (payload && typeof payload === 'object' ? payload : null) as ServerErrorPayload | null;
  const nestedError = record?.error && typeof record.error === 'object'
    ? (record.error as { code?: unknown; message?: unknown })
    : null;
  const serverMessage = typeof nestedError?.message === 'string'
    ? nestedError.message
    : (typeof record?.error === 'string' ? record.error : undefined);

  const requestId = typeof record?.requestId === 'string'
    ? record.requestId
    : response.headers.get('x-request-id') || undefined;

  let detail = serverMessage || `HTTP ${response.status}`;
  if (response.status === 401) {
    detail = serverMessage || '服务端访问令牌无效或缺失，请在设置页检查店小七服务端配置';
  }
  const suffix = requestId ? ` [${requestId}]` : '';
  return new Error(`${prefix}：${detail}${suffix}`);
}

async function resolveConnectionConfig(getSettings: () => Promise<AppSettings>): Promise<{ baseUrl: string; token: string }> {
  const settings = await getSettings();
  const baseUrl = normalizeWishopServerBaseUrl(settings.wishopServer?.baseUrl);
  const { userId, token } = settings.wishopServer;
  if (!userId || !token) throw new Error('请在设置中配置用户 ID 和访问令牌');
  return { baseUrl, token };
}

function parseConversionRecord(
  payload: Record<string, unknown> | null,
  fallback: {
    catIds: string[];
    sourceCategory?: string;
    sourceCategoryId?: string;
    alternativePaths: Array<{ catIds: string[]; path?: string }>;
    headerRequestId?: string;
  },
): WxCategoryConversionRecord {
  const raw = payload?.conversion && typeof payload.conversion === 'object'
    ? (payload.conversion as Record<string, unknown>)
    : null;

  const selectedLeafId = typeof raw?.selectedLeafId === 'string' && raw.selectedLeafId.trim()
    ? raw.selectedLeafId.trim()
    : (fallback.catIds.at(-1) ?? '');
  const selectedPath = typeof raw?.selectedPath === 'string' && raw.selectedPath.trim()
    ? raw.selectedPath.trim()
    : (typeof payload?.path === 'string' && payload.path.trim()
      ? payload.path.trim()
      : (Array.isArray(payload?.names) ? (payload.names as unknown[]).filter(x => typeof x === 'string').join(' / ') : selectedLeafId));

  const alternatives = Array.isArray(raw?.alternatives)
    ? raw.alternatives
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .map(item => ({
          leafId: typeof item.leafId === 'string' ? item.leafId : '',
          catIds: Array.isArray(item.catIds) ? item.catIds.filter((id): id is string => typeof id === 'string') : [],
          path: typeof item.path === 'string' ? item.path : '',
        }))
        .filter(item => item.catIds.length > 0)
    : fallback.alternativePaths.map(item => ({
        leafId: item.catIds.at(-1) ?? '',
        catIds: item.catIds,
        path: item.path || (item.catIds.at(-1) ?? ''),
      }));

  const candidates: WxCategoryConversionCandidate[] = Array.isArray(raw?.candidates)
    ? raw.candidates
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .map(item => ({
          id: typeof item.id === 'string' ? item.id : '',
          path: typeof item.path === 'string' ? item.path : '',
        }))
        .filter(item => item.id && item.path)
    : [];

  const cacheSource = raw?.cacheSource === 'title' || raw?.cacheSource === 'source_category' || raw?.cacheSource === 'none'
    ? raw.cacheSource
    : undefined;

  return {
    logId: typeof raw?.logId === 'number' ? raw.logId : undefined,
    requestId: typeof raw?.requestId === 'string' ? raw.requestId : fallback.headerRequestId,
    sourceCategory: typeof raw?.sourceCategory === 'string' ? raw.sourceCategory : fallback.sourceCategory,
    sourceCategoryId: typeof raw?.sourceCategoryId === 'string' ? raw.sourceCategoryId : fallback.sourceCategoryId,
    selectedLeafId,
    selectedCatIds: fallback.catIds,
    selectedPath,
    alternatives,
    cacheHit: typeof raw?.cacheHit === 'boolean' ? raw.cacheHit : false,
    ...(cacheSource ? { cacheSource } : {}),
    ...(typeof raw?.forcedRefresh === 'boolean' ? { forcedRefresh: raw.forcedRefresh } : {}),
    candidateCount: typeof raw?.candidateCount === 'number' ? raw.candidateCount : candidates.length,
    candidates,
    model: typeof raw?.model === 'string' ? raw.model : undefined,
    durationMs: typeof raw?.durationMs === 'number' ? raw.durationMs : undefined,
    recordedAt: typeof raw?.recordedAt === 'number' ? raw.recordedAt : Date.now(),
  };
}

/** 请求服务端匹配微信类目，返回候选路径列表以及完整的类目转换明细。 */
export async function resolveWishopCategoryDetail(
  product: ProductCopyRecord,
  fetchOrDeps?: typeof fetch | WishopClientDependencies,
  options?: { forceRefresh?: boolean },
): Promise<WishopCategoryResolution> {
  const { fetcher, getSettings } = normalizeDependencies(fetchOrDeps);
  const { baseUrl, token } = await resolveConnectionConfig(getSettings);

  const source = product.category.source;
  const title = product.title?.trim().slice(0, 300) || undefined;
  const sourceCategoryId = source?.id?.trim() || undefined;
  const sourceCategory = (source?.path?.filter(Boolean).join(' / ') || source?.name)?.trim().slice(0, 200) || undefined;
  const description = [
    product.title,
    ...product.params.map(({ name, value }) => `${name}：${value}`),
    product.detail.text,
  ].filter(part => part.trim()).join('\n').slice(0, 3000).trim();
  if (!description) throw new Error('未采集到商品描述，无法匹配微信小店类目');

  const response = await postModelRequest(fetcher, `${baseUrl}/v1/wx/category/resolve`, token, {
    title, sourceCategory, sourceCategoryId, description,
    ...(options?.forceRefresh ? { forceRefresh: true } : {}),
  }, '微信小店类目匹配');

  const payload = await response.json().catch(() => null) as Record<string, unknown> | null;
  if (!response.ok) {
    throw formatServerError(response, payload, '微信小店类目匹配失败');
  }

  const catIds = payload?.catIds;
  if (!isCategoryPath(catIds)) throw new Error('店小七服务端未返回有效的微信类目路径');
  const parent = catIds.slice(0, -1).join('/');
  const alternatives: unknown[] = Array.isArray(payload?.alternatives) ? payload.alternatives : [];
  const paths = [catIds];
  const alternativeEntries: Array<{ catIds: string[]; path?: string }> = [];

  for (const alternative of alternatives) {
    const altObj = alternative as { catIds?: unknown; path?: unknown; names?: unknown } | null;
    const path = altObj?.catIds;
    if (isCategoryPath(path) && path.slice(0, -1).join('/') === parent &&
        !paths.some(existing => existing.at(-1) === path.at(-1))) {
      paths.push(path);
      const label = typeof altObj?.path === 'string'
        ? altObj.path
        : (Array.isArray(altObj?.names) ? (altObj.names as unknown[]).filter(x => typeof x === 'string').join(' / ') : undefined);
      alternativeEntries.push({ catIds: path, path: label });
      if (paths.length === 3) break;
    }
  }

  const conversion = parseConversionRecord(payload, {
    catIds,
    sourceCategory,
    sourceCategoryId,
    alternativePaths: alternativeEntries,
    headerRequestId: response.headers.get('x-request-id') || undefined,
  });

  return { paths, conversion };
}

/** 只提交来源类目和商品事实，匹配、模型和缓存由服务端维护。 */
export async function resolveWishopCategory(
  product: ProductCopyRecord,
  fetchOrDeps?: typeof fetch | WishopClientDependencies,
  options?: { forceRefresh?: boolean },
): Promise<string[][]> {
  const result = await resolveWishopCategoryDetail(product, fetchOrDeps, options);
  return result.paths;
}

/** 由店小七服务端调用已配置的模型，扩展无需模型密钥。 */
export async function resolveWishopAttributes(
  input: RuleDrivenAttributeFacts,
  deps?: WishopClientDependencies,
  options?: { forceRefresh?: boolean },
): Promise<unknown> {
  const { fetcher, getSettings } = normalizeDependencies(deps);
  const { baseUrl, token } = await resolveConnectionConfig(getSettings);

  const response = await postModelRequest(fetcher, `${baseUrl}/v1/wx/category/attributes`, token, {
    ...input,
    ...(options?.forceRefresh ? { forceRefresh: true } : {}),
  }, '商品必填属性补齐');

  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    throw formatServerError(response, payload, '店小七服务端商品必填属性匹配失败');
  }
  return payload;
}

/** 向服务端核对令牌所属的用户。用户 ID 只参与本地配对校验。 */
export async function testWishopServerConnection(
  input: WishopServerConnectionTestInput,
  deps?: WishopClientDependencies,
): Promise<WishopServerConnectionTestResult> {
  const { fetcher } = normalizeDependencies(deps);
  const targetBaseUrl = normalizeWishopServerBaseUrl(input.baseUrl);
  const userId = typeof input.userId === 'string' ? input.userId.trim() : '';
  const token = typeof input.token === 'string' ? input.token.trim() : '';
  if (!userId || !token) throw new Error('请同时填写用户 ID 和访问令牌');

  const response = await fetcher(`${targetBaseUrl}/v1/system/ping`, {
    method: 'GET',
    headers: buildAuthHeaders(token),
    redirect: 'error',
    signal: AbortSignal.timeout(10_000),
  }).catch(() => {
    throw new Error('无法连接到店小七服务端，请确认地址正确且服务已启动');
  });

  const payload = await response.json().catch(() => null) as Partial<WishopServerConnectionTestResult> | null;
  if (!response.ok) {
    throw formatServerError(response, payload, '店小七服务端连接测试失败');
  }

  if (!payload?.ok || !payload.ready) {
    throw new Error('店小七服务端返回了非预期的健康检查响应');
  }

  const rawUser = payload.user && typeof payload.user === 'object'
    ? payload.user as { id?: unknown; name?: unknown }
    : null;
  const user = rawUser && typeof rawUser.id === 'string' && typeof rawUser.name === 'string'
    ? { id: rawUser.id, name: rawUser.name }
    : null;
  if (!user) throw new Error('服务端未返回有效的用户身份');
  if (user.id !== userId) throw new Error('用户 ID 与访问令牌不匹配');

  return {
    ok: true,
    user,
    client: typeof payload.client === 'string' ? payload.client : user.name,
    ready: {
      db: Boolean(payload.ready.db),
      catalog: Boolean(payload.ready.catalog),
      llm: Boolean(payload.ready.llm),
    },
    requestId: typeof payload.requestId === 'string'
      ? payload.requestId
      : (response.headers.get('x-request-id') || undefined),
  };
}
