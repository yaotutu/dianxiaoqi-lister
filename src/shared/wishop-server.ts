/** 扩展连接 Wishop 独立后端的默认公网地址（公网端口 12331 转发至服务端 3430）。 */
export const WISHOP_SERVER_ORIGIN = 'http://47.94.52.234:12331';

/**
 * 校验并归一化 Wishop 服务端基础地址：
 * - 空值回退默认公网服务端地址
 * - 仅允许 http/https 协议，去除末尾多余斜杠与路径
 */
export function normalizeWishopServerBaseUrl(raw?: string): string {
  const trimmed = typeof raw === 'string' ? raw.trim() : '';
  if (!trimmed) return WISHOP_SERVER_ORIGIN;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Wishop 服务端地址格式无效，请填写完整 URL（例如 http://47.94.52.234:12331）');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Wishop 服务端地址仅支持 http 或 https 协议');
  }
  const path = parsed.pathname.replace(/\/+$/u, '');
  return `${parsed.origin}${path === '/' ? '' : path}`;
}

/** 根据服务端地址生成 Chrome optional_host_permissions 所需的权限匹配模式（Match Pattern 不允许带端口号）。 */
export function getWishopServerOriginPattern(baseUrl: string): string {
  const normalized = normalizeWishopServerBaseUrl(baseUrl);
  const parsed = new URL(normalized);
  return `${parsed.protocol}//${parsed.hostname}/*`;
}
