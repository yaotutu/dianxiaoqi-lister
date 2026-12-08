import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import test from 'node:test';
import { extensionDb } from '../src/background/db/extension-db.ts';
import { createDiagnosticLogger } from '../src/background/logging/diagnostic-logger.ts';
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
    assert.deepEqual(await listDiagnosticEntries({ search: 'unrelated' }), []);
  } finally {
    await extensionDb.delete();
  }
});
