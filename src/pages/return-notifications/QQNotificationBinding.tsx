import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Flex, Popconfirm, QRCode, Space, Typography, message } from 'antd';
import { QrcodeOutlined, SendOutlined } from '@ant-design/icons';
import { queryKeys } from '../../query/query-keys';
import { extensionApi } from '../../shared/extension-api';
import type { ShopScope } from '../../shared/shop-binding';

export interface ChannelTestFeedback {
  type: 'success' | 'error';
  text: string;
}

/**
 * QQ 机器人内联绑定与测试面板：直接嵌入 QQ 渠道卡片内部，避免二次套卡。
 * 扫码绑定/解绑即时作用于服务端账号；发送测试仅测试 QQ 渠道本身。
 */
export function QQNotificationBinding({
  scope,
  bound,
  busy = false,
  onBound,
  onRemoved,
  onTest,
  testLoading = false,
  testFeedback,
}: {
  scope: ShopScope;
  bound: boolean;
  busy?: boolean;
  onBound?: () => void;
  onRemoved: () => void;
  onTest?: () => void;
  testLoading?: boolean;
  testFeedback?: ChannelTestFeedback;
}) {
  const client = useQueryClient();
  const [sessionId, setSessionId] = useState('');
  const session = useQuery({
    queryKey: queryKeys.returnNotifications.qqBinding(scope, sessionId),
    queryFn: () => extensionApi.returnNotifications.readQQBinding(scope, sessionId),
    enabled: Boolean(sessionId),
    retry: false,
    refetchOnWindowFocus: false,
    refetchInterval: query => query.state.data?.state === 'pending' ? 2000 : false,
  });

  const state = session.data?.state;
  const { baseUrl, userId } = scope;

  useEffect(() => {
    if (state !== 'bound') return;
    setSessionId('');
    void client.invalidateQueries({ queryKey: queryKeys.returnNotifications.settings({ baseUrl, userId }), exact: true });
    onBound?.();
    message.success('QQ 机器人绑定成功');
  }, [baseUrl, client, onBound, state, userId]);

  const bind = useMutation({
    mutationFn: () => extensionApi.returnNotifications.startQQBinding(scope),
    onSuccess(result) {
      client.setQueryData(queryKeys.returnNotifications.qqBinding(scope, result.sessionId), result);
      setSessionId(result.sessionId);
    },
  });

  const remove = useMutation({
    mutationFn: () => extensionApi.returnNotifications.removeQQBinding(scope),
    async onSuccess() {
      setSessionId('');
      onRemoved();
      await client.invalidateQueries({ queryKey: queryKeys.returnNotifications.settings(scope), exact: true });
      message.success('已解除 QQ 绑定');
    },
  });

  const pending = state === 'pending';
  const qrUrl = session.data?.qrUrl;
  const error = bind.error?.message ?? remove.error?.message ?? session.error?.message;
  const actionDisabled = busy || testLoading;

  return (
    <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
      {!pending ? (
        <Space size={8} wrap>
          {bound && onTest && (
            <Button
              size="small"
              icon={<SendOutlined />}
              loading={testLoading}
              disabled={busy || remove.isPending || bind.isPending}
              onClick={onTest}
            >
              发送测试
            </Button>
          )}
          <Button
            size="small"
            type={bound ? 'default' : 'primary'}
            icon={<QrcodeOutlined />}
            disabled={actionDisabled || remove.isPending}
            loading={bind.isPending}
            onClick={() => bind.mutate()}
          >
            {state === 'expired' || state === 'failed' ? '重新获取二维码' : bound ? '重新绑定' : '扫码绑定'}
          </Button>
          {bound && (
            <Popconfirm
              title="解除 QQ 绑定？"
              description="解绑后只移除 QQ 渠道；若没有其他渠道，监控会自动暂停。"
              okText="解绑"
              cancelText="取消"
              onConfirm={() => remove.mutateAsync().catch(() => undefined)}
            >
              <Button size="small" danger disabled={actionDisabled || bind.isPending} loading={remove.isPending}>
                解绑
              </Button>
            </Popconfirm>
          )}
        </Space>
      ) : qrUrl ? (
        <Flex vertical align="center" gap={10} style={{ paddingBlock: 6 }}>
          <QRCode type="svg" value={qrUrl} size={164} />
          <Typography.Text type="secondary">请使用手机 QQ 扫描二维码并在 QQ 内确认授权</Typography.Text>
          <Button size="small" onClick={() => setSessionId('')}>取消扫码</Button>
        </Flex>
      ) : null}

      {state === 'expired' && <Alert type="info" showIcon title="二维码已过期，请重新获取" />}
      {state === 'failed' && <Alert type="error" showIcon title={session.data?.message ?? 'QQ 绑定失败'} />}
      {error && <Alert type="error" showIcon title={error} />}
      {testFeedback && <Alert type={testFeedback.type} showIcon title={testFeedback.text} />}
    </Space>
  );
}
