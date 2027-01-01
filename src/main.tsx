import React from 'react';
import ReactDOM from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import App from './App';
import { queryClient } from './query/query-client';
import './index.css';

/**
 * 全局应用入口：注入 Ant Design 6 设计系统 Tokens 与中文语言包。
 * 遵循 Operate 高密度工作台原则：浅灰画布 + 纯白卡片 + 深靛蓝主色 + 克制细边框。
 */
ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <ConfigProvider
        locale={zhCN}
        theme={{
          token: {
            colorPrimary: '#2563EB',
            colorLink: '#2563EB',
            colorLinkHover: '#1D4ED8',
            colorBgLayout: '#F4F6F8',
            colorBgContainer: '#FFFFFF',
            colorBorder: '#D1D5DB',
            colorBorderSecondary: '#E5E7EB',
            colorText: '#111827',
            colorTextSecondary: '#4B5563',
            colorTextTertiary: '#6B7280',
            colorSuccess: '#16A34A',
            colorWarning: '#D97706',
            colorError: '#DC2626',
            colorInfo: '#2563EB',
            borderRadius: 8,
            borderRadiusLG: 10,
            borderRadiusSM: 6,
            fontSize: 13,
            motionDurationMid: '0.15s',
            boxShadowSecondary: '0 8px 24px rgba(15, 23, 42, 0.08)',
          },
          components: {
            Layout: {
              siderBg: '#F8FAFC',
              bodyBg: '#F4F6F8',
            },
            Menu: {
              itemBg: 'transparent',
              subMenuItemBg: 'transparent',
              itemSelectedBg: '#EFF6FF',
              itemSelectedColor: '#1D4ED8',
              itemHoverBg: '#F1F5F9',
              itemColor: '#374151',
              groupTitleColor: '#6B7280',
              groupTitleFontSize: 12,
              itemBorderRadius: 7,
              itemHeight: 36,
              itemMarginInline: 8,
              itemMarginBlock: 2,
            },
            Table: {
              cellPaddingBlockSM: 8,
              cellPaddingInlineSM: 12,
              headerBg: '#F8FAFC',
              headerColor: '#4B5563',
              headerSplitColor: 'transparent',
              rowHoverBg: '#F8FAFC',
              borderColor: '#E5E7EB',
            },
            Card: {
              bodyPadding: 16,
              headerHeight: 46,
              headerBg: 'transparent',
            },
            Segmented: {
              trackBg: '#E5E7EB',
              itemSelectedBg: '#FFFFFF',
              itemSelectedColor: '#111827',
            },
            Tag: {
              borderRadiusSM: 999,
              defaultBg: '#F3F4F6',
              defaultColor: '#374151',
            },
          },
        }}
      >
        <App />
      </ConfigProvider>
    </QueryClientProvider>
  </React.StrictMode>,
);
