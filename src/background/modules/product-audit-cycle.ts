import type { DraftProduct, WxShopListingClient } from '../wxshop/listing/types.ts';
import type { ProductAuditTaskConfig, ProductAuditTaskResult } from '../../shared/types.ts';
import { streamDraftProducts } from './fetch-draft-products.ts';

export interface RunProductAuditCycleInput {
  api: Pick<WxShopListingClient, 'getDraftProducts' | 'getProductDetail'>;
  config: ProductAuditTaskConfig;
  signal?: AbortSignal;
  deleteFailedDraft?: (product: DraftProduct) => Promise<'deleted' | 'skipped' | 'failed' | 'unconfirmed'>;
  submitDraft: (product: DraftProduct) => Promise<'success' | 'stopTask' | 'keepDraft' | 'skipped'>;
  shouldStop?: () => boolean;
  onReadError?: (productId: string, error: unknown) => void | Promise<void>;
  onSkip?: (product: DraftProduct, reason: 'state' | 'quota') => void | Promise<void>;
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

  const { deleteFailedDraft } = input;
  const canSubmit = () => config.submitUnauditedDrafts && result.submitted < config.submitLimit && !shouldStop?.();
  if (!canSubmit() && !deleteFailedDraft) return result;
  let pageChanged = false;

  // 沿用 Manager 的流式单店循环，由 lister 的提交适配器保证 SKU 对账和线上状态门禁。
  const products = streamDraftProducts(api, signal, async (productId, error) => {
    result.errors++;
    await onReadError?.(productId, error);
  }, () => {
    const changed = pageChanged;
    pageChanged = false;
    return changed;
  });
  for await (const product of products) {
    if (signal?.aborted) break;
    result.scanned++;

    if (deleteFailedDraft && product.status === 0 && product.editStatus === 8) {
      const outcome = await deleteFailedDraft(product);
      if (outcome === 'deleted') result.deleted++;
      else if (outcome === 'skipped') result.skipped++;
      else result.errors++;
      pageChanged ||= outcome === 'deleted' || outcome === 'unconfirmed';
      continue;
    }

    if (product.status !== 0 || (product.editStatus !== 0 && product.editStatus !== 1)) {
      result.skipped++;
      await input.onSkip?.(product, 'state');
      continue;
    }

    if (!canSubmit()) {
      result.skipped++;
      await input.onSkip?.(product, 'quota');
      continue;
    }

    const action = await submitDraft(product);
    if (action === 'success') {
      result.submitted++;
      if (deleteFailedDraft) pageChanged = true;
    } else if (action === 'stopTask') {
      result.stopped = true;
      result.reason = '命中停止任务规则';
    } else if (action === 'keepDraft') {
      result.kept++;
    } else {
      result.skipped++;
    }

    if (result.stopped || (!deleteFailedDraft && !canSubmit())) break;
  }

  if (signal?.aborted) {
    result.stopped = true;
    result.reason = '用户手动停止';
  }
  return result;
}
