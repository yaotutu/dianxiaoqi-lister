import assert from 'node:assert/strict';
import test from 'node:test';
import 'fake-indexeddb/auto';
import {
  resolveWishopAttributes,
  resolveWishopCategory,
  resolveWishopCategoryDetail,
  testWishopServerConnection,
} from '../src/background/services/wishop-category-client.ts';
import { requestWishop } from '../src/background/services/wishop-transport.ts';
import { DEFAULT_APP_SETTINGS, normalizeWishopServerSettings, type AppSettings } from '../src/shared/settings.ts';
import {
  getWishopServerOriginPattern,
  normalizeWishopServerBaseUrl,
  WISHOP_SERVER_ORIGIN,
} from '../src/shared/wishop-server.ts';
import { sampleProductCopyRecord } from './product-copy-fixtures.ts';

function mockSettings(baseUrl = 'http://127.0.0.1:3430', token = 'test-token'): () => Promise<AppSettings> {
  return async () => ({
    ...DEFAULT_APP_SETTINGS,
    wishopServer: { baseUrl, userId: 'usr_abc123', token },
  });
}

test('sends collected source category and product facts to Wishop new route with Bearer token', async () => {
  const product = sampleProductCopyRecord({
    title: '46件套棘轮扳手',
    category: { source: { id: '50020485', path: ['五金/工具'] } },
  });
  const catIds = await resolveWishopCategory(product, {
    getSettings: mockSettings('https://wishop.internal:3430/', 'secret-alice'),
    fetch: async (url, init) => {
      assert.equal(url, 'https://wishop.internal:3430/v1/wx/category/resolve');
      assert.ok(init);
      assert.equal(init.method, 'POST');
      const headers = init.headers as Record<string, string>;
      assert.equal(headers.Authorization, 'Bearer secret-alice');
      const body = JSON.parse(String(init.body));
      assert.equal(body.sourceCategory, '五金/工具');
      assert.equal(body.sourceCategoryId, '50020485');
      assert.match(body.description, /46件套棘轮扳手/);
      return Response.json({
        catIds: ['10000069', '10000070', '1706'],
        alternatives: [{ catIds: ['10000069', '10000070', '1708'] }],
      });
    },
  });
  assert.deepEqual(catIds, [['10000069', '10000070', '1706'], ['10000069', '10000070', '1708']]);
});

test('matches from product facts when only a root category was collected', async () => {
  const product = sampleProductCopyRecord({ title: '手动套筒扳手', category: { source: { rootId: '50020485' } } });
  const paths = await resolveWishopCategory(product, {
    getSettings: mockSettings(),
    fetch: async (url, init) => {
      assert.equal(url, 'http://127.0.0.1:3430/v1/wx/category/resolve');
      const body = JSON.parse(String(init?.body));
      assert.equal(body.sourceCategory, undefined);
      assert.equal(body.sourceCategoryId, undefined);
      assert.match(body.description, /手动套筒扳手/);
      return Response.json({ catIds: ['10000069', '10000070', '1708'] });
    },
  });
  assert.deepEqual(paths, [['10000069', '10000070', '1708']]);
});

test('parses unified server error body and requestId on attribute failures', async () => {
  await assert.rejects(
    () => resolveWishopAttributes({
      categoryRule: { catId: '1706', requiredProductAttrs: [{ name: '材质' }] },
      product: { title: '扳手' },
    }, {
      getSettings: mockSettings('http://10.0.0.8:3430', 'bad-token'),
      fetch: async (url, init) => {
        assert.equal(url, 'http://10.0.0.8:3430/v1/wx/category/attributes');
        const headers = init?.headers as Record<string, string>;
        assert.equal(headers.Authorization, 'Bearer bad-token');
        return Response.json(
          { error: { code: 'UNAUTHORIZED', message: '服务令牌无效' }, requestId: 'req-401' },
          { status: 401 },
        );
      },
    }),
    /服务令牌无效 \[req-401\]/,
  );
});

