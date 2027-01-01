import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CheckSquareFilled,
  BorderOutlined,
  NotificationOutlined,
  QqOutlined,
  ReloadOutlined,
  SendOutlined,
} from '@ant-design/icons';
import {
  Alert,
  Button,
  Card,
  Divider,
  Empty,
  Flex,
  Input,
  Segmented,
  Select,
  Space,
  Spin,
  Switch,
  Table,
  Tag,
  Tooltip,
  Typography,
  message,
} from 'antd';
import { CompactTime } from '../../components/CompactTime';
import { PageHeader } from '../../components/PageHeader';
import { queryKeys } from '../../query/query-keys';
import { extensionApi } from '../../shared/extension-api';
import type {
  ReturnNotificationChannelInput,
  ReturnNotificationOverview,
  ReturnNotificationShop,
} from '../../shared/return-notifications';
import type { ShopScope } from '../../shared/shop-binding';
import { QQNotificationBinding, type ChannelTestFeedback } from './QQNotificationBinding';

const eventHints: Record<string, string> = {
  'after-sale.return': '买家寄回商品，商家确认后退款',
  'after-sale.refund': '无需寄回商品，直接退款',
};

const providerHints: Record<string, string> = {
  qq: '扫码授权机器人，消息实时推送到手机 QQ',
  bark: '通过自建或官方 Bark 服务推送到 iPhone',
};

type ViewMode = 'config' | 'status';

interface DraftConfig {
  events: string[];
  allShops: boolean;
  shopIds: string[];
  qqEnabled: boolean;
  barkEnabled: boolean;
  barkBaseUrl: string;
  barkKey: string;
}

function buildBaselineDraft(overview: ReturnNotificationOverview): DraftConfig {
  const { settings, events, providers } = overview;
  const barkInfo = providers.find(option => option.id === 'bark');
  const savedQQ = settings?.channels.find(channel => channel.provider === 'qq');
  const savedBark = settings?.channels.find(channel => channel.provider === 'bark');
  return {
    events: settings?.events ?? events.map(event => event.id),
    allShops: settings?.allShops ?? true,
    shopIds: settings?.allShops ? [] : settings?.shopIds ?? [],
    qqEnabled: Boolean(savedQQ),
    barkEnabled: Boolean(savedBark),
    barkBaseUrl: savedBark?.baseUrl ?? barkInfo?.defaultBaseUrl ?? '',
    barkKey: '',
  };
}

function sortStrings(values: string[]): string[] {
  return [...new Set(values)].sort();
}

function sameStringList(left: string[], right: string[]): boolean {
  const a = sortStrings(left);
  const b = sortStrings(right);
  return a.length === b.length && a.every((item, index) => item === b[index]);
}

function normalizeBase(url: string): string {
  return url.trim().replace(/\/+$/u, '');
}

/** 退货通知主工作台：Layout 1（页头总览 + 即时总开关 + 分段切换配置与运行监控 + 单渠道独立测试 + 脏态保存条）。 */
export function ReturnNotificationFeature({ scope }: { scope: ShopScope }) {
  const query = useQuery({
    queryKey: queryKeys.returnNotifications.settings(scope),
    queryFn: () => extensionApi.returnNotifications.read(scope),
    retry: false,
    refetchInterval: query => query.state.data?.settings?.enabled ? 15_000 : false,
  });

  if (!query.data) {
    return query.error ? (
      <div className="workspace-page">
        <PageHeader title="退货通知" description="开启后由服务端持续监控微信小店售后并推送，关闭 Chrome 浏览器仍有效。" />
        <Alert
          type="error"
          showIcon
          title={query.error.message}
          action={<Button size="small" onClick={() => void query.refetch()}>重试</Button>}
        />
      </div>
    ) : (
      <Flex justify="center" style={{ paddingBlock: 64 }}><Spin /></Flex>
    );
  }

  if (!query.data.providers.length) {
    return (
      <div className="workspace-page">
        <PageHeader title="退货通知" />
        <Alert type="warning" showIcon title="退货通知服务暂未提供可用推送渠道" />
      </div>
    );
  }

  return (
    <ReturnNotificationWorkbench
      scope={scope}
      overview={query.data}
      refreshing={query.isFetching}
      refreshError={Boolean(query.error)}
      onRefresh={() => void query.refetch()}
    />
  );
}

