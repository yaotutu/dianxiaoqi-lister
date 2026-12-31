import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { NotificationOutlined, QqOutlined } from '@ant-design/icons';
import {
  Alert,
  Badge,
  Button,
  Card,
  Checkbox,
  Col,
  ConfigProvider,
  Divider,
  Empty,
  Flex,
  Form,
  Input,
  Radio,
  Row,
  Select,
  Space,
  Spin,
  Switch,
  Tag,
  Tooltip,
  Typography,
  message,
} from 'antd';
import { queryKeys } from '../../query/query-keys';
import { extensionApi } from '../../shared/extension-api';
import type {
  ReturnNotificationChannelInput,
  ReturnNotificationProvider,
  ReturnNotificationShop,
} from '../../shared/return-notifications';
import type { ShopScope } from '../../shared/shop-binding';
import { QQNotificationBinding } from './QQNotificationBinding';

const eventHints: Record<string, string> = {
  'after-sale.return': '买家寄回商品，商家确认后退款',
  'after-sale.refund': '无需寄回商品，直接退款',
};
const providerHints: Record<string, string> = {
  qq: '扫码授权机器人，消息推送到手机 QQ',
  bark: '推送到 iPhone 的 Bark 应用',
};
const providerIcons: Record<string, React.ReactNode> = {
  qq: <QqOutlined />,
  bark: <NotificationOutlined />,
};

/** 退货通知的开关和运行状态归属于当前云账号。 */
export function ReturnNotificationFeature({ scope }: { scope: ShopScope }) {
  const query = useQuery({
    queryKey: queryKeys.returnNotifications.settings(scope),
    queryFn: () => extensionApi.returnNotifications.read(scope),
    retry: false,
    refetchInterval: query => query.state.data?.settings?.enabled ? 15_000 : false,
  });
  if (!query.data) return query.error ? <Alert type="error" showIcon title={query.error.message} action={
    <Button size="small" onClick={() => void query.refetch()}>重试</Button>
  } /> : <Flex justify="center" style={{ paddingBlock: 48 }}><Spin /></Flex>;
  const defaultProvider = query.data.providers?.[0];
  if (!defaultProvider) return <Alert type="warning" showIcon title="退货通知服务暂未提供可用渠道" />;
  return <>
    {query.error && <Alert type="warning" showIcon title="暂时无法刷新退货通知状态" style={{ marginBottom: 16 }} />}
    <ReturnNotificationForm scope={scope} overview={query.data} defaultProvider={defaultProvider} />
  </>;
}

type NotificationFormValues = {
  enabled: boolean;
  allShops: boolean;
  shopIds: string[];
  events: string[];
  providers: ReturnNotificationProvider['id'][];
  baseUrl?: string;
  key?: string;
};

