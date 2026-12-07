import type { ProductCopyDefaultSettings } from '../../shared/types.ts';
import { DEFAULT_CATEGORY_DEPOSIT_LIMIT_FEN } from '../../shared/settings.ts';
import type { WxShopListingClient } from '../wxshop/listing/types.ts';

type CategoryApi = Pick<WxShopListingClient, 'getCategoryDeposit' | 'precheckProductCategory' | 'applyListingCategory' | 'getListingCategoryAudit'>;
type CategoryPolicy = NonNullable<ProductCopyDefaultSettings['categoryPolicy']>;
type Application = { auditId?: number; retryAt: number; reason?: string };

const NEED_CATEGORY_PERMISSION = 6600145;
const INSUFFICIENT_DEPOSIT = 6600132;
const DEFAULT_POLICY: CategoryPolicy = { autoApplyCategory: true, maxCategoryDepositFen: DEFAULT_CATEGORY_DEPOSIT_LIMIT_FEN };
const inFlight = new Map<string, Promise<Application>>();

function yuan(fen: number) {
  return (fen / 100).toFixed(2);
}

/** 真实微信预检通过后才允许进入图片上传、创建草稿。 */
export async function verifyListingCategory(
  api: CategoryApi,
  catIds: string[],
  policy: CategoryPolicy,
  applyOnce: () => Promise<Application>,
  progress?: (message: string) => void,
): Promise<void> {
  const leafId = catIds.at(-1);
  if (!leafId || !catIds.every(id => /^\d+$/u.test(id) && Number.isSafeInteger(Number(id)))) {
    throw new Error('缺少有效的微信小店类目');
  }

  progress?.('正在检查类目保证金和店铺发品权限');
  const deposit = await api.getCategoryDeposit(leafId);
  if (deposit === undefined) throw new Error('已跳过：微信未返回该类目的保证金金额');
  if (deposit > policy.maxCategoryDepositFen) {
    throw new Error(`已跳过：类目保证金 ¥${yuan(deposit)}，超过模板上限 ¥${yuan(policy.maxCategoryDepositFen)}`);
  }

  const check = await api.precheckProductCategory(leafId);
  if (check.allPass) return;
  const codes = check.failCodes ?? [];
  const onlyMissingPermission = codes.length > 0 && codes.every(code => code === NEED_CATEGORY_PERMISSION);
  if (!onlyMissingPermission || !policy.autoApplyCategory) {
    const detail = check.failReasons.join('；');
    if (codes.includes(INSUFFICIENT_DEPOSIT)) {
      throw new Error(`保证金不足：类目要求 ¥${yuan(deposit)}。请在微信小店查看并补缴${detail ? `（${detail}）` : ''}`);
    }
    throw new Error(detail || '微信小店发品前类目校验未通过');
  }

  const application = await applyOnce();
  const recheck = await api.precheckProductCategory(leafId);
  if (recheck.allPass) {
    progress?.('微信已开通类目，继续上货');
    return;
  }
  if (recheck.failCodes?.includes(INSUFFICIENT_DEPOSIT)) {
    throw new Error(`保证金不足：类目要求 ¥${yuan(deposit)}。请在微信小店查看并补缴`);
  }
  if (recheck.failCodes?.some(code => code !== NEED_CATEGORY_PERMISSION)) {
    throw new Error(recheck.failReasons.join('；') || '微信小店发品前类目校验未通过');
  }
  if (application.auditId) {
    const audit = await api.getListingCategoryAudit(application.auditId);
    if (audit.status === 2 || audit.status === 4) {
      throw new Error(`类目申请${audit.status === 2 ? '未通过' : '已取消'}${audit.reason ? `：${audit.reason}` : ''}`);
    }
  }
  throw new Error(`微信类目等待开通${application.auditId ? `（审核单 ${application.auditId}）` : ''}，本次未创建草稿`);
}

async function submitOnce(api: CategoryApi, key: string, catIds: string[]): Promise<Application> {
  const current = inFlight.get(key);
  if (current) return current;
  const request = (async () => {
    const storage = chrome.storage.local;
    const saved = (await storage.get(key))[key] as Application | undefined;
    if (saved && saved.retryAt > Date.now()) {
      if (saved.reason) throw new Error(saved.reason);
      return saved;
    }

    // 发出写请求前保留本地标记，扩展重启或网络结果不明时避免立即重发。
    const reservation = { retryAt: Date.now() + 15 * 60_000 };
    await storage.set({ [key]: reservation });
    try {
      const { auditId } = await api.applyListingCategory(catIds);
      const accepted = { auditId, retryAt: Date.now() + 24 * 60 * 60_000 };
      await storage.set({ [key]: accepted });
      return accepted;
    } catch (error) {
      // 微信明确拒绝时保留原因，避免下一件同类商品再次提交。
      if (error && typeof error === 'object' && 'kind' in error && error.kind === 'api') {
        await storage.set({ [key]: { retryAt: Date.now() + 15 * 60_000, reason: error instanceof Error ? error.message : '类目申请被拒绝' } });
      }
      throw error;
    }
  })().finally(() => inFlight.delete(key));
  inFlight.set(key, request);
  return request;
}

export async function ensureListingCategory(
  accountId: string, catIds: string[], policy = DEFAULT_POLICY, progress?: (message: string) => void,
): Promise<void> {
  const { getListingClient } = await import('../wxshop/client-registry');
  const api = await getListingClient(accountId, 'productCopy');
  const key = `listingCategoryApplication:${accountId}:${catIds.at(-1)}`;
  return verifyListingCategory(api, catIds, policy, () => submitOnce(api, key, catIds), progress);
}
