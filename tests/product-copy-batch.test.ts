import assert from 'node:assert/strict';
import test from 'node:test';
import { readProductCopyBatch, updateProductCopyBatch } from '../src/background/services/product-copy-batch-service.ts';

test('batch admission validates all links and preserves first-seen order across submissions', async t => {
  const stored: Record<string, unknown> = {};
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'chrome');
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'chrome', previous);
    else Reflect.deleteProperty(globalThis, 'chrome');
  });
  Object.defineProperty(globalThis, 'chrome', { configurable: true, value: {
    storage: { local: {
      get: async () => structuredClone(stored),
      set: async (values: Record<string, unknown>) => Object.assign(stored, structuredClone(values)),
    } },
    alarms: { clear: async () => true },
  } });
  const first = 'https://item.taobao.com/item.htm?id=20';
  const second = 'https://detail.tmall.com/item.htm?id=10';
  await assert.rejects(updateProductCopyBatch({ action: 'add', links: `${first}\ninvalid`, intervalMinutes: 2 }), /第 2 个链接/u);
  assert.deepEqual((await readProductCopyBatch()).items, []);
  await updateProductCopyBatch({ action: 'add', links: `${first}\n${second}\n${first}&spm=test`, intervalMinutes: 2 });
  const result = await updateProductCopyBatch({ action: 'add', links: `${second}\n${first.replace('20', '30')}`, intervalMinutes: 3 });
  assert.deepEqual(result.items.map(item => item.key), ['20', '10', '30']);
  assert.ok(result.items.every(item => item.status === 'pending'));
  assert.equal(result.running, false);
  assert.equal(result.intervalMinutes, 3);
});
