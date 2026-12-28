import assert from 'node:assert/strict';
import test from 'node:test';
import { resolvePublicationStatus, runPublicationAction } from '../src/background/wxshop/listing/publication.ts';

const draft = { status: 0, edit_status: 1 };

test('审核通过与正式上线是不同状态，审核不通过保留微信备注', () => {
  assert.equal(resolvePublicationStatus(undefined, draft).state, 'draft');
  assert.equal(resolvePublicationStatus(undefined, { status: 0, edit_status: 4 }).state, 'approved');
  assert.equal(resolvePublicationStatus(undefined, { status: 5, edit_status: 4 }).state, 'approved');
  assert.equal(resolvePublicationStatus({ status: 5 }, { status: 5, edit_status: 4 }).state, 'online');
  assert.equal(resolvePublicationStatus(undefined, { status: 0, edit_status: 3 }, '类目不匹配').auditRemark, '类目不匹配');
  assert.equal(resolvePublicationStatus(undefined, undefined).state, 'unknown');
});

test('只有用户请求提审且平台仍为未提审草稿才会写入', async () => {
  let current = resolvePublicationStatus(undefined, draft);
  const submissions: string[] = [];
  const client = {
    getPublication: async () => current,
    submitProductAudit: async (id: string) => { submissions.push(id); return { errcode: 0, errmsg: '' }; },
  };
  assert.equal((await runPublicationAction(client, '123', 'check')).state, 'draft');
  assert.deepEqual(submissions, []);
  assert.equal((await runPublicationAction(client, '123', 'submit')).state, 'reviewing');
  for (const edit_status of [2, 3, 4, 7, 72, 73]) {
    current = resolvePublicationStatus(undefined, { status: 0, edit_status });
    assert.equal((await runPublicationAction(client, '123', 'submit')).state, current.state);
  }
  current = resolvePublicationStatus({ status: 5 }, { status: 5, edit_status: 4 });
  assert.equal((await runPublicationAction(client, '123', 'submit')).state, 'online');
  assert.deepEqual(submissions, ['123']);
});

test('平台拒绝时不把申请当作审核中', async () => {
  await assert.rejects(runPublicationAction({
    getPublication: async () => resolvePublicationStatus(undefined, draft),
    submitProductAudit: async () => ({ errcode: 10020038, errmsg: '缺少 SKU' }),
  }, '123', 'submit'), /10020038/);
});

test('正式商品取微信线上标题，未上架的草稿不能生成已发布商品', () => {
  assert.equal(resolvePublicationStatus(undefined, { status: 5, edit_status: 4 }).publishedProduct, undefined);
  assert.deepEqual(resolvePublicationStatus({ title: ' 微信正式标题 ', status: 5 }, { status: 0, edit_status: 2 }).publishedProduct,
    { title: '微信正式标题', state: 'online' });
  assert.deepEqual(resolvePublicationStatus({ title: '历史标题', status: 14 }, undefined).publishedProduct,
    { title: '历史标题', state: 'offline' });
});
