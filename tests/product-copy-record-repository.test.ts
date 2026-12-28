import assert from 'node:assert/strict';
import test from 'node:test';
import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { EXTENSION_DB_NAME, extensionDb } from '../src/background/db/extension-db.ts';
import {
  getProductCopyRecord,
  listLocalProductPage,
  removeProductCopyRecord,
  saveProductCopyRecord,
} from '../src/background/store/product-copy-record-repository.ts';
import { getPublishingDraftStores, searchPublishingProducts } from '../src/background/services/product-copy-publishing-records.ts';
import { getLocalProductVersions } from '../src/background/store/local-product-detail.ts';
import {
  getProductCopyCreatedProduct,
  listProductCopyCreatedProducts,
  listCreatedProductsForCopy,
  saveProductCopyPublication,
  removeProductCopyCreatedProduct,
  saveProductCopyCreatedProduct,
} from '../src/background/store/product-copy-created-product-repository.ts';
import {
  getProductCopyDefaultSettings,
  saveProductCopyDefaultSettings,
} from '../src/background/store/product-copy-default-settings-repository.ts';
import type { ProductCopyRecord, ProductCopyDefaultSettingsPatch, WxProductDraftCreationResult } from '../src/shared/types.ts';
import { sampleProductCopyRecord } from './product-copy-fixtures.ts';

function sampleListing(patch: Partial<ProductCopyRecord> = {}): ProductCopyRecord {
  return sampleProductCopyRecord({ title: '适用kindle充电传输数据线', ...patch });
}

async function resetDb(): Promise<void> {
  await extensionDb.delete();
  await extensionDb.open();
}

test('product copy records are saved, listed newest first, overwritten by platform item id, and removable', async () => {
  assert.equal(extensionDb.name, 'dianxiaoqi-lister');
  await resetDb();

  const first = await saveProductCopyRecord(sampleListing({ title: '第一次采集' }));
  const overwritten = await saveProductCopyRecord(sampleListing({
    title: '第二次采集',
    collectedAt: 1700000005000,
    updatedAt: 1700000005000,
  }));
  await saveProductCopyRecord(sampleListing({
    id: 'taobao:222',
    identity: {
      url: 'https://item.taobao.com/item.htm?id=222',
      platform: 'taobao',
      itemId: '222',
    },
    title: '另一个商品',
    sourceUrl: 'https://item.taobao.com/item.htm?id=222',
    collectedAt: 1700000010000,
    updatedAt: 1700000010000,
  }));

  assert.equal(first.id, 'taobao:1010211244888');
  assert.equal(overwritten.id, first.id);

  const { items: listings } = await listLocalProductPage({ page: 1 });
  assert.deepEqual(listings.map(item => item.title), ['另一个商品', '第二次采集']);

  await removeProductCopyRecord('taobao:1010211244888');

  assert.deepEqual((await listLocalProductPage({ page: 1 })).items.map(item => item.id), ['taobao:222']);
});

test('product copy summaries omit the full collection snapshot', async () => {
  await resetDb();
  await saveProductCopyRecord(sampleListing({
    rawModel: { oversizedPageModel: 'kept only in IndexedDB' },
    title: '摘要商品',
  }));

  const summaries = await searchPublishingProducts('摘要');

  assert.deepEqual(summaries, [{
    copyId: 'taobao:1010211244888',
    title: '摘要商品',
  }]);
  assert.equal('rawModel' in summaries[0]!, false);
});

test('publishing search caps the candidate list while matching older products by ID or title', async () => {
  await resetDb();
  await extensionDb.productLibrarySummaries.bulkAdd(Array.from({ length: 35 }, (_, index) => ({
    id: `taobao:${1000 + index}`, title: index ? `商品 ${index}` : '早期 KEYBOARD 商品',
    updatedAt: index, collectedAt: index, missingFields: [],
  })));
  assert.equal((await searchPublishingProducts('商品')).length, 20);
  assert.deepEqual(await searchPublishingProducts('KEYboard'), [{ copyId: 'taobao:1000', title: '早期 KEYBOARD 商品' }]);
  assert.deepEqual(await searchPublishingProducts('TAOBAO:1000'), [{ copyId: 'taobao:1000', title: '早期 KEYBOARD 商品' }]);
});

