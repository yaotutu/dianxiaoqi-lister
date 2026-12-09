import React from 'react';
import ReactDOM from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import App from './App';
import { queryClient } from './query/query-client';
import './index.css';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <ConfigProvider locale={zhCN} theme={{
        components: {
          Table: { cellPaddingBlockSM: 6, cellPaddingInlineSM: 10, headerBg: '#f4f6f9' },
          Card: { bodyPadding: 16, headerHeight: 48 },
        },
      }}>
        <App />
      </ConfigProvider>
    </QueryClientProvider>
  </React.StrictMode>
);
