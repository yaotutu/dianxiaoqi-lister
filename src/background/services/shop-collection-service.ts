import { collectRenderedShopShelf } from '../../content/taobao/adapters/shop-shelf-adapter.ts';
import { reserveTaobaoWorkPage } from '../taobao-workspace/work-tab-service.ts';
import { restoreProductCopySession } from './product-copy-session-service.ts';

type Lease = ReturnType<typeof reserveTaobaoWorkPage>;
type Result = Awaited<ReturnType<typeof collectRenderedShopShelf>>;
type Task = { id: string; origin: string; tabId: number; lease: Lease; reading: boolean; timer?: ReturnType<typeof setTimeout> };
let current: Task | undefined;
const MANUAL_WAIT_MS = 5 * 60_000;

function release(task: Task): void {
  clearTimeout(task.timer);
  if (current === task) current = undefined;
  task.lease.release();
}

export function finishShopCollection(taskId: string): void {
  if (current?.id !== taskId) return;
  if (current.reading) throw new Error('正在读取店铺，请等待本轮读取结束');
  release(current);
}

export function installShopCollectionCleanup(): void {
  chrome.tabs.onRemoved.addListener(tabId => {
    if (current?.tabId === tabId) release(current);
  });
}

async function read(task: Task): Promise<Result & { taskId: string }> {
  task.reading = true;
  clearTimeout(task.timer);
  try {
    const [entry] = await chrome.scripting.executeScript({ target: { tabId: task.tabId }, func: collectRenderedShopShelf, args: [task.origin] });
    if (!entry?.result) throw new Error('无法读取店铺页面');
    if (entry.result.reason === 'complete') release(task);
    else if (current === task) task.timer = setTimeout(() => release(task), MANUAL_WAIT_MS);
    return { ...entry.result, taskId: task.id };
  } catch (error) {
    release(task);
    throw error;
  } finally {
    task.reading = false;
  }
}

/** New tasks queue for the shared page. Only the current task may resume its own page. */
export async function collectShopLinks(command: { url: string } | { taskId: string }): Promise<Result & { taskId: string }> {
  if ('taskId' in command) {
    const task = current;
    if (!task || task.id !== command.taskId || task.reading) throw new Error('店铺任务已结束或正在读取，请重新提交或稍候');
    return read(task);
  }
  let url: URL;
  try { url = new URL(command.url); } catch { throw new Error('请输入有效的淘宝或天猫店铺地址'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.port ||
      !/^(shop\d+\.taobao\.com|[\w-]+\.tmall\.com)$/u.test(url.hostname) || url.hostname === 'detail.tmall.com') {
    throw new Error('请输入淘宝或天猫店铺 HTTPS 地址');
  }
  await restoreProductCopySession();
  const lease = reserveTaobaoWorkPage();
  try {
    const tab = await lease.open(url.href, true);
    if (tab.id === undefined) throw new Error('未能打开店铺工作页');
    current = { id: crypto.randomUUID(), origin: url.origin, tabId: tab.id, lease, reading: false };
    return await read(current);
  } catch (error) {
    lease.release();
    throw error;
  }
}
