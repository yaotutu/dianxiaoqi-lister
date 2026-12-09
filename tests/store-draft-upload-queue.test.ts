import assert from 'node:assert/strict';
import test from 'node:test';
import { runStoreDraftQueue } from '../src/pages/product-library/store-draft-upload-queue.ts';

test('starts different shops first and leaves undispatched jobs queued when stopped', async () => {
  const started: string[] = [];
  const complete = new Map<string, () => void>();
  let stopped = false;
  const queue = runStoreDraftQueue(['a1', 'a2', 'a3', 'b1', 'b2', 'c1'], {
    concurrency: 3, perStore: 2, storeId: task => task[0]!, shouldStop: () => stopped,
    run: task => new Promise<void>(resolve => { started.push(task); complete.set(task, resolve); }),
  });
  await Promise.resolve();
  assert.deepEqual(started, ['a1', 'b1', 'c1']);
  stopped = true;
  for (const finish of complete.values()) finish();
  assert.deepEqual((await queue).pending, ['a2', 'a3', 'b2']);
});

test('limits jobs per shop and continues other shops after a shop is paused', async () => {
  const started: string[] = [];
  const queue = runStoreDraftQueue(['a1', 'a2', 'a3', 'b1', 'b2'], {
    concurrency: 4, perStore: 2, storeId: task => task[0]!, shouldStop: () => false,
    run: async task => {
      started.push(task);
      if (task === 'a1') return 'pause-store';
    },
  });
  const result = await queue;
  assert.deepEqual(started, ['a1', 'b1', 'a2', 'b2']);
  assert.deepEqual(result.pending, ['a3']);
  assert.deepEqual([...result.pausedStores], ['a']);
});
