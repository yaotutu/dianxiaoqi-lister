import { DEFAULT_DETAIL_IMAGE_STABILITY_OPTIONS } from './detail-image-stability.ts';
import type { TaobaoProductDetailContent, TaobaoProductSnapshot } from '../../../shared/types.ts';

export interface PageWorldProductPayload {
  pageModel: unknown;
  detailContent: TaobaoProductDetailContent;
  documentSnapshot?: TaobaoProductSnapshot;
}

export const TAOBAO_PRODUCT_COLLECTION_REQUEST_EVENT = 'dianxiaoqi:collect-taobao-product';
export const TAOBAO_PRODUCT_COLLECTION_RESPONSE_EVENT = 'dianxiaoqi:taobao-product-collected';

const { maxAttempts, intervalMs } = DEFAULT_DETAIL_IMAGE_STABILITY_OPTIONS;
const COLLECTION_TIMEOUT_MS = maxAttempts * intervalMs + 2000;

export function collectTaobaoProductFromPageWorld(timeoutMs = COLLECTION_TIMEOUT_MS): Promise<PageWorldProductPayload> {
  const requestId = crypto.randomUUID();
  return new Promise((resolve, reject) => {
    const timeoutId = window.setTimeout(() => {
      window.removeEventListener('message', onMessage);
      reject(new Error('读取淘宝商品页面模型超时'));
    }, timeoutMs);

    function cleanup(): void {
      window.clearTimeout(timeoutId);
      window.removeEventListener('message', onMessage);
    }

    function onMessage(event: MessageEvent): void {
      if (event.source !== window || event.data?.source !== TAOBAO_PRODUCT_COLLECTION_RESPONSE_EVENT ||
          event.data.requestId !== requestId) return;
      cleanup();
      if (event.data.payload) resolve(event.data.payload as PageWorldProductPayload);
      else reject(new Error('读取淘宝商品快照失败'));
    }

    window.addEventListener('message', onMessage);
    window.dispatchEvent(new CustomEvent(TAOBAO_PRODUCT_COLLECTION_REQUEST_EVENT, { detail: requestId }));
  });
}
