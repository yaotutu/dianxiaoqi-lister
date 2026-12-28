import assert from 'node:assert/strict';
import test from 'node:test';
import 'fake-indexeddb/auto';
import { extensionDb } from '../src/background/db/extension-db.ts';
import {
  flushPublishedProducts, getPublishedProductBackfillStatus, getPublishedProductStatuses,
  startPublishedProductBackfill, trackPublishedProduct,
} from '../src/background/services/published-product-sync.ts';
import { updateAccountWorkspace } from '../src/background/store/workspace-repository.ts';
import type { ProductCopyPublication } from '../src/shared/types.ts';

const baseUrl = 'https://wishop.example.test';
const shopAppId = 'wx1234567890123456';
const accountId = 'shop-one';
const userId = 'user-one';
const destination = { baseUrl, userId };

async function setup() {
  await extensionDb.delete();
  await extensionDb.open();
  await setCloudUser(userId);
  await extensionDb.accounts.put({
    id: accountId, appId: shopAppId, name: '店铺', config: { appId: shopAppId, appSecret: 'mock' },
    createdAt: 1, updatedAt: 1, backupDestination: destination,
  });
}

async function setCloudUser(id: string) {
  await updateAccountWorkspace('__app_settings__', workspace => {
    workspace.appSettings.wishopServer = { baseUrl, userId: id, token: 'mock' };
  });
}

function publication(state: 'online' | 'offline', title = '微信小店正式商品'): ProductCopyPublication {
  return { state: state === 'online' ? 'online' : 'unknown', status: state === 'online' ? 5 : 11, editStatus: null,
    publishedProduct: { state, title } };
}

test('正式上线才进入上传，云端失败保留观测和货源，切换账号期间不发送待传记录', async () => {
  await setup();
  try {
    const productId = '100001';
    await extensionDb.listingSourceSync.put({
      ...{ shopAppId, productId, destination }, platform: 'taobao', sourceItemId: '765',
      sourceUrl: 'https://item.taobao.com/item.htm?id=765&tracking=unused', state: 'created', createdAt: 1, attempts: 0,
    });
    await trackPublishedProduct(accountId, productId);
    await extensionDb.publishedProductTasks.toCollection().modify({ nextAt: 1 });
    let current: ProductCopyPublication = { state: 'approved', status: 0, editStatus: 4 };
    let queries = 0;
    let attempts = 0;
    const deps: NonNullable<Parameters<typeof flushPublishedProducts>[0]> = {
      getClient: async () => ({
        getPublication: async () => { queries++; return current; },
        getPublishedProducts: async () => ({ productIds: [productId], nextKey: '', hasMore: false }),
      }),
      request: async (url, init) => {
        attempts++;
        assert.equal(String(url), baseUrl + '/v1/listing-sources/published');
        const body = JSON.parse(String(init?.body));
        assert.equal(body.title, '微信小店正式商品');
        assert.equal(body.state, 'online');
        assert.equal(body.source.sourceUrl, 'https://item.taobao.com/item.htm?id=765');
        if (attempts === 1) throw new Error('服务端无法连接');
        return Response.json({ saved: true, hasSource: true });
      },
    };
    await flushPublishedProducts(deps);
    assert.equal(attempts, 0);
    current = publication('online');
    await extensionDb.publishedProductTasks.toCollection().modify({ nextAt: 1 });
    await flushPublishedProducts(deps);
    assert.deepEqual(await getPublishedProductStatuses([{ accountId, productId }]), [
      { phase: 'pending', state: 'online', issue: '云端暂不可用，将自动补传。' },
    ]);
    await extensionDb.publishedProductTasks.toCollection().modify({ nextAt: 1 });
    await setCloudUser('user-two');
    await flushPublishedProducts(deps);
    assert.equal(attempts, 1);
    await setCloudUser(userId);
    await startPublishedProductBackfill(accountId);
    await flushPublishedProducts(deps);
    assert.equal(queries, 2);
    assert.equal(attempts, 2);
    assert.deepEqual(await getPublishedProductStatuses([{ accountId, productId }]), [
      { phase: 'synced', state: 'online', issue: undefined },
    ]);
  } finally {
    await extensionDb.delete();
  }
});

test('历史补传延续分页游标，按本店微信商品 ID 使用旧货源，支持下架商品和缺货源商品', async () => {
  await setup();
  try {
    await extensionDb.productPublishingAttempts.bulkPut([
      { id: 'old', accountId, productId: '100010', copyId: 'taobao:123', title: '采集标题',
        sourceUrl: 'https://item.taobao.com/item.htm?id=123', status: 'created', events: [], createdAt: 1, updatedAt: 1 },
      { id: 'other', accountId: 'other-store', productId: '100011', copyId: 'taobao:456', title: '另一家店',
        sourceUrl: 'https://item.taobao.com/item.htm?id=456', status: 'created', events: [], createdAt: 1, updatedAt: 1 },
    ]);
    const calls: string[] = [];
    const submitted: Array<{ productId: string; state: string; source?: { sourceItemId: string } }> = [];
    const deps: NonNullable<Parameters<typeof flushPublishedProducts>[0]> = {
      getClient: async () => ({
        getPublication: async id => publication(id === '100012' ? 'offline' : 'online'),
        getPublishedProducts: async (state, cursor) => {
          calls.push(state + ':' + cursor);
          if (state === 'online' && !cursor) return { productIds: ['100010'], nextKey: 'next', hasMore: true };
          return { productIds: [state === 'online' ? '100011' : '100012'], nextKey: '', hasMore: false };
        },
      }),
      request: async (_url, init) => {
        const body = JSON.parse(String(init?.body));
        submitted.push(body);
        return Response.json({ saved: true, hasSource: Boolean(body.source) });
      },
    };
    await startPublishedProductBackfill(accountId);
    for (let turn = 0; turn < 3; turn++) await flushPublishedProducts(deps);
    assert.deepEqual(calls, ['online:', 'online:next', 'offline:']);
    assert.deepEqual(submitted.map(row => [row.productId, row.state, row.source?.sourceItemId]), [
      ['100010', 'online', '123'], ['100011', 'online', undefined], ['100012', 'offline', undefined],
    ]);
    assert.deepEqual(await getPublishedProductBackfillStatus(accountId), {
      scanning: false, issue: undefined, checked: 3, synced: 1, missingSource: 2, pending: 0, failed: 0, unpublished: 0,
    });
  } finally {
    await extensionDb.delete();
  }
});