test('migrates large local product snapshots and reads only one page of summaries', async () => {
  await extensionDb.delete();
  const previous = new Dexie(EXTENSION_DB_NAME);
  previous.version(10).stores({ productLibraryRecords: 'id, updatedAt' });
  await previous.open();
  const rawModel = { data: 'x'.repeat(5 * 1024 * 1024) };
  const records = Array.from({ length: 13 }, (_, index) => {
    const id = `taobao:${index}`;
    return { id, updatedAt: index, original: sampleListing({ id, title: `迁移商品 ${index}`, updatedAt: index, rawModel }) };
  });
  assert.ok(records.length * rawModel.data.length > 64 * 1024 * 1024);
  await previous.table('productLibraryRecords').bulkAdd(records);
  previous.close();
  await extensionDb.open();

  await saveProductCopyCreatedProduct({
    accountId: 'shop-1', copyId: 'taobao:12', productId: '1234', listing: 0, uploadedImageCount: 1,
  });
  const rejectFullRecord = () => { throw new Error('列表不得读取完整商品'); };
  extensionDb.productLibraryRecords.hook('reading', rejectFullRecord);
  try {
    const first = await listLocalProductPage({ page: 1 });
    const second = await listLocalProductPage({ page: 2 });
    assert.equal(first.total, 13);
    assert.equal(first.items.length, 10);
    assert.equal(first.items[0]?.id, 'taobao:12');
    assert.deepEqual(first.items[0]?.draftAccountIds, ['shop-1']);
    assert.ok(Buffer.byteLength(JSON.stringify(first)) < 12 * 1024);
    assert.deepEqual(second.items.map(row => row.id), ['taobao:2', 'taobao:1', 'taobao:0']);
    const byTitle = await listLocalProductPage({ page: 2, search: '迁移商品', sort: { field: 'title', direction: 'asc' } });
    assert.deepEqual(byTitle.items.map(row => row.id), ['taobao:7', 'taobao:8', 'taobao:9']);
    const searched = await listLocalProductPage({ page: 1, search: 'TAOBAO:12' });
    assert.equal(searched.libraryCount, 13);
    assert.deepEqual(searched.items.map(row => row.id), ['taobao:12']);
    assert.equal((await searchPublishingProducts('迁移商品')).length, 13);
  } finally {
    extensionDb.productLibraryRecords.hook('reading').unsubscribe(rejectFullRecord);
  }
  assert.equal((await getLocalProductVersions('taobao:12')).current.rawModel, undefined);
  assert.deepEqual((await getProductCopyRecord('taobao:12'))?.rawModel, rawModel);
});

test('created product records track completed product copies per account and copy id', async () => {
  await resetDb();

  const source = sampleListing();
  const result: WxProductDraftCreationResult = {
    accountId: 'account-1',
    copyId: source.id,
    productId: '987654321',
    createTime: '2026-06-01 12:00:00',
    listing: 0,
    uploadedImageCount: 5,
    skuReconciliation: { status: 'verified', expectedSkuCount: 1, actualSkuCount: 1, mismatches: [] },
  };

  await saveProductCopyCreatedProduct(result, source);
  const record = await getProductCopyCreatedProduct('account-1', source.id);

  assert.equal(record?.productId, '987654321');
  assert.equal(record?.skuVerified, true);
  assert.equal(record?.platform, 'taobao');
  assert.equal(record?.itemId, '1010211244888');
  assert.equal(record?.title, source.title);

  await saveProductCopyCreatedProduct({ ...result, accountId: 'account-2', productId: '222' }, source);
  const online = { state: 'online', status: 5, editStatus: 4 } as const;
  await saveProductCopyPublication('account-1', source.id, result.productId, online);
  await saveProductCopyPublication('account-2', source.id, result.productId, online);

  assert.deepEqual((await listProductCopyCreatedProducts('account-1')).map(item => [item.productId, item.publication]), [
    [result.productId, online],
  ]);
  assert.deepEqual((await listProductCopyCreatedProducts('account-2')).map(item => [item.productId, item.publication]), [
    ['222', undefined],
  ]);

  assert.deepEqual((await listCreatedProductsForCopy(source.id)).map(item => item.accountId).sort(), ['account-1', 'account-2']);

  await removeProductCopyCreatedProduct('account-1', source.id);

  assert.equal(await getProductCopyCreatedProduct('account-1', source.id), null);
});

