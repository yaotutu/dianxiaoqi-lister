import assert from 'node:assert/strict';
import test from 'node:test';
import { extensionApi } from '../src/shared/extension-api.ts';
import {
  discardCollectionSnapshot, stageCollectionSnapshot, takeCollectionSnapshot,
} from '../src/background/services/collection-snapshot-transfer.ts';
import { sampleProductCopyRecord } from './product-copy-fixtures.ts';

test('small and large snapshots use bounded transport and return only a receipt', async t => {
  const owner = 'top-level product document';
  const largeModel = 'x'.repeat(65 * 1024 * 1024) + '价格';
  const small = sampleProductCopyRecord();
  const receipt = { id: small.id, title: small.title, missingFields: [], skuPriceMissingCount: 1 };
  let stages = 0;
  let finished = 0;
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'chrome');
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'chrome', previous);
    else Reflect.deleteProperty(globalThis, 'chrome');
  });
  Object.defineProperty(globalThis, 'chrome', { configurable: true, value: { runtime: {
    async sendMessage(message: { channel: string; args: unknown[] }) {
      const wire = JSON.stringify(message);
      assert.ok(Buffer.byteLength(wire) < 2 * 1024 * 1024);
      const { channel, args } = JSON.parse(wire);
      if (channel === 'productCopy:stageSnapshot') {
        stages++;
        stageCollectionSnapshot(owner, args[0]);
        return { ok: true };
      }
      if (channel === 'productCopy:discardSnapshot') {
        discardCollectionSnapshot(owner, args[0]);
        return { ok: true };
      }
      const reference = channel === 'productCopy:complete' ? args[1] : args[0];
      const snapshot = takeCollectionSnapshot(owner, reference);
      if (channel === 'productCopy:complete') {
        assert.equal(args[0], 'session');
        assert.equal(snapshot.rawModel, largeModel);
      } else {
        assert.equal(channel, 'productCopy:saveCurrentPage');
        assert.equal(snapshot.identity.itemId, small.identity.itemId);
      }
      finished++;
      return { ok: true, result: receipt };
    },
  } } });

  assert.deepEqual(await extensionApi.productCopy.saveCurrentPage(small), receipt);
  assert.equal(stages, 0);
  assert.deepEqual(await extensionApi.productCopy.complete('session', { ...small, rawModel: largeModel }), receipt);
  assert.ok(stages > 1);
  assert.equal(finished, 2);
});

test('incomplete, foreign and already consumed snapshot references are rejected', () => {
  const text = JSON.stringify(sampleProductCopyRecord());
  const id = crypto.randomUUID();
  const reference = { transferId: id };
  stageCollectionSnapshot('document A', { id, offset: 0, length: text.length, text: text.slice(0, 6) });
  assert.throws(() => takeCollectionSnapshot('document A', reference), /未完成/);
  assert.throws(() => stageCollectionSnapshot('document B', {
    id, offset: 6, length: text.length, text: text.slice(6),
  }), /中断/);
  stageCollectionSnapshot('document A', { id, offset: 6, length: text.length, text: text.slice(6) });
  assert.throws(() => takeCollectionSnapshot('document B', reference), /未完成/);
  assert.equal(takeCollectionSnapshot('document A', reference).title, sampleProductCopyRecord().title);
  assert.throws(() => takeCollectionSnapshot('document A', reference), /未完成/);
});
