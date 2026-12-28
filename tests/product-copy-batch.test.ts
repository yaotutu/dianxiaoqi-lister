import assert from 'node:assert/strict';
import test from 'node:test';
import 'fake-indexeddb/auto';
import { extensionDb } from '../src/background/db/extension-db.ts';
import { updateProductCopyBatch } from '../src/background/services/product-copy-batch-service.ts';
import { LEGACY_COLLECTION_QUEUE_KEY, readProductCopyBatchPage } from '../src/background/store/product-copy-batch-repository.ts';
import { SKU_PRICE_ACCOUNT_WARNING } from '../src/shared/product-collection-fields.ts';

test('migrates the legacy queue, pages by original order and retries completed items with warnings', async t => {
  const first = 'https://item.taobao.com/item.htm?id=20';
  const second = 'https://detail.tmall.com/item.htm?id=10';
  const stored: Record<string, unknown> = {
    [LEGACY_COLLECTION_QUEUE_KEY]: {
      items: [
        { key: '20', url: first, status: 'completed', copyId: 'taobao:20', warning: SKU_PRICE_ACCOUNT_WARNING },
        { key: '10', url: second, status: 'completed', copyId: 'tmall:10' },
      ],
      intervalMinutes: 2, running: false, nextAt: Date.now() + 600_000,
    },
  };
  const events: unknown[] = [];
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'chrome');
  t.after(async () => {
    await extensionDb.delete();
    if (previous) Object.defineProperty(globalThis, 'chrome', previous);
    else Reflect.deleteProperty(globalThis, 'chrome');
  });
  Object.defineProperty(globalThis, 'chrome', { configurable: true, value: {
    storage: { local: {
      get: async () => structuredClone(stored),
      remove: async (key: string) => { delete stored[key]; },
    } },
    alarms: { clear: async () => true, create: async () => {} },
    runtime: { sendMessage: async (message: unknown) => { events.push(message); } },
  } });

  const migrated = await readProductCopyBatchPage(1);
  assert.equal(stored[LEGACY_COLLECTION_QUEUE_KEY], undefined);
  assert.deepEqual(migrated.items.map(item => item.key), ['20', '10']);
  assert.equal(migrated.hasWork, false);
  assert.equal('copyId' in migrated.items[0], false);

  await assert.rejects(updateProductCopyBatch({ action: 'add', links: `${first}\ninvalid`, intervalMinutes: 2 }), /第 2 个链接/u);
  assert.equal((await readProductCopyBatchPage(1)).total, 2);
  const additions = Array.from({ length: 10 }, (_, index) => first.replace('20', String(30 + index)));
  assert.equal(await updateProductCopyBatch({ action: 'add', links: [second, ...additions, additions[0]].join('\n'), intervalMinutes: 3 }), undefined);

  let reads = 0;
  const countRead = (row: unknown) => { reads++; return row; };
  extensionDb.productCopyBatchItems.hook('reading', countRead);
  const firstPage = await readProductCopyBatchPage(1);
  assert.equal(reads, 10);
  const secondPage = await readProductCopyBatchPage(2);
  assert.equal(reads, 12);
  extensionDb.productCopyBatchItems.hook('reading').unsubscribe(countRead);
  assert.deepEqual(firstPage.items.map(item => item.key), ['20', '10', '30', '31', '32', '33', '34', '35', '36', '37']);
  assert.deepEqual(secondPage.items.map(item => item.key), ['38', '39']);
  assert.equal(firstPage.total, 12);
  assert.equal(firstPage.hasWork, true);
  const reversed = await readProductCopyBatchPage(2, { field: 'position', direction: 'desc' });
  assert.deepEqual(reversed.items.map(item => item.key), ['10', '20']);
  assert.deepEqual(reversed.items.map(item => item.position), [1, 0]);
  const grouped = await readProductCopyBatchPage(1, { field: 'status', direction: 'asc' });
  assert.deepEqual(grouped.items.slice(0, 2).map(item => item.key), ['20', '10']);
  assert.equal(firstPage.intervalMinutes, 3);
  assert.equal((await readProductCopyBatchPage(100)).page, 2);

  await updateProductCopyBatch({ action: 'retry', key: '10' });
  assert.equal((await readProductCopyBatchPage(1)).items[1].status, 'completed');
  await updateProductCopyBatch({ action: 'retry', key: '20' });
  const retried = (await readProductCopyBatchPage(1)).items[0];
  assert.equal(retried.status, 'pending');
  assert.equal(retried.warning, undefined);
  assert.equal(events.length, 2);
  assert.deepEqual(events[0], { type: 'event', event: 'productCopy:batchChanged' });

  await updateProductCopyBatch({ action: 'resume' });
  assert.equal((await readProductCopyBatchPage(2)).running, true);
  await updateProductCopyBatch({ action: 'pause' });
  const paused = await readProductCopyBatchPage(2);
  assert.equal(paused.running, false);
  assert.equal(paused.total, 12);
  assert.ok(paused.items.every(item => item.status === 'pending'));
});