test('product copy default settings are normalized and saved per account', async () => {
  await resetDb();

  const patch: ProductCopyDefaultSettingsPatch = {
    expressTemplateId: '977666108004',
    afterSaleAddressId: '123456',
    brandId: '2100000000',
    autoSourceBinding: true,
    pricing: {
      multiplier: 1.2,
      addAmountFen: 123,
      rounding: 'yuan',
    },
    content: {
      titlePrefix: '现货',
      titleSuffix: '包邮',
      mainImageSkipFirst: 1,
      mainImageSkipLast: 2,
      detailImageSkipFirst: 3,
      detailImageSkipLast: 4,
      maxDetailImages: 20,
    },
    sku: {
      defaultStockNum: 99,
      unifiedStockNum: 88,
      zeroStockReplacement: 66,
      minSkuPriceFen: 500,
    },
  };

  await saveProductCopyDefaultSettings('account-1', patch);
  const settings = await getProductCopyDefaultSettings('account-1');

  assert.equal(settings.accountId, 'account-1');
  assert.equal(settings.expressTemplateId, '977666108004');
  assert.equal(settings.autoSourceBinding, true);
  assert.deepEqual(settings.pricing, patch.pricing);
  assert.deepEqual(settings.content, patch.content);
  assert.deepEqual(settings.sku, patch.sku);

  const otherAccountSettings = await getProductCopyDefaultSettings('account-2');

  assert.equal(otherAccountSettings.accountId, 'account-2');
  assert.equal(otherAccountSettings.pricing.multiplier, 1.5);
  assert.equal(otherAccountSettings.autoSourceBinding, true);
});

test('flags source category gaps on save and when reading previously collected products', async () => {
  await resetDb();
  const listing = sampleListing({ category: { source: { rootId: '100' } }, missingFields: [] });
  const saved = await saveProductCopyRecord(listing);
  assert.ok(saved.missingFields.includes('sourceCategory'));

  await extensionDb.productLibraryRecords.put({ id: saved.id, updatedAt: saved.updatedAt, original: { ...saved, category: { source: { id: '200' } }, missingFields: [] } });
  const old = (await getProductCopyRecord(saved.id))!;
  assert.ok(old.missingFields.includes('sourceCategoryPath'));
  assert.ok(!old.missingFields.includes('sourceCategory'));
});

test('records publishing attempts before completion and keeps failures alongside prior drafts', async () => {
  const { getPublishingRecord, runDraftPublishingAttempt, listPublishingRecords } = await import('../src/background/services/product-copy-publishing-records.ts');
  await resetDb();
  const record = await saveProductCopyRecord(sampleListing());
  const input = { accountId: 'shop-1', copyId: record.id };
  await assert.rejects(runDraftPublishingAttempt(input, async progress => {
    progress('正在匹配微信类目');
    assert.equal((await listPublishingRecords({ page: 1, accountId: input.accountId })).items[0].status, 'running');
    throw new Error('模型请求超时');
  }), /模型请求超时/);
  await runDraftPublishingAttempt(input, async (_progress, captureTemplate) => {
    captureTemplate({ priceMultiplier: 1.5, expressTemplateId: '88' });
    return { productId: '12345' };
  });
  const { items: records } = await listPublishingRecords({ page: 1, accountId: input.accountId });
  assert.deepEqual(new Set(records.map(row => row.status)), new Set(['failed', 'created']));
  const failed = await getPublishingRecord(records.find(row => row.status === 'failed')!.id);
  const created = await getPublishingRecord(records.find(row => row.status === 'created')!.id);
  assert.ok(failed?.events.some(event => event.message === '正在匹配微信类目'));
  assert.equal(created?.productId, '12345');
  assert.equal(created?.sourceUrl, record.sourceUrl);
  assert.deepEqual(created?.template, { priceMultiplier: 1.5, expressTemplateId: '88' });
});