test('connection test requires an explicit matching pair and sends only the Bearer token', async () => {
  const input = { baseUrl: 'http://10.0.0.8:3430/', userId: 'usr_abc123', token: 'provided-token' };
  const fetcher: typeof fetch = async (url, init) => {
    assert.equal(url, 'http://10.0.0.8:3430/v1/system/ping');
    assert.deepEqual(init?.headers, { Authorization: 'Bearer provided-token' });
    assert.equal(init?.redirect, 'error');
    return Response.json({
      ok: true,
      user: { id: 'usr_abc123', name: 'alice' },
      client: 'alice',
      ready: { db: true, catalog: true, llm: true },
    });
  };
  const result = await testWishopServerConnection(input, { fetch: fetcher });
  assert.equal(result.user.id, input.userId);
  await assert.rejects(testWishopServerConnection({ ...input, userId: 'another-user' }, { fetch: fetcher }), /不匹配/);
  await assert.rejects(testWishopServerConnection({ ...input, token: '' }, {
    fetch: async () => assert.fail('不应发送旧令牌'),
    getSettings: mockSettings(),
  }), /同时填写/);
});

test('an old token-only configuration normalizes to an unconfigured account', () => {
  assert.deepEqual(normalizeWishopServerSettings({ baseUrl: 'https://wishop.internal', token: 'old-token' }), {
    baseUrl: 'https://wishop.internal', userId: '', token: '',
  });
});

test('uses server-side attribute completion without reading the extension AI settings', async () => {
  const { generateRuleDrivenWxProductAttributes } = await import('../src/background/services/product-copy-wx-attribute-ai-service.ts');
  const product = sampleProductCopyRecord();
  const result = await generateRuleDrivenWxProductAttributes({
    copyId: product.id,
    listing: product,
    categoryRule: {
      catId: '1706',
      productAttrs: [{ name: '材质', type: 'select_one', values: ['钢'], required: true, appendAllowed: false }],
      saleAttrs: [],
    },
  }, {
    getSettings: async () => assert.fail('Should use server-side model configuration'),
    resolveAttributes: async input => {
      assert.equal(input.categoryRule.catId, '1706');
      return { attrs: [{ attrKey: '材质', attrValue: '钢' }] };
    },
  });
  assert.deepEqual(result.attrs, [{ attrKey: '材质', attrValue: '钢' }]);
});

test('builds Chrome match patterns without port numbers for optional host permissions', () => {
  assert.equal(WISHOP_SERVER_ORIGIN, 'http://47.94.52.234:12331');
  assert.equal(normalizeWishopServerBaseUrl(''), 'http://47.94.52.234:12331');
  assert.equal(getWishopServerOriginPattern(WISHOP_SERVER_ORIGIN), 'http://47.94.52.234/*');
  assert.equal(getWishopServerOriginPattern('http://192.168.1.10:3430/api'), 'http://192.168.1.10/*');
  assert.equal(getWishopServerOriginPattern('https://wishop.internal:8443'), 'https://wishop.internal/*');
});

