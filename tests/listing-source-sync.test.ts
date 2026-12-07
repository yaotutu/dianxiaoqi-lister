import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import test from 'node:test';
import { extensionDb } from '../src/background/db/extension-db.ts';
import { markListingSourceDeleted, recordListingSource } from '../src/background/services/listing-source-sync.ts';
import { sampleProductCopyRecord } from './product-copy-fixtures.ts';

test('来源关联按店铺与微信商品 ID 保存，重复创建和删除保留来源', async () => {
  const source = sampleProductCopyRecord();
  const shops = ['wx1111111111111111', 'wx2222222222222222', 'wx3333333333333333'];
  const destination = { baseUrl: 'https://example.invalid', userId: 'usr_example' };
  for (const shop of shops) await recordListingSource(shop, '789', source, destination);
  await markListingSourceDeleted(shops[0]!, '789');
  await recordListingSource(shops[0]!, '789', source, destination);
  const rows = await extensionDb.listingSourceSync.toArray();
  assert.deepEqual(rows.map(row => row.state), ['deleted', 'created', 'created']);
  assert.ok(rows.every(row => row.sourceUrl === source.sourceUrl && row.destination?.userId === 'usr_example' && row.nextAt));
});
