import type { TaobaoWorkspaceRole } from '../../shared/types';

const TAOBAO_TASK_HOME_URL = 'https://buyertrade.taobao.com/trade/itemlist/list_bought_items.htm';
const TAOBAO_SHIPPING_HOME_URL = 'https://www.taobao.com/';

const TASK_GROUP_TITLE = '店小七上货 · 商品采集';
const workspaceTabIds: Partial<Record<TaobaoWorkspaceRole, number>> = {};

/** 后台从 Chrome 会话存储恢复任务时，继续复用原工作页。 */
export function restoreTaobaoTaskWorkTab(tabId: number): void {
  workspaceTabIds['background-task'] = tabId;
}

async function getExistingWorkTab(role: TaobaoWorkspaceRole): Promise<chrome.tabs.Tab | null> {
  const tabId = workspaceTabIds[role];
  if (tabId === undefined) return null;
  const tabs = await chrome.tabs.query({});
  const tab = tabs.find(item => item.id === tabId);
  if (tab) return tab;
  workspaceTabIds[role] = undefined;
  return null;
}

/** 扩展重载后内存里的 ID 会丢失，Chrome 标签组仍在。只认带原标记的单标签淘宝组。 */
async function recoverGroupedTaskTab(): Promise<chrome.tabs.Tab | undefined> {
  if (!chrome.tabGroups) return undefined;
  try {
    const groups = await chrome.tabGroups.query({ title: TASK_GROUP_TITLE, color: 'blue' });
    const tabs = await chrome.tabs.query({});
    for (const group of groups) {
      const members = tabs.filter(tab => tab.groupId === group.id);
      const tab = members[0];
      if (members.length === 1 && tab?.id !== undefined && tab.url &&
          /^https?:\/\/(?:[\w-]+\.)*(?:taobao|tmall)\.com\//u.test(tab.url)) return tab;
    }
  } catch {
    // 读取标签组失败时继续走正常的打开工作页流程。
  }
  return undefined;
}

/** 给扩展的淘宝任务页加可见标记。已有分组由用户管理，分组失败也不耽误采集。 */
async function markTaskTab(tab: chrome.tabs.Tab): Promise<void> {
  if (tab.id === undefined || !chrome.tabGroups || tab.groupId !== chrome.tabGroups.TAB_GROUP_ID_NONE) return;
  try {
    const groupId = await chrome.tabs.group({ tabIds: tab.id });
    await chrome.tabGroups.update(groupId, { title: TASK_GROUP_TITLE, color: 'blue' });
  } catch {
    // 标签页可能刚被关闭，或浏览器不支持分组。标记是辅助功能。
  }
}

async function openWorkspaceTab(role: TaobaoWorkspaceRole, url: string, active: boolean): Promise<chrome.tabs.Tab> {
  const existing = await getExistingWorkTab(role) ?? (role === 'background-task' ? await recoverGroupedTaskTab() : undefined);
  if (existing?.id !== undefined) {
    let tab: chrome.tabs.Tab | undefined;
    try {
      tab = await chrome.tabs.update(existing.id, { url, active });
    } catch (error) {
      // 工作页可能在查询之后被关闭。只有确认已消失才重建，保留其他导航错误。
      if ((await chrome.tabs.query({})).some(item => item.id === existing.id)) throw error;
    }
    if (tab) {
      workspaceTabIds[role] = tab.id;
      if (active && tab.windowId !== undefined) await chrome.windows.update(tab.windowId, { focused: true });
      if (role === 'background-task') await markTaskTab(tab);
      return tab;
    }
  }
  const tab = await chrome.tabs.create({ url, active });
  workspaceTabIds[role] = tab.id;
  if (role === 'background-task') await markTaskTab(tab);
  return tab;
}

export async function openTaobaoShippingWorkTab(url: string): Promise<chrome.tabs.Tab> {
  return openWorkspaceTab('shipping', url, true);
}

export async function ensureTaobaoShippingWorkTab(): Promise<chrome.tabs.Tab> {
  return openWorkspaceTab('shipping', TAOBAO_SHIPPING_HOME_URL, false);
}

/** One FIFO lease covers navigation and execution, not just the navigation call. */
let taskTail = Promise.resolve();
let pendingTasks = 0;

export function hasTaobaoWorkTasks(): boolean {
  return pendingTasks > 0;
}

export function reserveTaobaoWorkPage() {
  pendingTasks++;
  const ready = taskTail;
  let finish!: () => void;
  const finished = new Promise<void>(resolve => { finish = resolve; });
  taskTail = ready.then(() => finished);
  let released = false;
  return {
    ready,
    async open(url = TAOBAO_TASK_HOME_URL, active = false) {
      await ready;
      if (released) throw new Error('工作页任务已结束');
      return openWorkspaceTab('background-task', url, active);
    },
    release() {
      if (released) return;
      released = true;
      pendingTasks--;
      finish();
    },
  };
}

export async function runTaobaoWorkTask<T>(execute: (lease: ReturnType<typeof reserveTaobaoWorkPage>) => Promise<T>): Promise<T> {
  const lease = reserveTaobaoWorkPage();
  try {
    await lease.ready;
    return await execute(lease);
  } finally {
    lease.release();
  }
}

export async function activateTaobaoWorkTab(): Promise<void> {
  const tab = await getExistingWorkTab('background-task');
  if (!tab?.id) return;
  await chrome.tabs.update(tab.id, { active: true });
  if (tab.windowId !== undefined) {
    await chrome.windows.update(tab.windowId, { focused: true });
  }
}

export function isTaobaoWorkTab(tabId: number): boolean {
  return workspaceTabIds.shipping === tabId || workspaceTabIds['background-task'] === tabId;
}

export function getTaobaoWorkspaceRoleByTabId(tabId: number): TaobaoWorkspaceRole | null {
  if (workspaceTabIds.shipping === tabId) return 'shipping';
  if (workspaceTabIds['background-task'] === tabId) return 'background-task';
  return null;
}

export function installTaobaoWorkTabCleanup(): void {
  chrome.tabs.onRemoved.addListener((tabId) => {
    if (workspaceTabIds.shipping === tabId) workspaceTabIds.shipping = undefined;
    if (workspaceTabIds['background-task'] === tabId) workspaceTabIds['background-task'] = undefined;
  });
}
