#!/usr/bin/env node
// Standalone probe: use Chrome's rendered shelf, not private endpoint replay.
import { setTimeout as delay } from 'node:timers/promises';

const url = new URL(process.argv[2] ?? '');
if (url.protocol !== 'https:' || !/^(?:shop\d+\.taobao\.com|[\w-]+\.tmall\.com)$/u.test(url.hostname)) {
  throw new Error('请输入淘宝或天猫店铺 HTTPS 地址');
}
url.search = '';
url.hash = '';
const base = 'http://127.0.0.1:10086';
const session = 'shop-list-research';
async function call(action, args) {
  const response = await fetch(`${base}/command`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, args, session }), signal: AbortSignal.timeout(20_000),
  });
  const reply = await response.json();
  if (!reply.ok) throw new Error(reply.error?.message ?? action);
  return reply.data;
}

// Scope to the observed shelf so rankings, recommendations, and navigation are excluded.
function observe(advance) {
  const shelf = document.querySelector('[class*="shopProductShelfArea"]');
  const tail = shelf?.innerText.trim().split('\n').slice(-3).join('\n') ?? '';
  const blocked = /(?:^|\.)login\.taobao\.com$/u.test(location.hostname) ||
    /请完成安全验证|访问受限|拖动滑块/u.test(document.body?.innerText ?? '');
  const ended = /^(?:没有更多了?|已加载全部商品|到底了)[！!。]?$/mu.test(tail);
  const links = [];
  for (const card of shelf?.querySelectorAll('a.shop-item-card[href]') ?? []) {
    const item = new URL(card.href);
    const id = item.searchParams.get('id');
    if (['item.taobao.com', 'detail.tmall.com'].includes(item.hostname) && /^\d+$/u.test(id ?? '')) {
      links.push([id, `https://${item.hostname}/item.htm?id=${id}`]);
    }
  }
  if (advance && shelf && links.length && !blocked && !ended) {
    window.scrollBy(0, Math.max(200, Math.floor(innerHeight * 0.8)));
  }
  const atBottom = document.scrollingElement.scrollHeight - scrollY - innerHeight <= 3;
  return { links, blocked, ended, atBottom, loading: /加载中/u.test(tail) };
}

const status = await (await fetch(`${base}/status`, { signal: AbortSignal.timeout(5000) })).json();
if (!status.extension_connected) throw new Error('Kimi WebBridge 尚未连接 Chrome');
// An existing tab may already have a rendered shelf; do not reload it.
const existingTabId = process.argv[3];
if (existingTabId && !/^\d+$/u.test(existingTabId)) throw new Error('无效的标签页 ID');
const tab = existingTabId
  ? await call('attach_tab', { tabId: Number(existingTabId) })
  : await call('navigate', { url: url.href, newTab: true, group_title: '店铺采集调研' });
if (new URL(tab.url).origin !== url.origin) throw new Error('标签页与指定店铺不匹配');
const found = new Map();
let reason = 'time_limit';
let lastGrowth = Date.now();
const deadline = Date.now() + 90_000;
try {
  while (Date.now() < deadline) {
    const { value } = await call('evaluate', { tabId: tab.tabId, code: `(${observe.toString()})(true)` });
    if (value.blocked) { reason = 'verification_required'; break; }
    const previous = found.size;
    for (const [id, link] of value.links) found.set(id, link);
    if (found.size > previous) {
      lastGrowth = Date.now();
      console.error(`已找到 ${found.size} 条商品链接`);
    }
    if (value.ended && found.size) { reason = 'explicit_end'; break; }
    if (Date.now() - lastGrowth >= 30_000 && (!found.size || value.atBottom)) {
      reason = !found.size ? 'no_shelf_items' : value.loading ? 'loading_stalled' : 'no_confirmed_end';
      break;
    }
    await delay(1600);
  }
} catch (error) {
  reason = 'browser_read_failed';
  console.error(error.message);
}
console.log(JSON.stringify({ shop: url.href, complete: reason === 'explicit_end', reason, count: found.size, links: [...found.values()] }, null, 2));
if (reason === 'explicit_end' && status.capabilities?.tab_lifecycle === 1 && tab.workId) {
  await call('finish_browser_work', { workId: tab.workId }).catch(error => console.error(error.message));
}
if (reason !== 'explicit_end') process.exitCode = 2;