function ReturnNotificationForm({ scope, overview, defaultProvider }: {
  scope: ShopScope;
  overview: Awaited<ReturnType<typeof extensionApi.returnNotifications.read>>;
  defaultProvider: ReturnNotificationProvider;
}) {
  const client = useQueryClient();
  const [form] = Form.useForm<NotificationFormValues>();
  const [busy, setBusy] = useState<'save' | 'test'>();
  const [error, setError] = useState<string>();
  const { settings: current, shops, providers: availableProviders, events, qqBound } = overview;
  const savedEnabled = current?.enabled ?? false;
  const enabled = Form.useWatch('enabled', form) ?? savedEnabled;
  const allShops = Form.useWatch('allShops', form) ?? current?.allShops ?? false;
  const selectedProviders = Form.useWatch('providers', form) ?? current?.channels.map(channel => channel.provider)
    ?? [defaultProvider.id];
  const includesQQ = selectedProviders.includes('qq');
  const includesBark = selectedProviders.includes('bark');
  const barkInfo = availableProviders.find(option => option.id === 'bark');
  const savedBark = current?.channels.find(channel => channel.provider === 'bark');
  const baseUrl = Form.useWatch('baseUrl', form) ?? savedBark?.baseUrl ?? barkInfo?.defaultBaseUrl ?? '';
  const retainedKey = includesBark && Boolean(savedBark && savedBark.hasKey &&
    savedBark.baseUrl === baseUrl.trim().replace(/\/+$/u, ''));
  const needsQQBinding = includesQQ && !qqBound;
  const fieldsDisabled = !enabled || Boolean(busy);
  const monitoredShops = current?.allShops
    ? shops
    : shops.filter(shop => current?.shopIds.includes(shop.appId));

  function removeQQChannel() {
    const remainingProviders = (form.getFieldValue('providers') as ReturnNotificationProvider['id'][] | undefined)
      ?.filter(provider => provider !== 'qq') ?? [];
    form.setFieldsValue({
      providers: remainingProviders,
      enabled: remainingProviders.length ? form.getFieldValue('enabled') : false,
    });
  }

  async function run(action: 'save' | 'test', values: NotificationFormValues) {
    const channels: ReturnNotificationChannelInput[] = (values.providers ?? selectedProviders).map(provider => provider === 'qq'
      ? { provider: 'qq' }
      : { provider: 'bark', baseUrl: values.baseUrl ?? '', key: values.key || undefined });
    setBusy(action);
    setError(undefined);
    try {
      if (action === 'save') {
        await extensionApi.returnNotifications.save(scope, {
          enabled: values.enabled, allShops: values.allShops,
          shopIds: values.allShops ? [] : values.shopIds ?? [], events: values.events,
          channels,
        });
        form.setFieldValue('key', '');
        await client.invalidateQueries({ queryKey: queryKeys.returnNotifications.settings(scope), exact: true });
        message.success('已保存退货通知设置');
      } else {
        for (const input of channels) await extensionApi.returnNotifications.test(scope, input);
        message.success(`${channels.length} 个推送渠道均已接收测试通知`);
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '退货通知请求失败');
    } finally {
      setBusy(undefined);
    }
  }

  async function test() {
    const fields = ['providers', ...(includesBark ? ['baseUrl', 'key'] : [])];
    const draft = await form.validateFields(fields).catch(() => undefined);
    if (draft) await run('test', draft);
  }

  return <Form<NotificationFormValues> form={form} layout="vertical" requiredMark={false} disabled={Boolean(busy)}
    initialValues={{
      enabled: savedEnabled,
      allShops: current?.allShops ?? false, shopIds: current?.allShops ? [] : current?.shopIds ?? [],
      events: current?.events ?? events.map(event => event.id),
      providers: current?.channels.map(channel => channel.provider) ?? [defaultProvider.id],
      baseUrl: savedBark?.baseUrl ?? barkInfo?.defaultBaseUrl ?? '',
    }}
    onFinish={values => void run('save', values)}>
    <Row gutter={[16, 16]}>
      <Col span={24}>
        <Card size="small">
          <Flex justify="space-between" align="center" gap={16}>
            <Space size={8} wrap>
              <Badge status={enabled ? 'success' : 'default'} />
              <Typography.Text strong>接收售后通知</Typography.Text>
              <Typography.Text type="secondary">
                {enabled ? '已开启，关闭浏览器后仍由服务端监控。' : '已关闭，开启后由服务端持续监控并推送。'}
              </Typography.Text>
            </Space>
            <Form.Item name="enabled" valuePropName="checked" noStyle>
              <Switch aria-label="接收售后通知" />
            </Form.Item>
          </Flex>
        </Card>
      </Col>

      {!enabled && <Col span={24}>
        <Alert type="info" showIcon title={savedEnabled
          ? '已关闭开关，保存设置后停止查询和推送。'
          : '通知已关闭，以下配置暂不生效。'} />
      </Col>}

      <Col xs={24} xl={16}>
        <ConfigProvider componentDisabled={fieldsDisabled}>
          <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
            <Card size="small" title="通知类型"
              extra={<Typography.Text type="secondary">满足售后条件时立即推送</Typography.Text>}>
              <Form.Item name="events" style={{ marginBottom: 0 }}
                rules={enabled ? [{ type: 'array', min: 1, required: true, message: '请至少选择一种通知类型' }] : []}>
                <Checkbox.Group options={events.map(event => ({
                  value: event.id,
                  label: <OptionLabel title={event.label} description={eventHints[event.id]} />,
                }))} />
              </Form.Item>
            </Card>

            <Card size="small" title="监控店铺"
              extra={<Typography.Text type="secondary">
                {allShops ? '以后绑定的店铺也会自动纳入通知' : '只监控选中的店铺'}
              </Typography.Text>}>
              <Form.Item name="allShops" style={{ marginBottom: allShops ? 0 : 12 }}>
                <Radio.Group optionType="button" buttonStyle="solid" options={[
                  { label: '全部店铺', value: true },
                  { label: '指定店铺', value: false },
                ]} />
              </Form.Item>
              {!allShops && <Form.Item name="shopIds" style={{ marginBottom: 0 }}
                rules={[{ type: 'array', required: enabled, message: '请选择要监控的店铺' }]}>
                <Select mode="multiple" allowClear placeholder="可选择一家或多家微信小店"
                  options={shops.map(shop => ({ value: shop.appId, label: shop.name }))} />
              </Form.Item>}
            </Card>

            <Card size="small" title="推送渠道"
              extra={<Typography.Text type="secondary">可同时选择多个渠道</Typography.Text>}>
              <Form.Item name="providers" style={{ marginBottom: 0 }}
                rules={enabled ? [{ type: 'array', min: 1, required: true, message: '请至少选择一个推送渠道' }] : []}>
                <Checkbox.Group options={availableProviders.map(option => ({
                  value: option.id,
                  label: <OptionLabel title={option.label} description={providerHints[option.id]}
                    icon={providerIcons[option.id]} />,
                }))} />
              </Form.Item>
              <Space orientation="vertical" size="middle" style={{ width: '100%', marginTop: 16 }}>
                {includesQQ && <QQNotificationBinding scope={scope} bound={Boolean(qqBound)} disabled={fieldsDisabled}
                  onRemoved={removeQQChannel} />}
                {includesBark && barkInfo && <Card size="small" title={barkInfo.label}
                  extra={<Typography.Text type="secondary">需要公开 HTTPS 地址</Typography.Text>}>
                  <Row gutter={[16, 16]}>
                    <Col xs={24} md={12}>
                      <Form.Item name="baseUrl" label="推送服务地址" style={{ marginBottom: 0 }}
                        rules={[{ required: enabled, whitespace: true, message: '请填写公开 HTTPS 地址' }]}>
                        <Input placeholder={barkInfo.baseUrlPlaceholder} maxLength={512} />
                      </Form.Item>
                    </Col>
                    <Col xs={24} md={12}>
                      <Form.Item name="key" label={`${barkInfo.label} ${barkInfo.keyLabel}`} style={{ marginBottom: 0 }}
                        rules={[{ required: enabled && !retainedKey, whitespace: true, message: '请填写推送密钥' }]}>
                        <Input.Password autoComplete="new-password" maxLength={512}
                          placeholder={retainedKey ? '留空保留已保存的密钥' : '输入推送密钥'} />
                      </Form.Item>
                    </Col>
                  </Row>
                </Card>}
                {enabled && current && !current.channels.length &&
                  <Alert type="info" showIcon title="请至少配置一个推送渠道" />}
              </Space>
            </Card>
          </Space>
        </ConfigProvider>
      </Col>

      <Col xs={24} xl={8}>
        <Flex vertical gap="middle">
          <Card size="small">
            <Flex vertical gap="small">
              {error && <Alert type="error" showIcon title={error} />}
              <Flex justify="space-between" align="center" gap="small" wrap>
                <Typography.Text type="secondary">修改后需保存才会生效</Typography.Text>
                <Space wrap>
                  <Button onClick={() => void test()} loading={busy === 'test'} disabled={!enabled || needsQQBinding}>
                    发送测试通知
                  </Button>
                  <Button type="primary" htmlType="submit" loading={busy === 'save'}
                    disabled={enabled && needsQQBinding}>
                    保存设置
                  </Button>
                </Space>
              </Flex>
            </Flex>
          </Card>
          <Card size="small" title="运行状态">
            {savedEnabled
              ? monitoredShops.length
                ? <Space orientation="vertical" size={12} style={{ width: '100%' }}
                  separator={<Divider style={{ margin: 0 }} />}>
                  {monitoredShops.map(shop => <ShopStatusItem key={shop.appId} shop={shop} />)}
                </Space>
                : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无监控中的店铺" />
              : <Typography.Text type="secondary">通知关闭后不再查询和推送。</Typography.Text>}
          </Card>
        </Flex>
      </Col>
    </Row>
  </Form>;
}

