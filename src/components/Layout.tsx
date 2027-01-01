/** 工作台外壳：左侧精简分区分组导航，右侧只渲染当前业务视图。 */
import React, { Suspense, lazy, useEffect, useState } from 'react';
import type { MenuProps } from 'antd';
import { extensionApi } from '../shared/extension-api';
import { Layout as AntLayout, Menu, Spin, Tooltip, theme } from 'antd';
import { useAccounts } from '../hooks/useAccounts';
import { BUILD_TIME } from '../shared/build-info';
import { CredentialErrorProvider } from '../contexts/CredentialErrorContext';
import { TaobaoLoginProvider, TaobaoLoginIndicator } from '../contexts/TaobaoLoginContext';
import { WishopServerIndicator } from './WishopServerIndicator';
import {
  useDashboardUiPreferencesStore,
} from '../stores/dashboard-ui-preferences-store';
import {
  findWorkspaceNavigationParentKeys,
  isWorkspaceModuleKey,
  isWorkspaceNavigationGroup,
  isWorkspaceNavigationSection,
  resolveNavigationSelectedKey,
  workspaceNavigation,
  type WorkspaceNavigationNode,
} from './workspace-navigation';

const StoreManagementPage = lazy(() => import('../pages/store-management/StoreManagementPage'));
const DiagnosticsPage = lazy(() => import('../pages/diagnostics/DiagnosticsPage'));
const ReturnNotificationsPage = lazy(() => import('../pages/return-notifications/ReturnNotificationsPage'));
const SettingsPage = lazy(() => import('../pages/settings/SettingsPage'));
const ProductCollectionPage = lazy(() => import('../pages/product-collection/ProductCollectionPage'));
const ProductLibraryWorkspace = lazy(() => import('../pages/product-library/ProductLibraryWorkspace'));
const PublishingCenterPage = lazy(() => import('../pages/publishing-center/PublishingCenterPage'));

function toMenuItems(nodes: WorkspaceNavigationNode[]): NonNullable<MenuProps['items']> {
  return nodes.map(node => {
    if (isWorkspaceNavigationSection(node)) {
      return {
        type: 'group' as const,
        key: node.key,
        label: node.label,
        children: toMenuItems(node.children),
      };
    }
    if (isWorkspaceNavigationGroup(node)) {
      return {
        key: node.key,
        icon: node.icon,
        label: node.label,
        children: toMenuItems(node.children),
      };
    }
    return { key: node.key, icon: node.icon, label: node.label };
  });
}

const navigationItems = toMenuItems(workspaceNavigation);

const PageFallback: React.FC = () => (
  <div style={{ minHeight: '60vh', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
    <Spin />
  </div>
);

const Layout: React.FC = () => {
  const [draftShopId, setDraftShopId] = useState<string>();
  const [version, setVersion] = useState('');
  const { token } = theme.useToken();
  const { accounts, fetchAccounts, addAccount, removeAccount } = useAccounts();
  const {
    activeModule,
    hydrate,
    setActiveModule,
  } = useDashboardUiPreferencesStore();
  const [openKeys, setOpenKeys] = useState<string[]>(() => {
    return findWorkspaceNavigationParentKeys(workspaceNavigation, activeModule);
  });

  useEffect(() => {
    void hydrate();
    fetchAccounts();
    extensionApi.app.version().then((v: string) => setVersion(v));
  }, []);

  useEffect(() => {
    const parentKeys = findWorkspaceNavigationParentKeys(workspaceNavigation, activeModule);
    if (parentKeys.length) {
      setOpenKeys(current => {
        const missingKeys = parentKeys.filter(key => !current.includes(key));
        return missingKeys.length ? [...current, ...missingKeys] : current;
      });
    }
  }, [activeModule]);

  const goStoreManagement = () => setActiveModule('storeManagement');
  const goProductLibrary = () => setActiveModule('productLibrary');
  const goProductPublishing = () => setActiveModule('productPublishing');
  const goSettings = () => setActiveModule('settings');

  const selectedNavKey = resolveNavigationSelectedKey(activeModule);
  const inPublishingCenter = activeModule === 'productPublishing'
    || activeModule === 'draftBox'
    || activeModule === 'productAudit';

  return (
    <TaobaoLoginProvider>
      <CredentialErrorProvider onNavigateToSettings={goStoreManagement}>
        <AntLayout className="workspace" hasSider>
          <AntLayout.Sider
            theme="light"
            width={200}
            className="workspace-sidebar"
            style={{ borderInlineEnd: `${token.lineWidth}px solid ${token.colorBorderSecondary}` }}
          >
            <div className="workspace-sidebar-inner">
              <Tooltip title={version ? `v${version} · 构建 ${BUILD_TIME}` : undefined} placement="right">
                <div className="workspace-brand">
                  <div className="workspace-brand-identity">
                    <img src="/icon/96.png" width={28} height={28} alt="" style={{ borderRadius: 6, flexShrink: 0 }} />
                    <span className="workspace-brand-name">店小七上货</span>
                  </div>
                  {version && <span className="workspace-brand-version">v{version}</span>}
                </div>
              </Tooltip>
              <Menu
                aria-label="工作台导航"
                mode="inline"
                className="workspace-nav"
                inlineIndent={14}
                selectedKeys={[selectedNavKey]}
                openKeys={openKeys}
                onOpenChange={setOpenKeys}
                onClick={({ key }) => {
                  if (isWorkspaceModuleKey(key)) setActiveModule(key);
                }}
                items={navigationItems}
                style={{ borderInlineEnd: 'none', flex: 1, overflowY: 'auto' }}
              />
              <div className="workspace-sidebar-footer">
                <WishopServerIndicator onClick={goSettings} />
                <TaobaoLoginIndicator />
              </div>
            </div>
          </AntLayout.Sider>
          <AntLayout className="workspace-main">
            <AntLayout.Content className="workspace-content">
              <Suspense fallback={<PageFallback />}>
                {activeModule === 'productCollection' && (
                  <ProductCollectionPage onGoLibrary={goProductLibrary} />
                )}
                {activeModule === 'productLibrary' && (
                  <ProductLibraryWorkspace
                    stores={accounts}
                    onGoCollection={() => setActiveModule('productCollection')}
                    onGoStoreManagement={goStoreManagement}
                    onGoPublishing={goProductPublishing}
                  />
                )}
                {inPublishingCenter && (
                  <PublishingCenterPage
                    accounts={accounts}
                    activeTab={activeModule}
                    onTabChange={setActiveModule}
                    selectedAccount={draftShopId}
                    onShopChange={setDraftShopId}
                  />
                )}
                {activeModule === 'storeManagement' && (
                  <StoreManagementPage
                    accounts={accounts}
                    addAccount={addAccount}
                    removeAccount={removeAccount}
                  />
                )}
                {activeModule === 'diagnostics' && <DiagnosticsPage />}
                {activeModule === 'returnNotifications' && <ReturnNotificationsPage />}
                {activeModule === 'settings' && <SettingsPage />}
              </Suspense>
            </AntLayout.Content>
          </AntLayout>
        </AntLayout>
      </CredentialErrorProvider>
    </TaobaoLoginProvider>
  );
};

export default Layout;
