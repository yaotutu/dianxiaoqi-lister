import assert from 'node:assert/strict';
import test from 'node:test';
import { attributeFingerprint, categoryFingerprint, getProductCopyCategoryReuse, rememberCreatedDraft } from '../src/background/services/product-copy-reuse-service.ts';
import { readProductResult } from '../src/background/store/product-copy-reuse-repository.ts';
import type { CreatePreparedWxDraftBoxProductInput } from '../src/shared/types.ts';
import { sampleProductCopyRecord } from './product-copy-fixtures.ts';

test('same product reuses confirmed values and other products only inherit the category', async t => {
  const data = new Map<string, unknown>();
  const originalChrome = Object.getOwnPropertyDescriptor(globalThis, 'chrome');
  t.after(() => {
    if (originalChrome) Object.defineProperty(globalThis, 'chrome', originalChrome);
    else Reflect.deleteProperty(globalThis, 'chrome');
  });
  Object.defineProperty(globalThis, 'chrome', { configurable: true, value: { storage: { local: {
    get: async (keys: string[]) => Object.fromEntries(keys.map(key => [key, data.get(key)])),
    set: async (items: Record<string, unknown>) => {
      for (const [key, value] of Object.entries(items)) data.set(key, value);
    },
  } } } });
  const listing = sampleProductCopyRecord();
  const rule = { catId: '2', productAttrs: [], saleAttrs: [] };
  const input = {
    copyId: listing.id,
    reuseSnapshot: {
      categoryFingerprint: await categoryFingerprint(listing),
      attributeFingerprint: await attributeFingerprint(listing, rule),
    },
    request: { cats_v2: [{ cat_id: '1' }, { cat_id: '2' }], attrs: [{ attr_key: '材质', attr_value: '棉' }] },
  } as CreatePreparedWxDraftBoxProductInput;
  await rememberCreatedDraft(input, async () => listing);
  assert.deepEqual(await getProductCopyCategoryReuse(listing.id, async () => listing), {
    productCatIds: ['1', '2'], mappedCatIds: ['1', '2'],
  });
  assert.deepEqual((await readProductResult(listing.id))?.attrs, [{ attrKey: '材质', attrValue: '棉' }]);
  assert.deepEqual(await getProductCopyCategoryReuse('taobao:other', async () => listing), {
    productCatIds: undefined, mappedCatIds: ['1', '2'],
  });
  const changed = { ...listing, title: '商品资料已变' };
  assert.equal((await getProductCopyCategoryReuse(listing.id, async () => changed)).productCatIds, undefined);
  assert.notEqual(await attributeFingerprint(listing, { ...rule, catId: '3' }), input.reuseSnapshot?.attributeFingerprint);

  input.request.cats_v2 = [{ cat_id: '1' }, { cat_id: '3' }];
  await rememberCreatedDraft(input, async () => listing);
  assert.deepEqual((await getProductCopyCategoryReuse(listing.id, async () => listing)).mappedCatIds, ['1', '2']);
  await rememberCreatedDraft({ ...input, updateCategoryMapping: true }, async () => listing);
  assert.deepEqual((await getProductCopyCategoryReuse(listing.id, async () => listing)).mappedCatIds, ['1', '3']);
});
