import assert from 'node:assert/strict';
import test from 'node:test';
import {
  uploadProductCopyToStore,
  type StoreDraftUploadDependencies,
} from '../src/background/services/product-copy-store-upload-service.ts';
import { getOrFetchWxCategoryProductRule } from '../src/background/services/wx-category-product-rule-cache-service.ts';
import { createWxDraftBoxProductFromCopyRecord } from '../src/background/services/product-copy-wx-draft-service.ts';
import type { WxShopListingClient } from '../src/background/wxshop/listing/types.ts';
import { sampleProductCopyRecord } from './product-copy-fixtures.ts';
import { defaultProductCopySettings } from '../src/background/store/product-copy-default-settings-repository.ts';

test('uploads a local product to the selected account with its defaults and reuses an in-flight request', async () => {
  let created = 0;
  const dependencies: StoreDraftUploadDependencies = {
    getAccounts: async () => [{ id: 'store-a' }],
    getCreatedProduct: async () => null,
    getDefaults: async accountId => ({ ...defaultProductCopySettings(accountId), expressTemplateId: '123' }),
    getCopyRecord: async () => sampleProductCopyRecord(),
    resolveCategory: async () => [['1', '2', '3']],
    createDraft: async input => {
      created++;
      assert.equal(input.accountId, 'store-a');
      assert.equal(input.expressTemplateId, '123');
      assert.deepEqual(input.catIds, ['1', '2', '3']);
      return { productId: '456' };
    },
  };
  const upload = () => uploadProductCopyToStore('taobao:100', 'store-a', dependencies);
  assert.deepEqual(await Promise.all([upload(), upload()]), [
    { status: 'created', productId: '456' },
    { status: 'created', productId: '456' },
  ]);
  assert.equal(created, 1);
});

test('skips an existing store draft and rejects accounts that are no longer bound', async () => {
  const unexpected = async (): Promise<never> => { throw new Error('Should not prepare or create a draft'); };
  const dependencies: StoreDraftUploadDependencies = {
    getAccounts: async () => [{ id: 'store-a' }],
    getCreatedProduct: async () => ({ productId: 'existing' }),
    getDefaults: unexpected,
    getCopyRecord: unexpected,
    resolveCategory: unexpected,
    createDraft: unexpected,
  };

  assert.deepEqual(await uploadProductCopyToStore('taobao:101', 'store-a', dependencies),
    { status: 'existing', productId: 'existing' });
  await assert.rejects(uploadProductCopyToStore('taobao:101', 'store-b', dependencies), /店铺已解绑/);
});


test('a category service error prevents any attempt to create a store draft', async () => {
  const product = sampleProductCopyRecord();
  const dependencies: StoreDraftUploadDependencies = {
    getAccounts: async () => [{ id: 'store-a' }],
    getCreatedProduct: async () => null,
    getCopyRecord: async () => product,
    resolveCategory: async () => { throw new Error('微信小店类目匹配失败'); },
    getDefaults: async () => assert.fail('Should stop at category resolution'),
    createDraft: async () => assert.fail('Should not create a draft'),
  };
  await assert.rejects(uploadProductCopyToStore(product.id, 'store-a', dependencies), /微信小店类目匹配失败/);
});

test('draft creation stops before image transfer when category rule retrieval fails', async () => {
  const product = sampleProductCopyRecord();
  const dependencies: StoreDraftUploadDependencies = {
    getAccounts: async () => [{ id: 'store-a' }],
    getCreatedProduct: async () => null,
    getDefaults: async accountId => defaultProductCopySettings(accountId),
    getCopyRecord: async () => product,
    resolveCategory: async () => [['1', '2', '3']],
    createDraft: input => createWxDraftBoxProductFromCopyRecord(input, {
      getCopyRecord: async () => product,
      getClient: async () => ({
        addProduct: async () => assert.fail('Missing category rules must prevent draft creation'),
      }) as unknown as WxShopListingClient,
      getCategoryProductRule: async catId => {
        assert.equal(catId, '3');
        throw new Error('微信类目发品规则请求失败');
      },
      downloadImage: async () => assert.fail('Missing category rules must prevent image download'),
      recordStarted: async () => {},
      recordFailed: async () => {},
    }),
  };

  await assert.rejects(uploadProductCopyToStore(product.id, 'store-a', dependencies), /微信类目发品规则请求失败/);
});

