import assert from 'node:assert/strict';
import test from 'node:test';
import { verifyListingCategory } from '../src/background/services/listing-category-admission.ts';
import { normalizePublishingTemplates } from '../src/shared/settings.ts';

const catIds = ['6033', '6057', '6093'];
const policy = { autoApplyCategory: true, maxCategoryDepositFen: 200000 };
const pass = { allPass: true, catId: '6093', failReasons: [], failCodes: [] };
const missing = { ...pass, allPass: false, failReasons: ['无该类目权限'], failCodes: [6600145] };
const api = {
  getCategoryDeposit: async (): Promise<number | undefined> => 200000,
  precheckProductCategory: async () => pass,
  applyListingCategory: async () => assert.fail('申请由去重入口提交'),
  getListingCategoryAudit: async () => ({ status: 1 }),
};
const noApply = async () => assert.fail('不应提交类目申请');

test('上架模板默认开启自动申请，显式关闭和自定义金额仍被保留', () => {
  const common = { priceMultiplier: 1, updatedAt: 1 };
  const [defaulted, disabled] = normalizePublishingTemplates([
    { ...common, id: 'auto', name: '自动' },
    { ...common, id: 'manual', name: '手动', autoApplyCategory: false, maxCategoryDepositFen: 100000 },
  ]);
  assert.equal(defaulted?.autoApplyCategory, true);
  assert.equal(defaulted?.maxCategoryDepositFen, 200000);
  assert.equal(disabled?.autoApplyCategory, false);
  assert.equal(disabled?.maxCategoryDepositFen, 100000);
});

test('类目超预算或金额未知时，停止在预检和申请之前', async () => {
  for (const amount of [200001, undefined]) {
    await assert.rejects(verifyListingCategory({
      ...api,
      getCategoryDeposit: async () => amount,
      precheckProductCategory: async () => assert.fail('不能发起发品预检'),
    }, catIds, policy, noApply), /已跳过/);
  }
});

test('等于预算时允许上货，关闭自动申请和保证金不足时按微信原因拦截', async () => {
  await verifyListingCategory(api, catIds, policy, noApply);
  await assert.rejects(verifyListingCategory({ ...api, precheckProductCategory: async () => missing },
    catIds, { ...policy, autoApplyCategory: false }, noApply), /无该类目权限/);
  await assert.rejects(verifyListingCategory({ ...api, precheckProductCategory: async () => ({
    ...missing, failCodes: [6600145, 6600132],
  }) }, catIds, policy, noApply), /保证金不足/);
});

test('缺类目权限时申请一次，微信再次预检放行才继续', async () => {
  let checks = 0;
  let submissions = 0;
  const apply = async () => {
    submissions++;
    return { auditId: 42, retryAt: 100 };
  };
  await verifyListingCategory({
    ...api, precheckProductCategory: async () => ++checks === 1 ? missing : pass,
  }, catIds, policy, apply);
  assert.equal(submissions, 1);
  await assert.rejects(verifyListingCategory({ ...api, precheckProductCategory: async () => missing },
    catIds, policy, apply), /等待开通.*42/);
});