/** 复选框里的两行文字：标题加一句说明。 */
function OptionLabel({ title, description, icon }: {
  title: string;
  description?: string;
  icon?: React.ReactNode;
}) {
  return <Flex component="span" vertical>
    <Flex component="span" align="center" gap={6}>
      {icon}
      <Typography.Text strong>{title}</Typography.Text>
    </Flex>
    {description && <Typography.Text type="secondary">{description}</Typography.Text>}
  </Flex>;
}

/** 同时显示微信查询与最近一次推送，便于区分两类失败。 */
function ShopStatusItem({ shop }: { shop: ReturnNotificationShop }) {
  const checked = shop.lastCheckedAt ? new Date(shop.lastCheckedAt).toLocaleString('zh-CN') : '等待查询';
  const hasIssue = Boolean(shop.issue) || shop.deliveries.some(delivery => delivery.issue);
  return <Flex gap={8} align="flex-start">
    <Badge status={hasIssue ? 'warning' : 'success'} />
    <Space orientation="vertical" size={4}>
      <Typography.Text strong>{shop.name}</Typography.Text>
      <Typography.Text type="secondary">最近查询 · {checked}</Typography.Text>
      {shop.deliveries.length > 0 && <Space size={4} wrap>
        {shop.deliveries.map(delivery => {
          const label = delivery.provider === 'qq' ? 'QQ' : 'Bark';
          const color = delivery.state === 'sent' ? 'success' : delivery.state === 'failed' ? 'error' : 'default';
          const sent = delivery.deliveredAt
            ? new Date(delivery.deliveredAt).toLocaleTimeString('zh-CN', { hour12: false })
            : delivery.state === 'failed' ? '失败' : '等待发送';
          return <Tooltip key={delivery.provider} title={delivery.issue}>
            <Tag color={color}>{label} · {sent}</Tag>
          </Tooltip>;
        })}
      </Space>}
      {shop.issue && <Typography.Text type="danger">{shop.issue}</Typography.Text>}
    </Space>
  </Flex>;
}
