import assert from 'node:assert/strict';
import test from 'node:test';
import { collectRenderedShopShelf } from '../src/content/taobao/adapters/shop-shelf-adapter.ts';

test('shop shelf deduplicates canonical product links and stops at explicit end or verification', async t => {
  const origin = 'https://shop123.taobao.com';
  const body = { innerText: '' };
  let footer = '没有更多商品';
  const shelf = {
    // A product title can contain the same text; only the shelf footer is authoritative.
    textContent: '没有更多商品',
    querySelector: () => ({ textContent: footer }),
    querySelectorAll: (selector: string) => selector.startsWith('a.') ? [
      { href: 'https://item.taobao.com/item.htm?id=42&spm=tracking' },
      { href: 'https://item.taobao.com/item.htm?id=42' },
      { href: 'https://example.com/item.htm?id=7' },
    ] : [],
  };
  for (const [key, value] of Object.entries({ location: { origin }, document: { body, querySelector: () => shelf } })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    t.after(() => previous ? Object.defineProperty(globalThis, key, previous) : Reflect.deleteProperty(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, value });
  }
  assert.deepEqual(await collectRenderedShopShelf(origin), { links: ['https://item.taobao.com/item.htm?id=42'], reason: 'complete' });
  footer = '加载中';
  const clock = t.mock.method(Date, 'now');
  let tick = 0;
  clock.mock.mockImplementation(() => [0, 0, 0, 0, 31_000][tick++] ?? 31_000);
  assert.deepEqual(await collectRenderedShopShelf(origin), { links: ['https://item.taobao.com/item.htm?id=42'], reason: 'loading_stalled' });
  clock.mock.restore();
  body.innerText = '请完成安全验证';
  assert.deepEqual(await collectRenderedShopShelf(origin), { links: [], reason: 'verification' });
});
