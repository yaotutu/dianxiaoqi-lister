/** 工作台主导航：按「采集 → 本地商品 → 上架记录 → 店铺管理 → 设置」单向链路组织页面。 */
import React, { Suspense, lazy, useEffect, useState } from 'react';
import { extensionApi } from '../shared/extension-api';
import { Flex, Layout as AntLayout, Menu, Space, Spin, Typography, theme } from 'antd';
import { AuditOutlined, CloudOutlined, DatabaseOutlined, FileSearchOutlined, InboxOutlined, LinkOutlined, RocketOutlined, SettingOutlined, ShopOutlined } from '@ant-design/icons';
import { useAccounts } from '../hooks/useAccounts';
import { BUILD_TIME } from '../shared/build-info';
import { CredentialErrorProvider } from '../contexts/CredentialErrorContext';
import { TaobaoLoginProvider, TaobaoLoginIndicator } from '../contexts/TaobaoLoginContext';
import { WishopServerIndicator } from './WishopServerIndicator';
import {
  useDashboardUiPreferencesStore,
  type DashboardModuleType,
} from '../stores/dashboard-ui-preferences-store';

const StoreManagementPage = lazy(() => import('../pages/store-management/StoreManagementPage'));
const DiagnosticsPage = lazy(() => import('../pages/diagnostics/DiagnosticsPage'));
const SettingsPage = lazy(() => import('../pages/settings/SettingsPage'));
const ProductCollectionPage = lazy(() => import('../pages/product-collection/ProductCollectionPage'));
const ProductLibraryPage = lazy(() => import('../pages/product-library/ProductLibraryPage'));
const CloudProductLibraryPage = lazy(() => import('../pages/product-library/CloudProductLibraryPage'));
const DraftBoxPage = lazy(() => import('../pages/draft-box/DraftBoxPage'));
const ProductAuditPage = lazy(() => import('../pages/product-audit/ProductAuditPage'));
const ProductPublishingPage = lazy(() => import('../pages/product-publishing/ProductPublishingPage'));

const MODULES: { key: DashboardModuleType; label: string }[] = [
  { key: 'productCollection', label: '商品采集' },
  { key: 'productLibrary', label: '本地商品' },
  { key: 'cloudProducts', label: '云端商品' },
  { key: 'productPublishing', label: '上架记录' },
  { key: 'draftBox', label: '草稿箱' },
  { key: 'productAudit', label: '商品提审' },
  { key: 'storeManagement', label: '店铺管理' },
  { key: 'diagnostics', label: '诊断日志' },
  { key: 'settings', label: '设置' },
];

const moduleIcons: Record<DashboardModuleType, React.ReactNode> = {
  productCollection: <LinkOutlined />,
  productLibrary: <DatabaseOutlined />,
  cloudProducts: <CloudOutlined />,
  productPublishing: <RocketOutlined />,
  draftBox: <InboxOutlined />,
  productAudit: <AuditOutlined />,
  storeManagement: <ShopOutlined />,
  diagnostics: <FileSearchOutlined />,
  settings: <SettingOutlined />,
};

const PageFallback: React.FC = () => (
  <div style={{ height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
    <Spin />
  </div>
);

const Layout: React.FC = () => {
  const [version, setVersion] = useState('');
  const { token } = theme.useToken();
  const { accounts, fetchAccounts, addAccount, removeAccount } = useAccounts();
  const {
    activeModule,
    hydrate,
    setActiveModule,
  } = useDashboardUiPreferencesStore();

  useEffect(() => {
    void hydrate();
    fetchAccounts();
    extensionApi.app.version().then((v: string) => setVersion(v));
  }, []);

  const goStoreManagement = () => setActiveModule('storeManagement');
  const goProductLibrary = () => setActiveModule('productLibrary');
  const goProductPublishing = () => setActiveModule('productPublishing');
  const goSettings = () => setActiveModule('settings');

  return (
    <TaobaoLoginProvider>
      <CredentialErrorProvider onNavigateToSettings={goStoreManagement}>
        <AntLayout className="workspace" hasSider>
          <AntLayout.Sider theme="light" width={168} breakpoint="md" collapsedWidth={64} className="workspace-sidebar"
            style={{ borderInlineEnd: `${token.lineWidth}px solid ${token.colorBorderSecondary}` }}>
            <Typography.Text className="workspace-brand" strong title={version ? `v${version} · 构建 ${BUILD_TIME}` : undefined}>
              <img src="/icon/96.png" width={32} height={32} alt="" />
              <span className="workspace-brand-name">店小七上货</span>
            </Typography.Text>
            <Menu
              aria-label="工作台导航"
              mode="inline"
              selectedKeys={[activeModule]}
              onClick={({ key }) => setActiveModule(key as DashboardModuleType)}
              items={MODULES.map(item => ({
                ...item,
                icon: moduleIcons[item.key],
              }))}
            />
          </AntLayout.Sider>
          <AntLayout className="workspace-main">
            <AntLayout.Header className="workspace-header" style={{
              background: token.colorBgContainer,
              borderBottom: `${token.lineWidth}px solid ${token.colorBorderSecondary}`,
            }}>
              <Flex align="center" justify="space-between" gap="middle" wrap="wrap">
                <Space wrap>
                  <Typography.Text strong>{MODULES.find(module => module.key === activeModule)?.label}</Typography.Text>
                </Space>
                <Flex align="center" gap="small" wrap="wrap" className="workspace-toolbar">
                  <WishopServerIndicator onClick={goSettings} />
                  <TaobaoLoginIndicator />
                </Flex>
              </Flex>
            </AntLayout.Header>
            <AntLayout.Content className="workspace-content">
              <Suspense fallback={<PageFallback />}>
                {activeModule === 'productCollection' && (
                  <ProductCollectionPage onGoLibrary={goProductLibrary} />
                )}
                {activeModule === 'productLibrary' && (
                  <ProductLibraryPage
                    stores={accounts}
                    onGoStoreManagement={goStoreManagement}
                    onGoPublishing={goProductPublishing}
                  />
                )}
                {activeModule === 'cloudProducts' && (
                  <CloudProductLibraryPage stores={accounts} onGoStoreManagement={goStoreManagement} onGoPublishing={goProductPublishing} />
                )}
                {activeModule === 'productPublishing' && (
                  <ProductPublishingPage accounts={accounts} />
                )}
                {activeModule === 'draftBox' && <DraftBoxPage accounts={accounts} />}
                {activeModule === 'productAudit' && <ProductAuditPage accounts={accounts} />}
                {activeModule === 'storeManagement' && (
                  <StoreManagementPage
                    accounts={accounts}
                    addAccount={addAccount}
                    removeAccount={removeAccount}
                  />
                )}
                {activeModule === 'diagnostics' && <DiagnosticsPage />}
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
