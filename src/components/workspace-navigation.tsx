import type { ReactNode } from 'react';
import {
  BellOutlined,
  DatabaseOutlined,
  FileSearchOutlined,
  LinkOutlined,
  RocketOutlined,
  SettingOutlined,
  ShopOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons';
import type { DashboardModuleType } from '../stores/dashboard-ui-preferences-store';

export interface WorkspaceNavigationLeaf {
  key: DashboardModuleType;
  label: string;
  icon: ReactNode;
}

export interface WorkspaceNavigationSection {
  key: string;
  label: string;
  kind: 'section';
  children: WorkspaceNavigationLeaf[];
}

export interface WorkspaceNavigationGroup {
  key: string;
  label: string;
  icon: ReactNode;
  children: WorkspaceNavigationNode[];
}

export type WorkspaceNavigationNode =
  | WorkspaceNavigationLeaf
  | WorkspaceNavigationSection
  | WorkspaceNavigationGroup;

/**
 * 左侧导航的单一事实来源。
 * - 日常核心流程收束为「商品采集 → 商品库 → 上货中心（聚合上架记录/草稿箱/提审）」
 * - 运营与工具配置放在次级分区
 * - 「高级功能」保留可折叠一级分组，供新增独立功能扩展
 */
export const workspaceNavigation: WorkspaceNavigationNode[] = [
  {
    key: 'products',
    label: '核心上货流',
    kind: 'section',
    children: [
      { key: 'productCollection', label: '商品采集', icon: <LinkOutlined /> },
      { key: 'productLibrary', label: '商品库', icon: <DatabaseOutlined /> },
      { key: 'productPublishing', label: '上货中心', icon: <RocketOutlined /> },
    ],
  },
  {
    key: 'workspaceConfig',
    label: '店铺与设置',
    kind: 'section',
    children: [
      { key: 'storeManagement', label: '店铺管理', icon: <ShopOutlined /> },
      { key: 'settings', label: '系统设置', icon: <SettingOutlined /> },
      { key: 'diagnostics', label: '诊断日志', icon: <FileSearchOutlined /> },
    ],
  },
  {
    key: 'advancedFeatures',
    label: '高级功能',
    icon: <ThunderboltOutlined />,
    children: [
      { key: 'returnNotifications', label: '退货通知', icon: <BellOutlined /> },
    ],
  },
];

export function isWorkspaceNavigationGroup(node: WorkspaceNavigationNode): node is WorkspaceNavigationGroup {
  return 'children' in node && !('kind' in node && node.kind === 'section');
}

export function isWorkspaceNavigationSection(node: WorkspaceNavigationNode): node is WorkspaceNavigationSection {
  return 'kind' in node && node.kind === 'section';
}

/** 将合并到「上货中心」的子页面 Key 统一映射到侧边栏的「上货中心」高亮项。 */
export function resolveNavigationSelectedKey(activeModule: DashboardModuleType): DashboardModuleType {
  if (activeModule === 'draftBox' || activeModule === 'productAudit') {
    return 'productPublishing';
  }
  return activeModule;
}

/** 当前页面变化时自动展开它所属的所有上级分组。 */
export function findWorkspaceNavigationParentKeys(
  nodes: WorkspaceNavigationNode[],
  activeModule: DashboardModuleType,
  parentKeys: string[] = [],
): string[] {
  const selectedKey = resolveNavigationSelectedKey(activeModule);
  for (const node of nodes) {
    if (!isWorkspaceNavigationGroup(node)) continue;
    if (node.children.some(child => !isWorkspaceNavigationGroup(child) && !isWorkspaceNavigationSection(child) && child.key === selectedKey)) {
      return [...parentKeys, node.key];
    }
    const nestedKeys = findWorkspaceNavigationParentKeys(node.children, activeModule, [...parentKeys, node.key]);
    if (nestedKeys.length) return nestedKeys;
  }
  return [];
}

function collectModuleKeys(nodes: WorkspaceNavigationNode[], keys = new Set<string>()): Set<string> {
  for (const node of nodes) {
    if ('children' in node) collectModuleKeys(node.children, keys);
    else keys.add(node.key);
  }
  return keys;
}

const navigationModuleKeys = collectModuleKeys(workspaceNavigation);

export function isWorkspaceModuleKey(key: string): key is DashboardModuleType {
  return navigationModuleKeys.has(key);
}
