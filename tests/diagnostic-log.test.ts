import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import test from 'node:test';
import { extensionDb } from '../src/background/db/extension-db.ts';
import { createDiagnosticLogger } from '../src/background/logging/diagnostic-logger.ts';
import { createExternalApiError } from '../src/background/errors/external-error.ts';
import { listDiagnosticEntries } from '../src/background/logging/diagnostic-log-store.ts';

test('诊断日志可按任务关联和筛选，只保存允许的元数据', async t => {
  t.mock.method(console, 'info', () => {});
  t.mock.method(console, 'warn', () => {});
  const logger = createDiagnosticLogger({ domain: 'productCopy', component: 'catalog-sync' });
  const trace = { taskId: 'fixture-task', productId: 'taobao:1122' };
  try {
    await logger.info('开始上传', trace);
    await logger.warn('上传失败 https://example.test/?secret=private-value', {
      ...trace, status: 400, field: 'snapshot.sku.matrix.0.quantity', token: 'private-token',
      request: { cookie: 'private-cookie' }, error: new Error('private-error'),
    });
    const entries = await listDiagnosticEntries({ search: 'fixture-task' });
    assert.equal(entries.length, 2);
    const [failure] = await listDiagnosticEntries({ domain: 'productCopy', level: 'warn', search: '1122' });
    assert.equal(failure?.metadata.field, 'snapshot.sku.matrix.0.quantity');
    assert.equal(failure?.metadata.status, 400);
    assert.doesNotMatch(JSON.stringify(entries), /private-|example\.test/);
    await logger.warn('微信按链接传图失败', { copyId: 'taobao:1122', imageIndex: 38, imageCount: 50, role: 'detail' },
      createExternalApiError({ service: '微信小店', method: 'POST',
        path: '/shop/ec/basics/img/upload?access_token=private-token', stage: '上传商品图片' },
      10020254, '原图格式无效 urlrid:fixture-rid https://example.test/private-url'));
    const [uploadFailure] = await listDiagnosticEntries({ search: 'fixture-rid' });
    assert.equal(uploadFailure?.metadata.copyId, 'taobao:1122');
    assert.equal(uploadFailure?.metadata.imageIndex, 38);
    assert.equal(uploadFailure?.metadata.imageCount, 50);
    assert.equal(uploadFailure?.metadata.errorCode, 10020254);
    assert.equal(uploadFailure?.metadata.endpoint, '/shop/ec/basics/img/upload');
    assert.match(String(uploadFailure?.metadata.reason), /原图格式无效/);
    assert.doesNotMatch(JSON.stringify(uploadFailure), /private-|example\.test/);
    assert.deepEqual(await listDiagnosticEntries({ search: 'unrelated' }), []);
  } finally {
    await extensionDb.delete();
  }
});
