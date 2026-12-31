import { Aes128Gcm, CipherSuite, DhkemP256HkdfSha256, HkdfSha256 } from '@hpke/core';
import { WISHOP_TRANSPORT_PUBLIC_KEY } from '../../shared/wishop-transport-key.ts';

const suite = new CipherSuite({ kem: new DhkemP256HkdfSha256(), kdf: new HkdfSha256(), aead: new Aes128Gcm() });
const encode = new TextEncoder();
const info = encode.encode('wishop-cloud/request/v1');
const replyLabel = encode.encode('wishop-cloud/response/v1');

function toBase64Url(value: ArrayBuffer) {
  const bytes = new Uint8Array(value);
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  }
  return btoa(binary).replace(/\+/gu, '-').replace(/\//gu, '_').replace(/=+$/u, '');
}

function fromBase64Url(value: string) {
  return Uint8Array.from(atob(value.replace(/-/gu, '+').replace(/_/gu, '/')), char => char.charCodeAt(0));
}

/** 云业务默认加密，仅启用明确允许匿名访问的健康探针走明文。 */
export const requestWishop: typeof fetch = async (input, init) => {
  if (input instanceof Request) throw new Error('云服务请求需要提供 URL');
  const url = new URL(input);
  const headers = new Headers(init?.headers);
  const method = init?.method ?? 'GET';
  if (method === 'GET' && ['/healthz', '/readyz'].includes(url.pathname) && !headers.has('Authorization')) {
    return fetch(url, { ...init, redirect: 'error' });
  }
  if (init?.body != null && typeof init.body !== 'string') throw new Error('云服务请求体需要为 JSON 文本');
  const routeStart = url.pathname.indexOf('/v1/');
  if (routeStart < 0) throw new Error('无效的云服务业务路径');
  const endpoint = new URL(`${url.pathname.slice(0, routeStart)}/transport/v1`, url.origin);
  const recipientPublicKey = await suite.kem.importKey('jwk', WISHOP_TRANSPORT_PUBLIC_KEY);
  const sender = await suite.createSenderContext({ recipientPublicKey, info });
  const plaintext = encode.encode(JSON.stringify({
    time: Date.now(), method, path: url.pathname.slice(routeStart) + url.search,
    authorization: headers.get('Authorization') ?? '',
    contentType: headers.get('Content-Type') ?? undefined,
    idempotencyKey: headers.get('Idempotency-Key') ?? undefined,
    userId: headers.get('X-Wishop-User-Id') ?? undefined,
    body: init?.body ?? undefined,
  }));
  const ciphertext = await sender.seal(plaintext);
  const wire = await fetch(endpoint, {
    method: 'POST', redirect: 'error', credentials: 'omit', cache: 'no-store', signal: init?.signal,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ enc: toBase64Url(sender.enc), data: toBase64Url(ciphertext) }),
  });
  // 外层拒绝与解密后的业务拒绝都以 HTTP 响应返回，供调用方读取统一错误。
  if (!wire.ok) return wire;
  const result = await wire.json() as { iv: string; data: string };
  const responseKey = await crypto.subtle.importKey('raw', await sender.export(replyLabel, 32), 'AES-GCM', false, ['decrypt']);
  const decrypted = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: fromBase64Url(result.iv) }, responseKey, fromBase64Url(result.data),
  );
  const length = new DataView(decrypted).getUint32(0);
  const response = JSON.parse(new TextDecoder().decode(new Uint8Array(decrypted, 4, length))) as {
    status: number; headers: [string, string][];
  };
  const body = [204, 205, 304].includes(response.status) ? null : new Uint8Array(decrypted, 4 + length);
  return new Response(body, { status: response.status, headers: response.headers });
};