test('continues a legacy draft timeline through publication and deletion', async () => {
  const { getPublishingRecord, listPublishingRecords, recordPublishingChange } = await import('../src/background/services/product-copy-publishing-records.ts');
  await resetDb();
  const source = sampleListing();
  const draft = await saveProductCopyCreatedProduct({
    accountId: 'shop-1', copyId: source.id, productId: '12345', listing: 0, uploadedImageCount: 3,
  }, source);
  const query = { page: 1, accountId: 'shop-1', copyId: source.id };
  const [legacy] = (await listPublishingRecords(query)).items;
  assert.equal((await getPublishingRecord(legacy.id))?.draft?.productId, draft.productId);
  const publication = { state: 'reviewing', status: 0, editStatus: 2 } as const;
  await saveProductCopyPublication(draft.accountId, draft.copyId, draft.productId, publication);
  assert.equal((await listPublishingRecords(query)).items[0].publicationState, 'reviewing');
  await recordPublishingChange(draft, '提交审核完成', { publication });
  const active = await listPublishingRecords(query);
  assert.equal(active.total, 1);
  assert.equal(active.items[0].publicationState, 'reviewing');
  assert.equal((await getPublishingRecord(active.items[0].id))?.draft?.productId, draft.productId);
  await removeProductCopyCreatedProduct(draft.accountId, draft.copyId);
  await recordPublishingChange(draft, '已删除草稿', { deleted: true });
  const [row] = (await listPublishingRecords(query)).items;
  const deleted = await getPublishingRecord(row.id);
  assert.equal(deleted?.status, 'deleted');
  assert.equal(deleted?.draft, undefined);
  assert.equal(deleted?.sourceUrl, source.sourceUrl);
  assert.equal(deleted?.events.length, 3);
});

test('upgrades old history and reads only one indexed page even when details exceed 64 MiB', async () => {
  const { getPublishingRecord, listPublishingRecords } = await import('../src/background/services/product-copy-publishing-records.ts');
  await extensionDb.delete();
  const previous = new Dexie(EXTENSION_DB_NAME);
  previous.version(9).stores({
    productPublishingAttempts: 'id, accountId, copyId, productId, updatedAt',
    productCopyCreatedProducts: 'id, accountId, copyId, productId, updatedAt',
  });
  await previous.open();
  const message = 'x'.repeat(5 * 1024 * 1024);
  const attempts = Array.from({ length: 14 }, (_, index) => ({
    id: String(index), accountId: 'shop-1', copyId: 'taobao:111', title: '商品',
    status: index === 13 ? 'existing' as const : 'failed' as const,
    createdAt: index, updatedAt: index, events: [{ timestamp: index, message }],
  }));
  assert.ok(attempts.length * message.length > 64 * 1024 * 1024);
  await previous.table('productPublishingAttempts').bulkAdd([...attempts, {
    id: 'old-running', accountId: 'shop-2', copyId: 'taobao:222', title: '旧任务', status: 'running',
    createdAt: 0, updatedAt: 0, events: [],
  }]);
  await previous.table('productCopyCreatedProducts').add({
    id: 'shop-2:taobao:333', accountId: 'shop-2', copyId: 'taobao:333', title: '旧草稿', productId: '999',
    createdAt: 0, updatedAt: 0, sourceUrl: '',
  });
  previous.close();
  await extensionDb.open();

  let reads = 0;
  const countRead = (row: unknown) => { reads++; return row; };
  const rejectDetail = () => { throw new Error('分页不得读取明细表'); };
  extensionDb.productPublishingSummaries.hook('reading', countRead);
  extensionDb.productPublishingAttempts.hook('reading', rejectDetail);
  extensionDb.productCopyCreatedProducts.hook('reading', rejectDetail);
  const first = await listPublishingRecords({ page: 1 });
  assert.equal(reads, 12);
  const second = await listPublishingRecords({ page: 2, accountId: 'shop-1', copyId: 'taobao:111', status: 'failed' });
  assert.equal(reads, 13);
  assert.equal(first.total, 16);
  assert.equal(first.items.length, 12);
  assert.equal(first.items[0].id, '13');
  assert.ok(Buffer.byteLength(JSON.stringify(first)) < 16 * 1024);
  assert.equal(second.total, 13);
  assert.deepEqual(second.items.map(row => row.id), ['0']);
  const oldest = await listPublishingRecords({ page: 2, accountId: 'shop-1', status: 'failed', sort: { field: 'createdAt', direction: 'asc' } });
  assert.deepEqual(oldest.items.map(row => row.id), ['12']);
  const interrupted = await listPublishingRecords({ page: 1, accountId: 'shop-2', status: 'interrupted' });
  assert.equal(interrupted.items[0]?.id, 'old-running');
  assert.deepEqual(await searchPublishingProducts('商品', 'shop-1'), [{ copyId: 'taobao:111', title: '商品' }]);
  assert.deepEqual(await searchPublishingProducts('商品', 'shop-2'), []);
  assert.deepEqual(await getPublishingDraftStores(['taobao:111', 'taobao:222', 'taobao:111']), {
    'taobao:111': ['shop-1'], 'taobao:222': [],
  });
  extensionDb.productPublishingSummaries.hook('reading').unsubscribe(countRead);
  extensionDb.productPublishingAttempts.hook('reading').unsubscribe(rejectDetail);
  extensionDb.productCopyCreatedProducts.hook('reading').unsubscribe(rejectDetail);
  assert.equal((await getPublishingRecord('13'))?.events[0].message.length, message.length);
  assert.equal((await getPublishingRecord('legacy:shop-2:taobao:333:999'))?.draft?.productId, '999');
});