test('resolveWishopCategoryDetail preserves full server conversion details', async () => {
  const product = sampleProductCopyRecord({
    title: '46件套棘轮扳手',
    category: { source: { id: '50020485', path: ['五金/工具'] } },
  });
  const detail = await resolveWishopCategoryDetail(product, {
    getSettings: mockSettings(),
    fetch: async (_url, init) => {
      const sent = JSON.parse(String(init?.body));
      assert.equal(sent.title, '46件套棘轮扳手');
      assert.equal(sent.forceRefresh, true);
      return Response.json({
        catIds: ['10000069', '10000070', '1706'],
        names: ['家装建材', '五金工具', '工具组套'],
        path: '家装建材 / 五金工具 / 工具组套',
        alternatives: [{ catIds: ['10000069', '10000070', '1708'], path: '家装建材 / 五金工具 / 手动工具' }],
        conversion: {
          logId: 42,
          requestId: 'req-conv-42',
          sourceCategory: '五金/工具',
          sourceCategoryId: '50020485',
          selectedLeafId: '1706',
          selectedPath: '家装建材 / 五金工具 / 工具组套',
          alternatives: [{ leafId: '1708', catIds: ['10000069', '10000070', '1708'], path: '家装建材 / 五金工具 / 手动工具' }],
          cacheHit: false,
          cacheSource: 'none',
          forcedRefresh: true,
          candidateCount: 2,
          candidates: [
            { id: '1706', path: '家装建材 / 五金工具 / 工具组套' },
            { id: '1708', path: '家装建材 / 五金工具 / 手动工具' },
          ],
          model: 'wxshop',
          durationMs: 320,
          recordedAt: 1700000000000,
        },
      });
    },
  }, { forceRefresh: true });
  assert.equal(detail.conversion.logId, 42);
  assert.equal(detail.conversion.cacheSource, 'none');
  assert.equal(detail.conversion.forcedRefresh, true);
  assert.equal(detail.conversion.selectedPath, '家装建材 / 五金工具 / 工具组套');
  assert.equal(detail.conversion.candidates.length, 2);
});

test('settings persist only verified credentials and retain the previous pair on failure', async () => {
  const { getAppSettings, updateAppSettings } = await import('../src/background/store/settings-repository.ts');
  const baseUrl = 'https://wishop.internal';
  const saved = { baseUrl, userId: 'usr_abc123', token: 'verified-token' };
  const fetcher: typeof fetch = async () => Response.json({
    ok: true,
    user: { id: saved.userId, name: 'alice' },
    ready: { db: true, catalog: true, llm: true },
  });

  await updateAppSettings({ wishopServer: saved }, { fetch: fetcher });
  await assert.rejects(updateAppSettings({ wishopServer: { ...saved, userId: 'another-user' } }, { fetch: fetcher }), /不匹配/);
  assert.deepEqual((await getAppSettings()).wishopServer, saved);
  await updateAppSettings({ wishopServer: { baseUrl, userId: '', token: '' } });
  assert.deepEqual((await getAppSettings()).wishopServer, { baseUrl, userId: '', token: '' });
});

test('category matching preserves timeout and network failure causes', async () => {
  const product = sampleProductCopyRecord({ title: '测试商品' });
  await assert.rejects(() => resolveWishopCategory(product, {
    getSettings: mockSettings(),
    fetch: async () => { throw new DOMException('Timed out', 'TimeoutError'); },
  }), /微信小店类目匹配超时.*265 秒/);
  await assert.rejects(() => resolveWishopCategory(product, {
    getSettings: mockSettings(),
    fetch: async () => { throw new Error('网络请求失败'); },
  }), /微信小店类目匹配请求失败.*网络请求失败/);
});

test('cloud transport preserves the structured HTTP error from the encrypted entry point', async context => {
  const body = { error: { code: 'PAYLOAD_TOO_LARGE', message: '请求体超过大小限制' }, requestId: 'req-transport-413' };
  context.mock.method(globalThis, 'fetch', async (url: URL) => {
    assert.equal(url.pathname, '/transport/v1');
    return Response.json(body, { status: 413, headers: { 'X-Request-Id': body.requestId } });
  });
  const response = await requestWishop('http://127.0.0.1:3430/v1/wx/category/resolve', {
    method: 'POST', headers: { Authorization: 'Bearer test-token' }, body: '{}',
  });
  assert.equal(response.status, 413);
  assert.deepEqual(await response.json(), body);
  await assert.rejects(() => resolveWishopCategory(sampleProductCopyRecord({ title: '测试商品' }), {
    getSettings: mockSettings(),
    fetch: requestWishop,
  }), /微信小店类目匹配失败：请求体超过大小限制.*req-transport-413/);
});
