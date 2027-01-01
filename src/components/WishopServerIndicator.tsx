import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { RightOutlined } from '@ant-design/icons';
import { Tooltip } from 'antd';
import { queryKeys } from '../query/query-keys';
import { extensionApi } from '../shared/extension-api';
import { WISHOP_SERVER_ORIGIN } from '../shared/wishop-server';

interface WishopServerIndicatorProps {
  onClick?: () => void;
}

type StatusTone = 'success' | 'warning' | 'error' | 'default';

/** 侧边栏底部的店小七服务端状态胶囊，使用语义化 button 支持键盘焦点与跳转设置。 */
export const WishopServerIndicator: React.FC<WishopServerIndicatorProps> = ({ onClick }) => {
  const settingsQuery = useQuery({
    queryKey: queryKeys.appSettings.item,
    queryFn: () => extensionApi.settings.get(),
  });

  const server = settingsQuery.data?.wishopServer;
  const baseUrl = server?.baseUrl || WISHOP_SERVER_ORIGIN;
  const configured = Boolean(server?.userId && server.token);

  const pingQuery = useQuery({
    queryKey: ['wishopServer', 'ping', baseUrl, server?.userId],
    queryFn: () => extensionApi.settings.testWishopServer(server!),
    enabled: configured,
    refetchInterval: 60_000,
    retry: false,
  });

  let tone: StatusTone = 'default';
  let label = '服务端检测中…';
  let tooltip = `正在检查 ${baseUrl}`;

  if (settingsQuery.isPending || (configured && pingQuery.isPending)) {
    tone = 'default';
    label = '服务端检测中…';
  } else if (!configured) {
    tone = 'warning';
    label = '服务端未配置';
    tooltip = '点击前往「系统设置」配置店小七服务端账号';
  } else if (pingQuery.isError || !pingQuery.data) {
    const reason = pingQuery.error instanceof Error ? pingQuery.error.message : '无法连接店小七服务端';
    const isAuthError = /令牌|401|UNAUTHORIZED/iu.test(reason);
    tone = isAuthError ? 'warning' : 'error';
    label = isAuthError ? '服务端未授权' : '服务端离线';
    tooltip = `${reason}（点击前往设置）`;
  } else {
    const { db, catalog, llm } = pingQuery.data.ready;
    if (!db || !catalog || !llm) {
      tone = 'warning';
      label = '服务端未就绪';
      tooltip = `数据库:${db ? '正常' : '异常'} 类目表:${catalog ? '已加载' : '未加载'} 模型:${llm ? '就绪' : '未配置'}（点击检查）`;
    } else {
      tone = 'success';
      label = '服务端在线';
      tooltip = `已连接 ${baseUrl} · 身份：${pingQuery.data.client}`;
    }
  }

  return (
    <Tooltip title={tooltip} placement="right">
      <button
        type="button"
        className={`workspace-status-pill workspace-status-pill--${tone}`}
        onClick={onClick}
        aria-label={`店小七服务端状态：${label}`}
      >
        <span className="workspace-status-pill__dot" aria-hidden="true" />
        <span className="workspace-status-pill__label">{label}</span>
        <RightOutlined className="workspace-status-pill__hint" aria-hidden="true" />
      </button>
    </Tooltip>
  );
};
