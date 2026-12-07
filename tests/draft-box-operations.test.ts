import assert from 'node:assert/strict';
import test from 'node:test';
import { isFailedDraftDeletionCandidate } from '../src/background/wxshop/listing/publication.ts';
import { deleteFailedDraft, toDraftBoxRow } from '../src/background/modules/draft-box-operations.ts';

test('草稿状态筛选区分审核中、拒绝和失效，只有状态 8 可勾选删除', () => {
  const draft = { productId: '123', title: '草稿', status: 0, headImgs: [] };
  for (const [editStatus, state] of [[1, 'pending'], [2, 'reviewing'], [3, 'rejected'], [8, 'failed']] as const) {
    const row = toDraftBoxRow({ ...draft, editStatus });
    assert.equal(row.state, state);
    assert.equal(row.deletable, editStatus === 8);
  }
  assert.equal(toDraftBoxRow({ ...draft, status: 5, editStatus: 8 }).deletable, false);
});

test('重新核对状态后才删除，已变化的草稿不会发出删除请求', async () => {
  const calls: string[] = [];
  const client = {
    isDeletableFailedDraft: async (id: string) => { calls.push(`read ${id}`); return id === '123'; },
    deleteProduct: async (id: string) => { calls.push(`delete ${id}`); return { errcode: 0, errmsg: '' }; },
  };
  assert.equal((await deleteFailedDraft(client, '456')).outcome, 'skipped');
  assert.equal((await deleteFailedDraft(client, '123')).outcome, 'deleted');
  assert.deepEqual(calls, ['read 456', 'read 123', 'delete 123']);
});

test('区分微信明确拒绝与删除请求结果不明', async () => {
  const isDeletableFailedDraft = async () => true;
  assert.equal((await deleteFailedDraft({
    isDeletableFailedDraft, deleteProduct: async () => ({ errcode: 123, errmsg: '拒绝' }),
  }, '1')).outcome, 'failed');
  assert.equal((await deleteFailedDraft({
    isDeletableFailedDraft, deleteProduct: async () => { throw new Error('网络中断'); },
  }, '1')).outcome, 'unconfirmed');
});

test('有正式商品版本、草稿丢失或草稿已更新时不允许删除', () => {
  const failedDraft = { status: 0, edit_status: 8 };
  assert.equal(isFailedDraftDeletionCandidate({ status: 5 }, failedDraft), false);
  assert.equal(isFailedDraftDeletionCandidate({ status: 0 }, failedDraft), false);
  assert.equal(isFailedDraftDeletionCandidate(undefined, undefined), false);
  assert.equal(isFailedDraftDeletionCandidate(undefined, { status: 0, edit_status: 2 }), false);
  assert.equal(isFailedDraftDeletionCandidate(undefined, failedDraft), true);
});

test('删除状态复核期间停止任务时不向微信发送删除请求', async () => {
  const controller = new AbortController();
  const result = await deleteFailedDraft({
    isDeletableFailedDraft: async () => {
      controller.abort();
      return true;
    },
    deleteProduct: async () => assert.fail('停止后不应发出删除请求'),
  }, '123', controller.signal);
  assert.equal(result.outcome, 'skipped');
});
