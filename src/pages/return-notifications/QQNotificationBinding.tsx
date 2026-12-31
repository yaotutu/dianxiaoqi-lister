import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Badge, Button, Card, Flex, Popconfirm, QRCode, Space, Typography, message } from 'antd';
import { queryKeys } from '../../query/query-keys';
import { extensionApi } from '../../shared/extension-api';
import type { ShopScope } from '../../shared/shop-binding';

/** 二维码会话由服务端管理，页面按当前云账号轮询扫码结果。 */
export function QQNotificationBinding({ scope, bound, disabled, onRemoved }: {
  scope: ShopScope;
  bound: boolean;
  disabled: boolean;
  onRemoved: () => void;
}) {
  const client = useQueryClient();
  const [sessionId, setSessionId] = useState('');
  const session = useQuery({
    queryKey: queryKeys.returnNotifications.qqBinding(scope, sessionId),
    queryFn: () => extensionApi.returnNotifications.readQQBinding(scope, sessionId),
    enabled: Boolean(sessionId) && !disabled,
    retry: false,
    refetchOnWindowFocus: false,
    refetchInterval: query => query.state.data?.state === 'pending' ? 2000 : false,
  });
  const state = session.data?.state;
  const { baseUrl, userId } = scope;
  useEffect(() => {
    if (state === 'bound') {
      void client.invalidateQueries({ queryKey: queryKeys.returnNotifications.settings({ baseUrl, userId }), exact: true });
    }
  }, [baseUrl, client, state, userId]);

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

  return <Card size="small" title="QQ 机器人"
    extra={<Badge status={bound ? 'success' : 'default'} text={bound ? '已绑定' : '未绑定'} />}>
    <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
      {!pending && <Space size={8} wrap>
        <Button size="small" disabled={disabled || remove.isPending} loading={bind.isPending}
          onClick={() => bind.mutate()}>
          {state === 'expired' || state === 'failed' ? '重新获取二维码' : bound ? '重新绑定' : '扫码绑定'}
        </Button>
        {bound && <Popconfirm
          title="解除 QQ 绑定？"
          description="解绑后只移除 QQ 渠道；若没有其他渠道，将关闭通知。"
          okText="解绑"
          cancelText="取消"
          onConfirm={() => remove.mutateAsync().catch(() => undefined)}>
          <Button size="small" danger disabled={disabled || bind.isPending} loading={remove.isPending}>解绑</Button>
        </Popconfirm>}
      </Space>}
      {pending && qrUrl && <Flex vertical align="center" gap={8}>
        <QRCode type="svg" value={qrUrl} size={168} />
        <Typography.Text type="secondary">用手机 QQ 扫码，在 QQ 里完成授权</Typography.Text>
      </Flex>}
      {state === 'expired' && <Alert type="info" showIcon title="二维码已过期，请重新获取" />}
      {state === 'failed' && <Alert type="error" showIcon title={session.data?.message ?? 'QQ 绑定失败'} />}
      {error && <Alert type="error" showIcon title={error} />}
    </Space>
  </Card>;
}