test('downloads only the missing category rule and reuses the cached result', async () => {
  const paths = [
    { catIds: ['1', '2', '3'], names: ['家居', '厨房用品', '保鲜袋'], path: '家居 / 厨房用品 / 保鲜袋', leaf: true as const },
    { catIds: ['2', '4', '5'], names: ['工业', '包装用品', '保鲜袋'], path: '工业 / 包装用品 / 保鲜袋', leaf: true as const },
  ];
  const downloads: string[] = [];
  const rule = { catId: '3', productAttrs: [], saleAttrs: [] };
  let cached: typeof rule | null = null;
  const resolveRule = () => getOrFetchWxCategoryProductRule('shop-a', paths[0].catIds, {
    getCachedRule: async () => cached,
    fetchRule: async (accountId, catId) => {
      downloads.push(`${accountId}:${catId}`);
      return rule;
    },
    loadCategoryPaths: async () => paths,
    saveCacheItem: async item => {
      assert.equal(item.path, paths[0].path);
      cached = { catId: item.catId, productAttrs: [], saleAttrs: [] };
      return item;
    },
  });
  assert.deepEqual(await resolveRule(), rule);
  assert.deepEqual(await resolveRule(), rule);
  assert.deepEqual(downloads, ['shop-a:3']);
});

test('tries a sibling category only when the first category has unsupported required attributes', async () => {
  const { MissingWxProductAttributesError } = await import('../src/background/services/product-copy-wx-attribute-ai-service.ts');
  const listing = sampleProductCopyRecord();
  const tried: string[] = [];
  const progress: string[] = [];
  const dependencies: StoreDraftUploadDependencies = {
    getAccounts: async () => [{ id: 'store-a' }],
    getCreatedProduct: async () => null,
    getCopyRecord: async () => listing,
    getDefaults: async accountId => defaultProductCopySettings(accountId),
    resolveCategory: async () => [['1', '2', '1706'], ['1', '2', '1708']],
    createDraft: async ({ catIds }) => {
      const leaf = catIds.at(-1)!;
      tried.push(leaf);
      if (leaf === '1706') throw new MissingWxProductAttributesError(leaf, ['功率（w）']);
      return { productId: '123' };
    },
  };
  assert.deepEqual(await uploadProductCopyToStore(listing.id, 'store-a', dependencies, message => progress.push(message)),
    { status: 'created', productId: '123' });
  assert.deepEqual(tried, ['1706', '1708']);
  assert.match(progress.join('\n'), /匹配微信类目[\s\S]*1706[\s\S]*功率[\s\S]*1708/);

  tried.length = 0;
  await assert.rejects(uploadProductCopyToStore(listing.id, 'store-a', {
    ...dependencies,
    createDraft: async ({ catIds }) => {
      tried.push(catIds.at(-1)!);
      throw new Error('微信创建请求超时');
    },
  }), /微信创建请求超时/);
  assert.deepEqual(tried, ['1706']);
});