function ReturnNotificationWorkbench({
  scope,
  overview,
  refreshing,
  refreshError,
  onRefresh,
}: {
  scope: ShopScope;
  overview: ReturnNotificationOverview;
  refreshing: boolean;
  refreshError: boolean;
  onRefresh: () => void;
}) {
  const client = useQueryClient();
  const [view, setView] = useState<ViewMode>('config');
  const [busy, setBusy] = useState<'save' | 'toggle' | 'test-qq' | 'test-bark'>();
  const [actionError, setActionError] = useState<string>();
  const [qqFeedback, setQqFeedback] = useState<ChannelTestFeedback>();
  const [barkFeedback, setBarkFeedback] = useState<ChannelTestFeedback>();

  const baseline = useMemo(() => buildBaselineDraft(overview), [overview]);
  const [draft, setDraft] = useState<DraftConfig>(baseline);

  const savedEnabled = overview.settings?.enabled ?? false;
  const savedBark = overview.settings?.channels.find(channel => channel.provider === 'bark');
  const barkInfo = overview.providers.find(option => option.id === 'bark');
  const retainedBarkKey = Boolean(
    savedBark?.hasKey && savedBark.baseUrl && savedBark.baseUrl === normalizeBase(draft.barkBaseUrl),
  );

  // 未处于脏态时自动同步远端最新快照，避免覆盖用户正在填写的内容。
  const isDirty = useMemo(() => {
    if (!sameStringList(draft.events, baseline.events)) return true;
    if (draft.allShops !== baseline.allShops) return true;
    if (!draft.allShops && !sameStringList(draft.shopIds, baseline.shopIds)) return true;
    if (draft.qqEnabled !== baseline.qqEnabled) return true;
    if (draft.barkEnabled !== baseline.barkEnabled) return true;
    if (draft.barkEnabled && normalizeBase(draft.barkBaseUrl) !== normalizeBase(baseline.barkBaseUrl)) return true;
    if (draft.barkKey.trim().length > 0) return true;
    return false;
  }, [baseline, draft]);

  useEffect(() => {
    if (!isDirty) {
      setDraft(baseline);
    }
  }, [baseline, isDirty]);

  const monitoredShops = overview.settings?.allShops
    ? overview.shops
    : overview.shops.filter(shop => overview.settings?.shopIds.includes(shop.appId));

  const issueShopCount = monitoredShops.filter(
    shop => Boolean(shop.issue) || shop.deliveries.some(delivery => delivery.state === 'failed' || Boolean(delivery.issue)),
  ).length;

  /** 组装当前草稿对应的渠道配置，并返回校验错误（如有）。 */
  function validateAndBuildChannels(requireAtLeastOne: boolean): { channels: ReturnNotificationChannelInput[]; error?: string } {
    const channels: ReturnNotificationChannelInput[] = [];
    if (draft.qqEnabled) {
      if (!overview.qqBound) {
        return { channels: [], error: '已启用 QQ 推送，请先完成扫码绑定后再开启或保存' };
      }
      channels.push({ provider: 'qq' });
    }
    if (draft.barkEnabled) {
      const base = draft.barkBaseUrl.trim();
      const key = draft.barkKey.trim();
      if (!base) {
        return { channels: [], error: '已启用 Bark 推送，请填写推送服务地址' };
      }
      if (!key && !retainedBarkKey) {
        return { channels: [], error: '已启用 Bark 推送，请填写 Bark 设备密钥' };
      }
      channels.push({ provider: 'bark', baseUrl: base, key: key || undefined });
    }
    if (requireAtLeastOne && channels.length === 0) {
      return { channels: [], error: '请至少启用并配置一个推送渠道（QQ 或 Bark）' };
    }
    return { channels };
  }

  function validateRules(requireShops: boolean): string | undefined {
    if (draft.events.length === 0) return '请至少选择一种通知事件类型';
    if (requireShops && !draft.allShops && draft.shopIds.length === 0) {
      return '请至少选择一家要监控的店铺，或切换为「全部店铺」';
    }
    return undefined;
  }

  async function saveSettings(nextEnabled: boolean, source: 'save' | 'toggle') {
    setActionError(undefined);
    if (source === 'toggle' && !nextEnabled) {
      // 暂停监控时保留已保存的规则与已配好的渠道，立即生效。
      const preservedChannels: ReturnNotificationChannelInput[] = [];
      for (const ch of overview.settings?.channels ?? []) {
        if (ch.provider === 'qq' && overview.qqBound) preservedChannels.push({ provider: 'qq' });
        if (ch.provider === 'bark' && ch.baseUrl && ch.hasKey) {
          preservedChannels.push({ provider: 'bark', baseUrl: ch.baseUrl });
        }
      }
      setBusy('toggle');
      try {
        await extensionApi.returnNotifications.save(scope, {
          enabled: false,
          allShops: overview.settings?.allShops ?? draft.allShops,
          shopIds: overview.settings?.allShops ? [] : (overview.settings?.shopIds ?? []),
          events: overview.settings?.events?.length ? overview.settings.events : overview.events.map(e => e.id),
          channels: preservedChannels,
        });
        await client.invalidateQueries({ queryKey: queryKeys.returnNotifications.settings(scope), exact: true });
        message.success('已暂停退货通知监控');
      } catch (failure) {
        setActionError(failure instanceof Error ? failure.message : '暂停监控失败');
      } finally {
        setBusy(undefined);
      }
      return;
    }

    const ruleError = validateRules(nextEnabled);
    if (ruleError) {
      setView('config');
      setActionError(ruleError);
      return;
    }
    const { channels, error: channelError } = validateAndBuildChannels(nextEnabled);
    if (channelError) {
      setView('config');
      setActionError(channelError);
      return;
    }

    setBusy(source);
    try {
      await extensionApi.returnNotifications.save(scope, {
        enabled: nextEnabled,
        allShops: draft.allShops,
        shopIds: draft.allShops ? [] : draft.shopIds,
        events: draft.events,
        channels,
      });
      setDraft(current => ({ ...current, barkKey: '' }));
      await client.invalidateQueries({ queryKey: queryKeys.returnNotifications.settings(scope), exact: true });
      message.success(source === 'toggle' ? '已开启退货通知监控' : '退货通知配置已保存');
    } catch (failure) {
      const text = failure instanceof Error ? failure.message : '保存退货通知配置失败';
      setActionError(text);
    } finally {
      setBusy(undefined);
    }
  }

  async function testSingleChannel(provider: 'qq' | 'bark') {
    if (provider === 'qq') {
      setQqFeedback(undefined);
      if (!overview.qqBound) {
        setQqFeedback({ type: 'error', text: '请先扫码绑定 QQ 机器人' });
        return;
      }
      setBusy('test-qq');
      try {
        await extensionApi.returnNotifications.test(scope, { provider: 'qq' });
        setQqFeedback({ type: 'success', text: 'QQ 测试通知已发送，请在手机 QQ 确认接收情况' });
      } catch (failure) {
        setQqFeedback({ type: 'error', text: failure instanceof Error ? failure.message : 'QQ 测试通知发送失败' });
      } finally {
        setBusy(undefined);
      }
      return;
    }

    setBarkFeedback(undefined);
    const baseUrl = draft.barkBaseUrl.trim();
    const key = draft.barkKey.trim();
    if (!baseUrl) {
      setBarkFeedback({ type: 'error', text: '请填写 Bark 推送服务地址' });
      return;
    }
    if (!key && !retainedBarkKey) {
      setBarkFeedback({ type: 'error', text: '请填写 Bark 设备密钥' });
      return;
    }
    setBusy('test-bark');
    try {
      await extensionApi.returnNotifications.test(scope, {
        provider: 'bark',
        baseUrl,
        key: key || undefined,
      });
      setBarkFeedback({ type: 'success', text: 'Bark 测试通知已发送，请在 iPhone 确认接收情况' });
    } catch (failure) {
      setBarkFeedback({ type: 'error', text: failure instanceof Error ? failure.message : 'Bark 测试通知发送失败' });
    } finally {
      setBusy(undefined);
    }
  }

  function toggleEvent(eventId: string) {
    setActionError(undefined);
    setDraft(current => {
      const exists = current.events.includes(eventId);
      const nextEvents = exists ? current.events.filter(id => id !== eventId) : [...current.events, eventId];
      return { ...current, events: nextEvents };
    });
  }

  const qqProvider = overview.providers.find(p => p.id === 'qq');
  const barkProvider = barkInfo;

  return (
    <div className="workspace-page">
      <PageHeader
        title="退货通知"
        description="开启后由服务端持续监控微信小店售后并推送，关闭 Chrome 浏览器仍有效。"
        meta={(
          <Space size={8} wrap>
            <Segmented<ViewMode>
              aria-label="退货通知视图切换"
              value={view}
              onChange={setView}
              options={[
                { value: 'config', label: '通知配置' },
                { value: 'status', label: '运行监控' },
              ]}
            />
            {!savedEnabled ? (
              <span className="workspace-meta-badge">已暂停</span>
            ) : issueShopCount > 0 ? (
              <button
                type="button"
                className="workspace-meta-badge workspace-meta-badge--danger"
                onClick={() => setView('status')}
              >
                {issueShopCount} 家异常 · 查看
              </button>
            ) : (
              <span className="workspace-meta-badge">
                监控中 · {monitoredShops.length} 家店正常
              </span>
            )}
          </Space>
        )}
        extra={(
          <Space size={10} align="center">
            <Typography.Text type="secondary">
              {savedEnabled ? '监控已开启' : '监控已暂停'}
            </Typography.Text>
            <Switch
              aria-label="接收售后通知"
              checked={savedEnabled}
              loading={busy === 'toggle'}
              disabled={busy === 'save'}
              onChange={checked => void saveSettings(checked, 'toggle')}
            />
          </Space>
        )}
      />

      {refreshError && (
        <Alert type="warning" showIcon title="暂时无法刷新退货通知状态，当前显示最近一次读取结果" />
      )}
      {actionError && <Alert type="error" showIcon title={actionError} closable={{ onClose: () => setActionError(undefined) }} />}

      {view === 'config' ? (
        <div className="workspace-narrow">
          <Space orientation="vertical" size="large" style={{ width: '100%' }}>
            {/* 1. 推送渠道区：每渠道一张扁平独立卡片，开关、配置、单渠测试就地完成 */}
            <section style={{ display: 'grid', gap: 12 }}>
              <Flex justify="space-between" align="baseline" wrap gap={8}>
                <Typography.Text strong style={{ fontSize: 14 }}>推送渠道</Typography.Text>
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  可同时启用多个渠道，每个渠道均可单独发送测试通知
                </Typography.Text>
              </Flex>

              {qqProvider && (
                <div className="workspace-channel-card">
                  <div className="workspace-channel-card__header">
                    <Space size={12} align="start">
                      <QqOutlined style={{ fontSize: 18, color: '#2563EB', marginTop: 2 }} />
                      <div>
                        <Space size={8} wrap>
                          <Typography.Text strong>{qqProvider.label}</Typography.Text>
                          <Tag variant="outlined" color={overview.qqBound ? 'success' : 'default'}>
                            {overview.qqBound ? '已绑定' : '未绑定'}
                          </Tag>
                        </Space>
                        <div>
                          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                            {providerHints.qq}
                          </Typography.Text>
                        </div>
                      </div>
                    </Space>
                    <Switch
                      aria-label="启用 QQ 推送"
                      checked={draft.qqEnabled}
                      onChange={checked => {
                        setActionError(undefined);
                        setDraft(current => ({ ...current, qqEnabled: checked }));
                      }}
                    />
                  </div>
                  {(draft.qqEnabled || overview.qqBound) && (
                    <div className="workspace-channel-card__body">
                      <QQNotificationBinding
                        scope={scope}
                        bound={overview.qqBound}
                        busy={busy === 'save' || busy === 'toggle'}
                        onBound={() => setDraft(current => ({ ...current, qqEnabled: true }))}
                        onRemoved={() => {
                          setQqFeedback(undefined);
                          setDraft(current => ({ ...current, qqEnabled: false }));
                        }}
                        onTest={() => void testSingleChannel('qq')}
                        testLoading={busy === 'test-qq'}
                        testFeedback={qqFeedback}
                      />
                    </div>
                  )}
                </div>
              )}

              {barkProvider && (
                <div className="workspace-channel-card">
                  <div className="workspace-channel-card__header">
                    <Space size={12} align="start">
                      <NotificationOutlined style={{ fontSize: 18, color: '#2563EB', marginTop: 2 }} />
                      <div>
                        <Space size={8} wrap>
                          <Typography.Text strong>{barkProvider.label}</Typography.Text>
                          <Tag variant="outlined" color={retainedBarkKey ? 'success' : 'default'}>
                            {retainedBarkKey ? '已配置' : '待配置'}
                          </Tag>
                        </Space>
                        <div>
                          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                            {providerHints.bark}（需要公开 HTTPS 地址）
                          </Typography.Text>
                        </div>
                      </div>
                    </Space>
                    <Switch
                      aria-label="启用 Bark 推送"
                      checked={draft.barkEnabled}
                      onChange={checked => {
                        setActionError(undefined);
                        setDraft(current => ({ ...current, barkEnabled: checked }));
                      }}
                    />
                  </div>
                  {draft.barkEnabled && (
                    <div className="workspace-channel-card__body">
                      <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
                        <div className="workspace-form-grid">
                          <label style={{ display: 'grid', gap: 6 }}>
                            <Typography.Text strong>推送服务地址</Typography.Text>
                            <Input
                              aria-label="Bark 推送服务地址"
                              value={draft.barkBaseUrl}
                              placeholder={barkProvider.baseUrlPlaceholder}
                              maxLength={512}
                              onChange={event => {
                                setBarkFeedback(undefined);
                                setDraft(current => ({ ...current, barkBaseUrl: event.target.value }));
                              }}
                            />
                          </label>
                          <label style={{ display: 'grid', gap: 6 }}>
                            <Typography.Text strong>
                              {barkProvider.label} {barkProvider.keyLabel}
                            </Typography.Text>
                            <Input.Password
                              aria-label="Bark 设备密钥"
                              autoComplete="new-password"
                              maxLength={512}
                              value={draft.barkKey}
                              placeholder={retainedBarkKey ? '留空保留已保存的密钥' : '输入设备密钥'}
                              onChange={event => {
                                setBarkFeedback(undefined);
                                setDraft(current => ({ ...current, barkKey: event.target.value }));
                              }}
                            />
                          </label>
                        </div>
                        <Space wrap>
                          <Button
                            size="small"
                            icon={<SendOutlined />}
                            loading={busy === 'test-bark'}
                            disabled={busy === 'save' || busy === 'toggle'}
                            onClick={() => void testSingleChannel('bark')}
                          >
                            发送测试
                          </Button>
                          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                            直接使用当前输入地址与密钥发送测试，无需先保存
                          </Typography.Text>
                        </Space>
                        {barkFeedback && <Alert type={barkFeedback.type} showIcon title={barkFeedback.text} />}
                      </Space>
                    </div>
                  )}
                </div>
              )}
            </section>

            {/* 2. 通知规则卡片：触发事件 + 监控店铺整合在一张卡内 */}
            <Card title="通知规则">
              <div>
                <Typography.Text strong style={{ display: 'block', marginBottom: 10 }}>
                  触发事件
                </Typography.Text>
                <div className="workspace-choice-grid">
                  {overview.events.map(event => {
                    const checked = draft.events.includes(event.id);
                    return (
                      <button
                        key={event.id}
                        type="button"
                        role="checkbox"
                        aria-checked={checked}
                        className={`workspace-choice-tile${checked ? ' workspace-choice-tile--active' : ''}`}
                        onClick={() => toggleEvent(event.id)}
                      >
                        <span style={{ fontSize: 16, color: checked ? '#2563EB' : '#9CA3AF', lineHeight: 1.2 }}>
                          {checked ? <CheckSquareFilled /> : <BorderOutlined />}
                        </span>
                        <span style={{ display: 'grid', gap: 2 }}>
                          <Typography.Text strong>{event.label}</Typography.Text>
                          {eventHints[event.id] && (
                            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                              {eventHints[event.id]}
                            </Typography.Text>
                          )}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <Divider style={{ margin: '18px 0' }} />

              <div style={{ display: 'grid', gap: 12 }}>
                <Flex justify="space-between" align="center" wrap gap={10}>
                  <div>
                    <Typography.Text strong style={{ display: 'block' }}>监控店铺</Typography.Text>
                    <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                      {draft.allShops ? '当前及今后新绑定的微信小店都会自动纳入监控' : '只监控下方选中的微信小店'}
                    </Typography.Text>
                  </div>
                  <Segmented<'all' | 'selected'>
                    aria-label="监控店铺范围"
                    value={draft.allShops ? 'all' : 'selected'}
                    onChange={mode => {
                      setActionError(undefined);
                      setDraft(current => ({ ...current, allShops: mode === 'all' }));
                    }}
                    options={[
                      { value: 'all', label: '全部店铺' },
                      { value: 'selected', label: '指定店铺' },
                    ]}
                  />
                </Flex>
                {!draft.allShops && (
                  <Select
                    mode="multiple"
                    allowClear
                    aria-label="选择要监控的店铺"
                    placeholder="选择一家或多家微信小店…"
                    value={draft.shopIds}
                    style={{ width: '100%' }}
                    options={overview.shops.map(shop => ({ value: shop.appId, label: shop.name }))}
                    onChange={shopIds => {
                      setActionError(undefined);
                      setDraft(current => ({ ...current, shopIds }));
                    }}
                  />
                )}
              </div>
            </Card>

            {/* 3. 脏态感知吸底保存条：仅在配置有修改时出现 */}
            {isDirty && (
              <div className="workspace-save-bar">
                <Typography.Text strong>
                  有未保存的配置修改{!savedEnabled ? '（保存后打开右上角开关即可开始监控）' : ''}
                </Typography.Text>
                <Space>
                  <Button
                    disabled={busy === 'save'}
                    onClick={() => {
                      setDraft(baseline);
                      setActionError(undefined);
                    }}
                  >
                    放弃修改
                  </Button>
                  <Button
                    type="primary"
                    loading={busy === 'save'}
                    onClick={() => void saveSettings(savedEnabled, 'save')}
                  >
                    保存配置
                  </Button>
                </Space>
              </div>
            )}
          </Space>
        </div>
      ) : (
        <Card>
          <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
            <div className="workspace-toolbar">
              <Space wrap size={8}>
                <Typography.Text strong className="tabular-nums">
                  已监控 {monitoredShops.length} 家店铺
                </Typography.Text>
                {issueShopCount > 0 ? (
                  <Tag variant="outlined" color="warning" className="tabular-nums">{issueShopCount} 家有异常</Tag>
                ) : (
                  <Tag variant="outlined" color="success">全部正常</Tag>
                )}
              </Space>
              <Button icon={<ReloadOutlined />} loading={refreshing} onClick={onRefresh}>
                刷新状态
              </Button>
            </div>

            {!savedEnabled && (
              <Alert
                type="info"
                showIcon
                title="当前售后监控已暂停，打开右上角开关后服务端将自动开始轮询。"
              />
            )}

            <Table<ReturnNotificationShop>
              rowKey="appId"
              size="small"
              pagination={false}
              scroll={{ x: 760 }}
              dataSource={monitoredShops}
              locale={{
                emptyText: (
                  <Empty image={Empty.PRESENTED_IMAGE_SIMPLE}
                    description={overview.shops.length === 0 ? '尚未绑定微信小店' : '当前监控范围下暂无店铺'}
                  />
                ),
              }}
              columns={[
                {
                  title: '店铺名称',
                  dataIndex: 'name',
                  width: 180,
                  ellipsis: true,
                  render: (name: string) => <span style={{ fontWeight: 500 }}>{name}</span>,
                },
                {
                  title: '监控状态',
                  width: 108,
                  render: (_, shop) => {
                    const hasIssue = Boolean(shop.issue)
                      || shop.deliveries.some(delivery => delivery.state === 'failed' || Boolean(delivery.issue));
                    return (
                      <Tag variant="outlined" color={hasIssue ? 'warning' : 'success'}>
                        {hasIssue ? '需处理' : '正常'}
                      </Tag>
                    );
                  },
                },
                {
                  title: '最近查询',
                  width: 142,
                  render: (_, shop) => shop.lastCheckedAt
                    ? <CompactTime value={shop.lastCheckedAt} />
                    : <Typography.Text type="secondary">等待查询</Typography.Text>,
                },
                {
                  title: '渠道最近推送',
                  width: 240,
                  render: (_, shop) => shop.deliveries.length > 0 ? (
                    <Space size={6} wrap>
                      {shop.deliveries.map(delivery => {
                        const label = delivery.provider === 'qq' ? 'QQ' : 'Bark';
                        const color = delivery.state === 'sent' ? 'success' : delivery.state === 'failed' ? 'error' : 'default';
                        const sent = delivery.deliveredAt
                          ? new Date(delivery.deliveredAt).toLocaleTimeString('zh-CN', { hour12: false })
                          : delivery.state === 'failed' ? '失败' : '待发';
                        return (
                          <Tooltip key={delivery.provider} title={delivery.issue}>
                            <Tag variant="outlined" color={color} className="tabular-nums">
                              {label} · {sent}
                            </Tag>
                          </Tooltip>
                        );
                      })}
                    </Space>
                  ) : (
                    <Typography.Text type="secondary">暂无推送记录</Typography.Text>
                  ),
                },
                {
                  title: '异常说明',
                  ellipsis: true,
                  render: (_, shop) => {
                    const issues = [
                      shop.issue,
                      ...shop.deliveries.map(d => d.issue),
                    ].filter((text): text is string => Boolean(text));
                    return issues.length > 0
                      ? <Typography.Text type="danger">{issues.join('；')}</Typography.Text>
                      : '—';
                  },
                },
              ]}
            />
          </Space>
        </Card>
      )}
    </div>
  );
}
