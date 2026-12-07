import type { ProductCopyPublication, ProductCopyPublicationAction } from '../../../shared/types.ts';
import type { WxShopListingClient } from './types.ts';

/** 保留微信的错误码，方便批量任务识别店铺配额和能力限制。 */
export class ProductAuditSubmissionError extends Error {
  readonly code: number;

  constructor(code: number, message: string) {
    super(`微信小店提审失败（${code}）：${message || '未提供原因'}`);
    this.code = code;
  }
}

/** 审核通过不等同于上线；只有线上数据才证明商品实际在售。 */
export function resolvePublicationStatus(
  online: { status?: number } | undefined,
  draft: { status?: number; edit_status?: number } | undefined,
  auditRemark?: string,
): ProductCopyPublication {
  const status = online?.status ?? draft?.status ?? null;
  const editStatus = draft?.edit_status ?? null;
  let state: ProductCopyPublication['state'] = 'unknown';
  if (online?.status === 5) state = 'online';
  else if (editStatus === 2 || editStatus === 7) state = 'reviewing';
  else if (editStatus === 3) state = 'rejected';
  else if (editStatus === 4) state = 'approved';
  else if (!online && status === 0 && (editStatus === 0 || editStatus === 1)) state = 'draft';
  return { state, status, editStatus, ...(state === 'rejected' && auditRemark ? { auditRemark } : {}) };
}

/** 存在任何正式版本的商品均保留；状态 8 只有出现在未发布草稿上才允许清理。 */
export function isFailedDraftDeletionCandidate(
  published: object | undefined,
  draft: { status?: number; edit_status?: number } | undefined,
): boolean {
  return !published && draft?.status === 0 && draft.edit_status === 8;
}

/** 查询不写入；手动提审先读微信状态，防止重复提交审核中的商品。 */
export async function runPublicationAction(
  client: Pick<WxShopListingClient, 'getPublication' | 'submitProductAudit'>,
  productId: string,
  action: ProductCopyPublicationAction,
  beforeSubmit?: () => void,
): Promise<ProductCopyPublication> {
  const current = await client.getPublication(productId);
  if (action === 'check' || current.state !== 'draft') return current;
  beforeSubmit?.();
  const response = await client.submitProductAudit(productId);
  if (!Number.isInteger(response?.errcode)) throw new Error('微信小店未返回明确的提审结果');
  if (response.errcode !== 0) throw new ProductAuditSubmissionError(response.errcode, response.errmsg);
  // 请求已受理，不冒充已审核或已上线。每次后续查询由用户触发。
  return { ...current, state: 'reviewing' };
}