test('emits detailed category conversion logs and passes structured conversion record to observer', async () => {
  const listing = sampleProductCopyRecord({
    title: '46件套扳手',
    category: { source: { id: '50020485', path: ['五金/工具'] } },
  });
  const progress: string[] = [];
  let capturedPath = '';
  let capturedLogId: number | undefined;
  const dependencies: StoreDraftUploadDependencies = {
    getAccounts: async () => [{ id: 'store-a' }],
    getCreatedProduct: async () => null,
    getCopyRecord: async () => listing,
    getDefaults: async accountId => defaultProductCopySettings(accountId),
    resolveCategory: async () => [['10000069', '10000070', '1706']],
    resolveCategoryDetail: async () => ({
      paths: [['10000069', '10000070', '1706'], ['10000069', '10000070', '1708']],
      conversion: {
        logId: 88,
        requestId: 'req-88',
        sourceCategory: '五金/工具',
        sourceCategoryId: '50020485',
        selectedLeafId: '1706',
        selectedCatIds: ['10000069', '10000070', '1706'],
        selectedPath: '家装建材 / 五金工具 / 工具组套',
        alternatives: [{ leafId: '1708', catIds: ['10000069', '10000070', '1708'], path: '家装建材 / 五金工具 / 手动工具' }],
        cacheHit: true,
        candidateCount: 0,
        candidates: [],
        model: 'wxshop',
        durationMs: 3,
        recordedAt: 1700000000000,
      },
    }),
    createDraft: async () => ({ productId: '999' }),
  };

  await uploadProductCopyToStore(
    listing.id,
    'store-a',
    dependencies,
    message => progress.push(message),
    undefined,
    undefined,
    record => {
      capturedPath = record.selectedPath;
      capturedLogId = record.logId;
    },
  );

  assert.equal(capturedPath, '家装建材 / 五金工具 / 工具组套');
  assert.equal(capturedLogId, 88);
  const joined = progress.join('\n');
  assert.match(joined, /类目转换结果：来源「五金\/工具 \(50020485\)」 → 微信「家装建材 \/ 五金工具 \/ 工具组套 \(1706\)」/);
  assert.match(joined, /备选类目：家装建材 \/ 五金工具 \/ 手动工具 \(1708\)/);
  assert.match(joined, /转换详情：命中服务端缓存，模型 wxshop，耗时 3ms，服务端记录 #88，requestId req-88/);
});

test('allows force recreating a draft when an existing created record already exists', async () => {
  const listing = sampleProductCopyRecord({ title: '重复测试商品' });
  let createdCalls = 0;
  const progress: string[] = [];
  const dependencies: StoreDraftUploadDependencies = {
    getAccounts: async () => [{ id: 'store-a' }],
    getCreatedProduct: async () => ({ productId: 'old-draft-1' }),
    getCopyRecord: async () => listing,
    getDefaults: async accountId => ({ ...defaultProductCopySettings(accountId), expressTemplateId: '123' }),
    resolveCategory: async () => [['1', '2', '3']],
    createDraft: async () => {
      createdCalls++;
      return { productId: 'new-draft-2' };
    },
  };

  assert.deepEqual(await uploadProductCopyToStore(listing.id, 'store-a', dependencies), {
    status: 'existing',
    productId: 'old-draft-1',
  });
  assert.equal(createdCalls, 0);

  const forced = await uploadProductCopyToStore(
    listing.id,
    'store-a',
    dependencies,
    message => progress.push(message),
    undefined,
    undefined,
    undefined,
    { force: true },
  );
  assert.deepEqual(forced, { status: 'created', productId: 'new-draft-2' });
  assert.equal(createdCalls, 1);
  assert.match(progress.join('\n'), /已有草稿记录 old-draft-1，本次将强制重新创建新草稿/);
});

test('forwards forceRefreshCache to category resolution and draft attribute resolution', async () => {
  const listing = sampleProductCopyRecord({ title: '强制刷新缓存测试商品' });
  let categoryForceRefresh = false;
  let draftForceRefresh = false;
  const progress: string[] = [];
  const dependencies: StoreDraftUploadDependencies = {
    getAccounts: async () => [{ id: 'store-a' }],
    getCreatedProduct: async () => null,
    getCopyRecord: async () => listing,
    getDefaults: async accountId => ({ ...defaultProductCopySettings(accountId), expressTemplateId: '123' }),
    resolveCategory: async () => [['1', '2', '3']],
    resolveCategoryDetail: async (_product, options) => {
      categoryForceRefresh = Boolean(options?.forceRefresh);
      return {
        paths: [['1', '2', '3']],
        conversion: {
          selectedLeafId: '3',
          selectedCatIds: ['1', '2', '3'],
          selectedPath: '五金 / 工具 / 扳手',
          alternatives: [],
          cacheHit: false,
          cacheSource: 'none',
          forcedRefresh: true,
          candidateCount: 1,
          candidates: [{ id: '3', path: '五金 / 工具 / 扳手' }],
          recordedAt: Date.now(),
        },
      };
    },
    createDraft: async (_input, _onProgress, _onTemplateResolved, uploadOptions) => {
      draftForceRefresh = Boolean(uploadOptions?.forceRefreshCache);
      return { productId: 'draft-fresh' };
    },
  };

  await uploadProductCopyToStore(
    listing.id,
    'store-a',
    dependencies,
    message => progress.push(message),
    undefined,
    undefined,
    undefined,
    { forceRefreshCache: true },
  );
  assert.equal(categoryForceRefresh, true);
  assert.equal(draftForceRefresh, true);
  assert.match(progress.join('\n'), /已跳过缓存强制重新推理/);
});

test('cloud upload uses the authorized cloud snapshot for category matching and draft creation', async () => {
  const cloudProduct = { ...sampleProductCopyRecord(), title: '云端版本' };
  const dependencies: StoreDraftUploadDependencies = {
    getAccounts: async () => [{ id: 'store-a' }],
    getCreatedProduct: async () => null,
    getDefaults: async accountId => defaultProductCopySettings(accountId),
    getCopyRecord: async () => assert.fail('Cloud upload must not read a local product snapshot'),
    resolveCategory: async listing => {
      assert.equal(listing, cloudProduct);
      return [['1', '2', '3']];
    },
    createDraft: async (_input, _progress, _template, options) => {
      assert.equal(options?.cloudProduct, cloudProduct);
      return { productId: '789' };
    },
  };
  const result = await uploadProductCopyToStore(cloudProduct.id, 'store-a', dependencies, undefined,
    undefined, undefined, undefined, { cloudProduct });
  assert.deepEqual(result, { status: 'created', productId: '789' });
});