test('updates only the two template fields for the selected shop', async () => {
  const { saveProductPublishingTemplate } = await import('../src/background/store/product-copy-default-settings-repository.ts');
  await resetDb();
  await saveProductCopyDefaultSettings('shop-a', {
    afterSaleAddressId: '88',
    pricing: { multiplier: 1.5, addAmountFen: 25, rounding: 'cent' },
  });
  await saveProductPublishingTemplate('shop-a', { priceMultiplier: 1.8, expressTemplateId: '123' });
  const settings = await getProductCopyDefaultSettings('shop-a');
  assert.equal(settings.expressTemplateId, '123');
  assert.equal(settings.afterSaleAddressId, '88');
  assert.deepEqual(settings.pricing, { multiplier: 1.8, addAmountFen: 25, rounding: 'cent' });
  assert.equal((await getProductCopyDefaultSettings('shop-b')).pricing.multiplier, 1.5);
});

test('publishing requires a bound store freight template and explicit current selection', async () => {
  const { requireProductPublishingTemplate } = await import('../src/background/store/product-copy-default-settings-repository.ts');
  await resetDb();
  await assert.rejects(requireProductPublishingTemplate('shop-a'), /店铺管理.*绑定/);
  await saveProductCopyDefaultSettings('shop-a', { expressTemplateId: '123' });
  await assert.rejects(requireProductPublishingTemplate('shop-a'), /请选择上架模板/);
  await assert.rejects(requireProductPublishingTemplate('shop-a', { expressTemplateId: '456', priceMultiplier: 1.5 }), /已变更/);
  assert.equal((await requireProductPublishingTemplate('shop-a', { expressTemplateId: '123', priceMultiplier: 1.5 })).expressTemplateId, '123');
});

test('keeps the bound freight template name when editing the shop price multiplier', async () => {
  const { bindProductPublishingFreightTemplate, saveProductPublishingTemplate } = await import('../src/background/store/product-copy-default-settings-repository.ts');
  await resetDb();
  await bindProductPublishingFreightTemplate('shop-a', '123', '  全国包邮 ');
  await saveProductPublishingTemplate('shop-a', { priceMultiplier: 1.8 });
  const saved = await getProductCopyDefaultSettings('shop-a');
  assert.equal(saved.expressTemplateId, '123');
  assert.equal(saved.expressTemplateName, '全国包邮');
});

