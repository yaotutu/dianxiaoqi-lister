import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { Tag } from 'antd';
import { queryKeys } from '../query/query-keys';
import { extensionApi } from '../shared/extension-api';
import { WISHOP_SERVER_ORIGIN } from '../shared/wishop-server';

interface WishopServerIndicatorProps {
  onClick?: () => void;
}

/** 顶部栏店小七服务端在线与模型就绪状态指示器，点击可跳转设置页。 */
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

  const style: React.CSSProperties = { cursor: onClick ? 'pointer' : 'default' };

  if (settingsQuery.isPending || (configured && pingQuery.isPending)) {
    return <Tag color="default" style={style} onClick={onClick}>服务端检测中</Tag>;
  }

  if (!configured) {
    return <Tag color="warning" style={style} onClick={onClick}>服务端未配置</Tag>;
  }

  if (pingQuery.isError || !pingQuery.data) {
    const title = pingQuery.error instanceof Error ? pingQuery.error.message : '无法连接店小七服务端';
    const isAuthError = /令牌|401|UNAUTHORIZED/iu.test(title);
    return (
      <Tag color={isAuthError ? 'warning' : 'error'} style={style} title={title} onClick={onClick}>
        {isAuthError ? '服务端未授权' : '服务端离线'}
      </Tag>
    );
  }

  const { db, catalog, llm } = pingQuery.data.ready;
  if (!db || !catalog || !llm) {
    return (
      <Tag
        color="warning"
        style={style}
        title={`数据库:${db ? '正常' : '异常'} 类目表:${catalog ? '已加载' : '未加载'} 模型:${llm ? '就绪' : '未配置'}`}
        onClick={onClick}
      >
        服务端未就绪
      </Tag>
    );
  }

  return (
    <Tag color="success" style={style} title={`已连接 ${baseUrl}（身份：${pingQuery.data.client}）`} onClick={onClick}>
      服务端在线
    </Tag>
  );
};
