/** 工作台外壳：左侧通用树形导航，右侧只渲染当前页面。 */
import React, { Suspense, lazy, useEffect, useState } from 'react';
import type { MenuProps } from 'antd';
import { extensionApi } from '../shared/extension-api';
import { Layout as AntLayout, Menu, Spin, Typography, theme } from 'antd';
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
  workspaceNavigation,
  type WorkspaceNavigationNode,
} from './workspace-navigation';

const StoreManagementPage = lazy(() => import('../pages/store-management/StoreManagementPage'));
const DiagnosticsPage = lazy(() => import('../pages/diagnostics/DiagnosticsPage'));
const ReturnNotificationsPage = lazy(() => import('../pages/return-notifications/ReturnNotificationsPage'));
const SettingsPage = lazy(() => import('../pages/settings/SettingsPage'));
const ProductCollectionPage = lazy(() => import('../pages/product-collection/ProductCollectionPage'));
const ProductLibraryWorkspace = lazy(() => import('../pages/product-library/ProductLibraryWorkspace'));
const DraftBoxPage = lazy(() => import('../pages/draft-box/DraftBoxPage'));
const ProductAuditPage = lazy(() => import('../pages/product-audit/ProductAuditPage'));
const ProductPublishingPage = lazy(() => import('../pages/product-publishing/ProductPublishingPage'));

function toMenuItems(nodes: WorkspaceNavigationNode[]): NonNullable<MenuProps['items']> {
  return nodes.map(node => isWorkspaceNavigationGroup(node)
    ? {
      key: node.key,
      icon: node.icon,
      label: node.label,
      children: toMenuItems(node.children),
    }
    : { key: node.key, icon: node.icon, label: node.label });
}

const navigationItems = toMenuItems(workspaceNavigation);

const PageFallback: React.FC = () => (
  <div style={{ height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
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

  return (
    <TaobaoLoginProvider>
      <CredentialErrorProvider onNavigateToSettings={goStoreManagement}>
        <AntLayout className="workspace" hasSider>
          <AntLayout.Sider theme="light" width={200} className="workspace-sidebar"
            style={{ borderInlineEnd: `${token.lineWidth}px solid ${token.colorBorderSecondary}` }}>
            <div className="workspace-sidebar-inner">
              <Typography.Text className="workspace-brand" strong title={version ? `v${version} · 构建 ${BUILD_TIME}` : undefined}>
                <img src="/icon/96.png" width={32} height={32} alt="" />
                <span className="workspace-brand-name">店小七上货</span>
              </Typography.Text>
              <Menu
                aria-label="工作台导航"
                mode="inline"
                selectedKeys={[activeModule]}
                openKeys={openKeys}
                onOpenChange={setOpenKeys}
                onClick={({ key }) => {
                  if (isWorkspaceModuleKey(key)) setActiveModule(key);
                }}
                items={navigationItems}
                style={{ borderInlineEnd: 'none', flex: 1, overflowY: 'auto' }}
              />
              <div
                className="workspace-sidebar-footer"
                style={{ borderTop: `${token.lineWidth}px solid ${token.colorBorderSecondary}` }}
              >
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
                {activeModule === 'productPublishing' && (
                  <ProductPublishingPage accounts={accounts} />
                )}
                {activeModule === 'draftBox' && <DraftBoxPage accounts={accounts} selectedAccount={draftShopId} onShopChange={setDraftShopId} />}
                {activeModule === 'productAudit' && <ProductAuditPage accounts={accounts} selectedAccount={draftShopId} onShopChange={setDraftShopId} />}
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
