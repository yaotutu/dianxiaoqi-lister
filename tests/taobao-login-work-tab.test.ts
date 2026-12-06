import assert from 'node:assert/strict';
import test from 'node:test';
import { requireTaobaoLoggedIn } from '../src/background/taobao-login/taobao-login-service.ts';
import { reserveTaobaoWorkPage, runTaobaoWorkTask, restoreTaobaoTaskWorkTab } from '../src/background/taobao-workspace/work-tab-service.ts';

const openTaobaoWorkTab = (url: string) => runTaobaoWorkTask(lease => lease.open(url));

test('login probe navigates once and reports a browser error separately from logged-out', async t => {
  let updates = 0;
  let creates = 0;
  let existing = true;
  const restore = Object.getOwnPropertyDescriptor(globalThis, 'chrome');
  t.after(() => {
    if (restore) Object.defineProperty(globalThis, 'chrome', restore);
    else Reflect.deleteProperty(globalThis, 'chrome');
  });
  Object.defineProperty(globalThis, 'chrome', { configurable: true, value: { storage: { session: { get: async () => ({}) } }, tabs: {
    query: async () => existing ? [{ id: 7 }] : [],
    update: async () => {
      updates++;
      throw new Error('Browser rejected navigation');
    },
    create: async () => { creates++; return { id: 8 }; },
  } } });
  restoreTaobaoTaskWorkTab(7);
  await assert.rejects(requireTaobaoLoggedIn(), (error: Error) => {
    assert.match(error.message, /淘宝工作页导航失败.*Browser rejected navigation/u);
    assert.doesNotMatch(error.message, /taobao-login-required/u);
    return true;
  });
  assert.equal(updates, 1);
  assert.equal(creates, 0);

  let queries = 0;
  chrome.tabs.query = async () => ++queries === 1 ? [{ id: 7 }] : [];
  existing = false;
  const reopened = await openTaobaoWorkTab('https://item.taobao.com/item.htm?id=10');
  assert.equal(reopened.id, 8);
  assert.equal(creates, 1);

  // 模拟扩展重载，内存 ID 失效，但 Chrome 仍保留原来的标签组。
  restoreTaobaoTaskWorkTab(999);
  chrome.tabGroups = { TAB_GROUP_ID_NONE: -1, query: async () => [{ id: 15 }], update: async () => {} };
  chrome.tabs.query = async () => [{ id: 8, groupId: 15, url: 'https://item.taobao.com/item.htm?id=10' }];
  chrome.tabs.update = async (id: number) => ({ id, groupId: 15 });
  const tabs = await Promise.all([
    openTaobaoWorkTab('https://item.taobao.com/item.htm?id=11'),
    openTaobaoWorkTab('https://item.taobao.com/item.htm?id=12'),
  ]);
  // A completed navigation does not release ownership while its executor is running.
  const first = reserveTaobaoWorkPage();
  const navigations: string[] = [];
  chrome.tabs.update = async (id, options) => {
    navigations.push(options.url ?? '');
    return { id, groupId: 15 };
  };
  await first.open('https://item.taobao.com/item.htm?id=20');
  const shop = runTaobaoWorkTask(async lease => {
    await lease.open('https://shop123.taobao.com/');
    throw new Error('test executor failure');
  });
  const last = openTaobaoWorkTab('https://item.taobao.com/item.htm?id=21');
  await Promise.resolve();
  assert.deepEqual(navigations, ['https://item.taobao.com/item.htm?id=20']);
  first.release();
  await assert.rejects(shop, /test executor failure/u);
  assert.equal((await last).id, 8);
  assert.deepEqual(navigations, ['https://item.taobao.com/item.htm?id=20', 'https://shop123.taobao.com/', 'https://item.taobao.com/item.htm?id=21']);
  assert.deepEqual(tabs.map(tab => tab.id), [8, 8]);
  assert.equal(creates, 1);
});
