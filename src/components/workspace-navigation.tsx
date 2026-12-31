import type { ReactNode } from 'react';
import {
  AppstoreOutlined,
  AuditOutlined,
  BellOutlined,
  DatabaseOutlined,
  FileSearchOutlined,
  InboxOutlined,
  LinkOutlined,
  RocketOutlined,
  SettingOutlined,
  ShopOutlined,
  ThunderboltOutlined,
  ToolOutlined,
} from '@ant-design/icons';
import type { DashboardModuleType } from '../stores/dashboard-ui-preferences-store';

export interface WorkspaceNavigationLeaf {
  key: DashboardModuleType;
  label: string;
  icon: ReactNode;
}

export interface WorkspaceNavigationGroup {
  key: string;
  label: string;
  icon: ReactNode;
  children: WorkspaceNavigationNode[];
}

export type WorkspaceNavigationNode = WorkspaceNavigationLeaf | WorkspaceNavigationGroup;

/** 左侧导航的单一事实来源；一级分组可折叠，二级才是实际页面入口。 */
export const workspaceNavigation: WorkspaceNavigationNode[] = [
  {
    key: 'products',
    label: '商品管理',
    icon: <AppstoreOutlined />,
    children: [
      { key: 'productCollection', label: '商品采集', icon: <LinkOutlined /> },
      { key: 'productLibrary', label: '商品库', icon: <DatabaseOutlined /> },
    ],
  },
  {
    key: 'shops',
    label: '店铺运营',
    icon: <ShopOutlined />,
    children: [
      { key: 'productPublishing', label: '上架记录', icon: <RocketOutlined /> },
      { key: 'draftBox', label: '草稿箱', icon: <InboxOutlined /> },
      { key: 'productAudit', label: '商品提审', icon: <AuditOutlined /> },
      { key: 'storeManagement', label: '店铺管理', icon: <ShopOutlined /> },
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
  {
    key: 'tools',
    label: '工具与设置',
    icon: <ToolOutlined />,
    children: [
      { key: 'diagnostics', label: '诊断日志', icon: <FileSearchOutlined /> },
      { key: 'settings', label: '设置', icon: <SettingOutlined /> },
    ],
  },
];

export function isWorkspaceNavigationGroup(node: WorkspaceNavigationNode): node is WorkspaceNavigationGroup {
  return 'children' in node;
}

/** 当前页面变化时自动展开它所属的所有上级分组。 */
export function findWorkspaceNavigationParentKeys(
  nodes: WorkspaceNavigationNode[],
  activeModule: DashboardModuleType,
  parentKeys: string[] = [],
): string[] {
  for (const node of nodes) {
    if (!isWorkspaceNavigationGroup(node)) continue;
    if (node.children.some(child => !isWorkspaceNavigationGroup(child) && child.key === activeModule)) {
      return [...parentKeys, node.key];
    }
    const nestedKeys = findWorkspaceNavigationParentKeys(node.children, activeModule, [...parentKeys, node.key]);
    if (nestedKeys.length) return nestedKeys;
  }
  return [];
}

function collectModuleKeys(nodes: WorkspaceNavigationNode[], keys = new Set<string>()): Set<string> {
  for (const node of nodes) {
    if (isWorkspaceNavigationGroup(node)) collectModuleKeys(node.children, keys);
    else keys.add(node.key);
  }
  return keys;
}

const navigationModuleKeys = collectModuleKeys(workspaceNavigation);

export function isWorkspaceModuleKey(key: string): key is DashboardModuleType {
  return navigationModuleKeys.has(key);
}
