import assert from 'node:assert/strict';
import test from 'node:test';
import { runProductAuditCycle } from '../src/background/modules/product-audit-cycle.ts';
import { decideProductAuditFailure } from '../src/background/modules/product-audit-failure-policy.ts';

const draft = (productId: string, editStatus = 1) => ({ productId, title: productId, editStatus, status: 0, headImgs: [] });

test('Manager 单店提审循环跨页、跳过不适合的状态、按当前店铺配额提交', async () => {
  const submitted: string[] = [];
  const result = await runProductAuditCycle({
    config: { submitUnauditedDrafts: true, submitLimit: 2 },
    api: {
      getDraftProducts: async (_, cursor) => cursor
        ? { productIds: ['2', '4', '5'], nextKey: 'next', hasMore: true }
        : { productIds: ['1', '2', '3'], nextKey: 'next', hasMore: true },
      getProductDetail: async id => draft(id, id === '1' ? 72 : id === '3' ? 3 : 1),
    },
    submitDraft: async product => { submitted.push(product.productId); return 'success'; },
  });
  assert.deepEqual(submitted, ['2', '4']);
  assert.equal(result.submitted, 2);
  assert.equal(result.skipped, 2);
});

test('Manager 单店提审循环命中停止规则后不继续读草稿', async () => {
  const scanned: string[] = [];
  const result = await runProductAuditCycle({
    config: { submitUnauditedDrafts: true, submitLimit: 99 },
    api: {
      getDraftProducts: async () => ({ productIds: ['1', '2'], nextKey: '', hasMore: false }),
      getProductDetail: async id => { scanned.push(id); return draft(id); },
    },
    submitDraft: async () => 'stopTask',
  });
  assert.equal(result.stopped, true);
  assert.deepEqual(scanned, ['1']);
});

test('微信重复返回游标时结束，单条读取失败留给执行日志', async () => {
  const errors: string[] = [];
  let pages = 0;
  const result = await runProductAuditCycle({
    config: { submitUnauditedDrafts: true, submitLimit: 99 },
    api: {
      getDraftProducts: async () => {
        assert.ok(++pages <= 2);
        return { productIds: ['1', '2'], nextKey: 'repeated', hasMore: true };
      },
      getProductDetail: async id => {
        if (id === '1') throw new Error('读取失败');
        return draft(id);
      },
    },
    onReadError: id => { errors.push(id); },
    submitDraft: async () => 'success',
  });
  assert.deepEqual(errors, ['1']);
  assert.equal(result.errors, 1);
  assert.equal(result.submitted, 1);
});

test('复用 Manager 外层和内层错误匹配，lister 默认保留草稿', () => {
  const rules = [
    { id: 'keep', enabled: true, action: 'keepDraft', match: { type: 'embeddedErrorCode', code: 6600144 } },
    { id: 'stop', enabled: true, action: 'stopTask', match: { type: 'outerErrorCode', code: 10020066 } },
  ] as const;
  assert.equal(decideProductAuditFailure({
    errcode: 10020066, errmsg: '错误码：6600144', defaultAction: 'keepDraft', rules: [...rules],
  }).action, 'stopTask');
  assert.equal(decideProductAuditFailure({ errcode: 1, rules: [], defaultAction: 'keepDraft' }).action, 'keepDraft');
});

test('勾选清理时按草稿顺序交替删除和提审，删除导致分页偏移也不会漏扫', async () => {
  const ids = ['1', '2', '3', '4', '5'];
  const steps: string[] = [];
  const result = await runProductAuditCycle({
    config: { submitUnauditedDrafts: true, submitLimit: 2 },
    api: {
      getDraftProducts: async (_, cursor) => {
        const offset = Number(cursor || 0);
        const next = offset + 2;
        return { productIds: ids.slice(offset, next), nextKey: String(next), hasMore: next < ids.length };
      },
      getProductDetail: async id => {
        steps.push(`读取 ${id}`);
        return draft(id, Number(id) % 2 === 1 ? 8 : 1);
      },
    },
    deleteFailedDraft: async ({ productId }) => {
      steps.push(`删除 ${productId}`);
      ids.splice(ids.indexOf(productId), 1);
      return 'deleted';
    },
    submitDraft: async ({ productId }) => {
      steps.push(`提审 ${productId}`);
      return 'success';
    },
  });
  assert.deepEqual(steps, ['读取 1', '删除 1', '读取 2', '提审 2', '读取 3', '删除 3', '读取 4', '提审 4', '读取 5', '删除 5']);
  assert.equal(result.scanned, 5);
  assert.equal(result.deleted, 3);
  assert.equal(result.submitted, 2);
});

test('没有提审配额时继续按顺序清理状态 8，保留其他草稿', async () => {
  const steps: string[] = [];
  const result = await runProductAuditCycle({
    config: { submitUnauditedDrafts: true, submitLimit: 0 },
    api: {
      getDraftProducts: async () => ({ productIds: ['1', '2', '3', '4'], nextKey: '', hasMore: false }),
      getProductDetail: async id => draft(id, id === '2' || id === '4' ? 8 : id === '3' ? 3 : 1),
    },
    onSkip: async (product, reason) => { steps.push(`跳过 ${product.productId} ${reason}`); },
    deleteFailedDraft: async ({ productId }) => { steps.push(`删除 ${productId}`); return 'deleted'; },
    submitDraft: async () => assert.fail('没有额度时不能提交'),
  });
  assert.deepEqual(steps, ['跳过 1 quota', '删除 2', '跳过 3 state', '删除 4']);
  assert.equal(result.deleted, 2);
  assert.equal(result.skipped, 2);
});
