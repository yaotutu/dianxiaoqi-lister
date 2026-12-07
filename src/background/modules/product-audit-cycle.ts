import type { DraftProduct, WxShopListingClient } from '../wxshop/listing/types.ts';
import type { ProductAuditTaskConfig, ProductAuditTaskResult } from '../../shared/types.ts';
import { streamDraftProducts } from './fetch-draft-products.ts';

export interface RunProductAuditCycleInput {
  api: Pick<WxShopListingClient, 'getDraftProducts' | 'getProductDetail'>;
  config: ProductAuditTaskConfig;
  signal?: AbortSignal;
  products?: Iterable<DraftProduct>;
  submitDraft: (product: DraftProduct) => Promise<'success' | 'stopTask' | 'keepDraft' | 'skipped'>;
  shouldStop?: () => boolean;
  onReadError?: (productId: string, error: unknown) => void;
}

export async function runProductAuditCycle(input: RunProductAuditCycleInput): Promise<ProductAuditTaskResult> {
  const { api, config, signal, submitDraft, onReadError, shouldStop } = input;

  const result: ProductAuditTaskResult = {
    scanned: 0,
    submitted: 0,
    kept: 0,
    deleted: 0,
    errors: 0,
    skipped: 0,
    stopped: false,
  };

  if (!config.submitUnauditedDrafts || config.submitLimit <= 0) return result;

  // 沿用 Manager 的流式单店循环，由 lister 的提交适配器保证 SKU 对账和线上状态门禁。
  const products = input.products ?? streamDraftProducts(api, signal, (productId, error) => {
    result.errors++;
    onReadError?.(productId, error);
  });
  for await (const product of products) {
    if (signal?.aborted) break;
    result.scanned++;

    if (product.status !== 0 || (product.editStatus !== 0 && product.editStatus !== 1)) {
      result.skipped++;
      continue;
    }

    const action = await submitDraft(product);
    if (action === 'success') {
      result.submitted++;
    } else if (action === 'stopTask') {
      result.stopped = true;
      result.reason = '命中停止任务规则';
    } else if (action === 'keepDraft') {
      result.kept++;
    } else {
      result.skipped++;
    }

    if (result.stopped || result.submitted >= config.submitLimit || shouldStop?.()) break;
  }

  if (signal?.aborted) {
    result.stopped = true;
    result.reason = '用户手动停止';
  }
  return result;
}
