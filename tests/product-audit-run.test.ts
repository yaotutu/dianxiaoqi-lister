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

test('勾选清理后复用已扫描的草稿，状态 8 不进入提审接口', async () => {
  const submitted: string[] = [];
  const result = await runProductAuditCycle({
    config: { submitUnauditedDrafts: true, submitLimit: 1 },
    api: {
      getDraftProducts: async () => assert.fail('不应在删除后重新读取分页'),
      getProductDetail: async () => assert.fail('不应在删除后重复读取详情'),
    },
    products: [draft('1', 8), draft('2', 1)],
    submitDraft: async product => {
      submitted.push(product.productId);
      return 'success';
    },
  });
  assert.deepEqual(submitted, ['2']);
  assert.equal(result.submitted, 1);
});