test('normalizes global publishing templates and validates selected template against global list', async () => {
  const { normalizePublishingTemplates } = await import('../src/shared/settings.ts');
  const { requireProductPublishingTemplate } = await import('../src/background/store/product-copy-default-settings-repository.ts');

  const fallback = normalizePublishingTemplates([]);
  assert.equal(fallback.length, 1);
  assert.equal(fallback[0]?.isDefault, true);
  assert.equal(fallback[0]?.name, '默认模板');

  const normalized = normalizePublishingTemplates([
    { id: 't1', name: '  高利润 ', priceMultiplier: 2.2, isDefault: false, updatedAt: 1 },
    { id: 't1', name: '重复ID应被过滤', priceMultiplier: 3, isDefault: true, updatedAt: 2 },
    { id: 't2', name: '引流', priceMultiplier: 1.2, isDefault: true, updatedAt: 3 },
    { id: 't3', name: '主推', priceMultiplier: 1.6, isDefault: true, updatedAt: 4 },
  ]);
  assert.equal(normalized.length, 3);
  assert.equal(normalized.filter(item => item.isDefault).length, 1);
  assert.equal(normalized[1]?.isDefault, true);

  await resetDb();
  await saveProductCopyDefaultSettings('shop-a', { expressTemplateId: '123', pricing: { multiplier: 1.5, addAmountFen: 0, rounding: 'cent' } });
  const resolved = await requireProductPublishingTemplate(
    'shop-a',
    { id: 't1', name: '高利润', expressTemplateId: '123', priceMultiplier: 2.2 },
    normalized,
  );
  assert.equal(resolved.pricing.multiplier, 2.2);

  await assert.rejects(
    requireProductPublishingTemplate(
      'shop-a',
      { id: 't1', name: '高利润', expressTemplateId: '123', priceMultiplier: 1.9 },
      normalized,
    ),
    /已变更/,
  );
});

test('retains previously read fields on a partial capture and removes deleted SKUs on a complete capture', async () => {
  await resetDb();
  const first = await saveProductCopyRecord(sampleListing());
  const [white, black] = first.sku.matrix;
  const partial = await saveProductCopyRecord(sampleListing({
    collectedAt: first.collectedAt + 1,
    images: { ...first.images, detail: first.images.detail.slice(1) },
    sku: { ...first.sku, matrix: [{ ...white, priceMoney: undefined, priceText: '' }] },
  }));
  assert.deepEqual(partial.images.detail, first.images.detail.slice(1));
  assert.deepEqual(partial.sku.matrix.map(sku => sku.priceMoney), [312, 420]);
  assert.ok(partial.diagnostics.warnings.some(warning => warning.includes('SKU') && warning.includes('沿用上次')));
  const complete = await saveProductCopyRecord(sampleListing({
    collectedAt: first.collectedAt + 2,
    sku: { ...first.sku, matrix: [{ ...black, quantity: -1, priceMoney: 0 }] },
    diagnostics: { ...first.diagnostics, skuRosterRead: true },
  }));
  assert.deepEqual(complete.sku.matrix.map(sku => [sku.skuId, sku.quantity, sku.priceMoney]), [[black.skuId, -1, 0]]);
});


test('stores only the original and current edit and preserves them when collecting again', async () => {
  await resetDb();
  const { editLocalProduct } = await import('../src/background/store/product-copy-record-repository.ts');
  const original = await saveProductCopyRecord(sampleListing());
  await editLocalProduct(original.id, original.updatedAt, { ...original, title: '第一次编辑' });
  const first = await getLocalProductVersions(original.id);
  await assert.rejects(editLocalProduct(original.id, original.updatedAt, original), /商品已更新/);
  await editLocalProduct(original.id, first.current.updatedAt, { ...first.current, title: '最终编辑版' });
  await saveProductCopyRecord(sampleListing({ title: '重新采集', collectedAt: original.collectedAt + 1 }));
  const versions = await getLocalProductVersions(original.id);
  assert.equal(versions.original?.title, original.title);
  assert.equal(versions.current.title, '最终编辑版');
  assert.equal((await listLocalProductPage({ page: 1, search: '最终编辑' })).items[0]?.title, '最终编辑版');
  assert.equal(await extensionDb.productLibraryRecords.count(), 1);
});
