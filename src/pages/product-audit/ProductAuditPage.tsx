import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Card, Checkbox, Collapse, Popover, Select, Space, Tag, Tooltip, Typography } from 'antd';
import { ExclamationCircleOutlined, PlayCircleOutlined, QuestionCircleOutlined, ReloadOutlined, StopOutlined } from '@ant-design/icons';
import { PageHeader } from '../../components/PageHeader';
import { queryKeys } from '../../query/query-keys';
import { extensionApi } from '../../shared/extension-api';
import type { ProductAuditRun, ProductAuditRunItem } from '../../shared/product-audit';
import type { Account } from '../../shared/types';
import { publicationLabels } from '../product-copy/ManualPublication';

const audit = extensionApi.productAudit;

function actionLabel(log: ProductAuditRunItem): string {
  if (log.operation === 'delete') {
    const labels = { running: '删除中', deleted: '已删除', failed: '删除失败', skipped: '删除跳过', unconfirmed: '删除待确认' };
    return labels[log.outcome as keyof typeof labels] ?? '删除草稿';
  }
  if (log.operation === 'task') return '任务';
  if (log.operation === 'scan') return log.outcome === 'failed' ? '读取失败' : '草稿扫描';
  if (log.operation === 'quota') return '查询额度';
  if (log.operation === 'check') return log.outcome === 'failed' ? '查审失败' : '查询审核';
  const labels = { running: '提审中', submitted: '已提审', skipped: '提审跳过', failed: '提审失败', unconfirmed: '提审待确认' };
  return labels[log.outcome as keyof typeof labels] ?? '提审';
}

const dayFormat = new Intl.DateTimeFormat('sv-SE', { year: 'numeric', month: '2-digit', day: '2-digit' });
const timeFormat = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
type AuditLogRow = { key: number; timestamp: number; log: ProductAuditRunItem };

/** 按实际发生日期分组。批次内沿用后台的追加顺序。 */
function groupExecutionLogs(runs: ProductAuditRun[], failuresOnly: boolean) {
  const days = new Map<string, Map<string, { run: ProductAuditRun; rows: AuditLogRow[] }>>();
  for (const run of runs) {
    const rows = [...run.items];
    if (run.state === 'running' && run.pendingProductId) rows.push({
      productId: run.pendingProductId, productTitle: run.pendingProductTitle, editStatus: run.pendingEditStatus,
      operation: run.pendingOperation, outcome: 'running', timestamp: run.pendingStartedAt,
    });
    rows.forEach((log, key) => {
      if (failuresOnly && log.outcome !== 'failed' && log.outcome !== 'unconfirmed' && log.publication?.state !== 'rejected') return;
      const timestamp = log.timestamp ?? run.startedAt;
      const day = dayFormat.format(timestamp);
      const batches = days.get(day) ?? new Map();
      const batch = batches.get(run.id) ?? { run, rows: [] };
      batch.rows.push({ key, timestamp, log });
      batches.set(run.id, batch);
      days.set(day, batches);
    });
  }
  return [...days].sort(([left], [right]) => right.localeCompare(left));
}

/** 商品提审：统一使用 Card 工作台表面，支持嵌入上货中心或独立渲染。 */
export default function ProductAuditPage({ accounts, selectedAccount, onShopChange, embedded }: {
  accounts: Account[];
  selectedAccount?: string;
  onShopChange: (id: string) => void;
  embedded?: boolean;
}) {
  const accountId = accounts.find(account => account.id === selectedAccount)?.id ?? accounts[0]?.id;
  return (
    <div className="workspace-page">
      {!embedded && (
        <PageHeader
          title="商品提审"
          description="按店铺剩余额度批量提交草稿审核，并按日期分组记录每条商品处理明细。"
        />
      )}
      {accountId
        ? <ShopAudit key={accountId} accountId={accountId} accounts={accounts} onShopChange={onShopChange} />
        : <Alert showIcon title="请先在店铺管理中绑定微信小店" type="info" />}
    </div>
  );
}

function ShopAudit({ accountId, accounts, onShopChange }: {
  accountId: string;
  accounts: Account[];
  onShopChange: (id: string) => void;
}) {
  const client = useQueryClient();
  const [deleteFailedDrafts, setDeleteFailedDrafts] = useState(false);
  const [failuresOnly, setFailuresOnly] = useState(false);
  const [openedDays, setOpenedDays] = useState<Record<string, boolean>>({});
  const runsKey = queryKeys.productAudit.runs(accountId);
  const quotaKey = queryKeys.productAudit.quota(accountId);
  const runs = useQuery({
    queryKey: runsKey,
    queryFn: () => audit.runs(accountId),
    retry: false,
    refetchInterval: query => query.state.data?.some(run => run.state === 'running') ? 5_000 : false,
  });
  const quota = useQuery({ queryKey: quotaKey, queryFn: () => audit.quota(accountId), retry: false });
  const latest = runs.data?.[0];
  const activeRun = latest?.state === 'running' ? latest : undefined;

  useEffect(() => audit.onChanged(event => {
    if (event.accountId === accountId) void client.invalidateQueries({ queryKey: queryKeys.productAudit.runs(accountId) });
  }), [accountId, client]);
  useEffect(() => {
    if (latest && !activeRun) void client.invalidateQueries({ queryKey: queryKeys.productAudit.quota(accountId) });
  }, [accountId, client, latest?.id, latest?.state]);

  const start = useMutation({
    mutationFn: () => audit.start(accountId, deleteFailedDrafts),
    onSuccess: () => client.invalidateQueries({ queryKey: runsKey }),
  });
  const stop = useMutation({ mutationFn: (runId: string) => audit.stop(accountId, runId) });
  const check = useMutation({
    mutationFn: ({ runId, productId }: { runId: string; productId: string }) => audit.check(accountId, runId, productId),
    onSuccess: () => client.invalidateQueries({ queryKey: runsKey }),
  });
  const error = start.error ?? stop.error ?? check.error ?? runs.error;
  const result = latest?.result;
  const logDays = groupExecutionLogs(runs.data ?? [], failuresOnly);
  const today = dayFormat.format(Date.now());
  const displayedSubmittedCount = activeRun?.items.filter(item => item.outcome === 'submitted').length ?? 0;
  const displayedDeletedCount = activeRun?.items.filter(item => item.outcome === 'deleted').length ?? 0;
  const quotaTagText = quota.data ? `剩余配额 ${quota.data.quota}/${quota.data.total}` : '尚未获取提审配额';
  const quotaTagColor = quota.data ? (quota.data.quota > 0 ? 'green' : 'red') : 'default';

  const renderExecutionLogs = () => (
    <Card
      size="small"
      title="执行记录"
      extra={(
        <Space wrap size="small">
          <Checkbox checked={failuresOnly} onChange={event => setFailuresOnly(event.target.checked)}>
            只看失败和待确认
          </Checkbox>
          <Button
            size="small"
            type="text"
            icon={<ReloadOutlined />}
            aria-label="刷新执行记录"
            onClick={() => { void runs.refetch(); void quota.refetch(); }}
          />
        </Space>
      )}
    >
      {logDays.length === 0 ? (
        <div style={{ color: 'var(--text-muted)', textAlign: 'center', padding: 32 }}>
          {failuresOnly ? '暂无失败或待确认记录' : '暂无提审执行记录'}
        </div>
      ) : (
        <Collapse
          size="small"
          activeKey={logDays.filter(([day]) => openedDays[day] ?? day === today).map(([day]) => day)}
          onChange={keys => setOpenedDays(Object.fromEntries(logDays.map(([day]) => [day, keys.includes(day)])))}
          items={logDays.map(([day, batches]) => ({
            key: day,
            label: <span className="tabular-nums">{day === today ? `今天 · ${day}` : day}</span>,
            children: [...batches.values()].map(({ run, rows }) => {
              const productRows = rows.filter(({ log }) => log.productId);
              const taskRows = rows.filter(({ log }) => !log.productId);
              const taskDetails = taskRows.map(({ log, key, timestamp }) => (
                <div key={key} style={{ display: 'flex', gap: 10, paddingBlock: 3 }}>
                  <time className="tabular-nums" style={{ color: 'var(--text-muted)' }}>
                    {timeFormat.format(timestamp)}
                  </time>
                  <span>{log.message}</span>
                </div>
              ));
              return (
                <section key={run.id} style={{ paddingBlock: 6 }}>
                  <div
                    className="tabular-nums"
                    style={{ color: 'var(--text-secondary)', fontSize: 12, paddingBlock: 6, borderBottom: '1px solid #E5E7EB' }}
                  >
                    批次开始于 {dayFormat.format(run.startedAt)} {timeFormat.format(run.startedAt)}
                  </div>
                  {productRows.map(({ log, key, timestamp }) => {
                    const { productId } = log;
                    const failed = log.outcome === 'failed' || log.outcome === 'unconfirmed';
                    return (
                      <div
                        key={key}
                        style={{
                          display: 'flex',
                          flexWrap: 'wrap',
                          alignItems: 'center',
                          gap: '4px 10px',
                          padding: '8px 0',
                          borderBottom: '1px solid #F3F4F6',
                        }}
                      >
                        <span title={productId} style={{ flex: '1 1 180px', overflowWrap: 'anywhere', fontWeight: 500 }}>
                          {log.productTitle || productId}
                        </span>
                        {log.editStatus !== undefined && (
                          <Tag color={log.editStatus === 8 ? 'orange' : 'default'}>
                            编辑状态 {log.editStatus}
                          </Tag>
                        )}
                        <strong style={{ color: failed ? '#B45309' : '#2563EB' }}>{actionLabel(log)}</strong>
                        {log.publication && <Tag>{publicationLabels[log.publication.state]}</Tag>}
                        <span style={{ flex: '2 1 200px', color: failed ? '#B45309' : 'var(--text-secondary)', overflowWrap: 'anywhere' }}>
                          {[log.message, log.publication?.auditRemark].filter(Boolean).join('；')}
                        </span>
                        <time className="tabular-nums" style={{ color: 'var(--text-muted)', fontSize: 12 }}>
                          {timeFormat.format(timestamp)}
                        </time>
                        {productId && !log.operation && (
                          <Button
                            type="link"
                            size="small"
                            disabled={run.state === 'running' || check.isPending}
                            onClick={() => check.mutate({ runId: run.id, productId })}
                          >查审</Button>
                        )}
                      </div>
                    );
                  })}
                  {productRows.length && taskRows.length ? (
                    <Collapse
                      ghost
                      size="small"
                      style={{ marginTop: 4 }}
                      items={[
                        {
                          key: 'task',
                          label: <Typography.Text type="secondary" style={{ fontSize: 12 }}>任务过程（{taskRows.length}）</Typography.Text>,
                          children: taskDetails,
                        },
                      ]}
                    />
                  ) : taskDetails}
                </section>
              );
            }),
          }))}
        />
      )}
    </Card>
  );

  return (
    <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
      <Card>
        <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
          <div className="workspace-toolbar">
            <Space wrap>
              <Select
                aria-label="店铺"
                value={accountId}
                onChange={onShopChange}
                style={{ width: 170 }}
                options={accounts.map(account => ({ label: account.name, value: account.id }))}
              />
              <Tooltip title={quota.error?.message ?? quotaTagText}>
                <Tag color={quotaTagColor} className="tabular-nums">{quotaTagText}</Tag>
              </Tooltip>
            </Space>

            <Space wrap>
              <Space size={4}>
                <Checkbox
                  checked={deleteFailedDrafts}
                  disabled={start.isPending || Boolean(activeRun)}
                  onChange={event => setDeleteFailedDrafts(event.target.checked)}
                >
                  删除状态 8 的草稿
                </Checkbox>
                <Popover
                  trigger="click"
                  title="状态 8 是什么意思？"
                  content={(
                    <div style={{ maxWidth: 300 }}>
                      商品曾经提交审核但未通过。原草稿需要修改后才能重新上架，直接重复提审没有意义。
                      勾选后，任务按草稿顺序处理，遇到仍为状态 8 的失效草稿就清理。
                    </div>
                  )}
                >
                  <Button type="text" size="small" aria-label="查看状态 8 说明" icon={<QuestionCircleOutlined />} />
                </Popover>
              </Space>
              <Button
                type="primary"
                icon={<PlayCircleOutlined />}
                onClick={() => start.mutate()}
                loading={start.isPending || Boolean(activeRun)}
                disabled={runs.isPending || (quota.data?.quota === 0 && !deleteFailedDrafts)}
              >
                开始提审
              </Button>
              {activeRun && (
                <Button danger icon={<StopOutlined />} loading={stop.isPending} onClick={() => stop.mutate(activeRun.id)}>
                  停止
                </Button>
              )}
            </Space>
          </div>

          {error && <Alert showIcon type="error" title={error.message} />}
          {activeRun && (
            <Alert
              type="info"
              showIcon
              icon={<ExclamationCircleOutlined />}
              title={`任务执行中，已提审 ${displayedSubmittedCount} 个，已清理 ${displayedDeletedCount} 个`}
            />
          )}
          {latest && !activeRun && (result || latest.message) && (
            <Alert
              type={latest.state === 'failed' ? 'error' : latest.state === 'completed' ? 'success' : 'warning'}
              showIcon
              title={(
                <Space wrap className="tabular-nums">
                  {result && (
                    <>
                      <span>扫描 {result.scanned}</span>
                      {result.submitted > 0 && <Tag color="success">提审成功 {result.submitted}</Tag>}
                      {result.deleted > 0 && <Tag color="success">已删除 {result.deleted}</Tag>}
                      {result.kept > 0 && <Tag color="orange">保留草稿 {result.kept}</Tag>}
                      {result.skipped > 0 && <Tag>跳过 {result.skipped}</Tag>}
                      {result.errors > 0 && <Tag color="error">错误 {result.errors}</Tag>}
                    </>
                  )}
                  {latest.message && <span>{latest.message}</span>}
                </Space>
              )}
            />
          )}
        </Space>
      </Card>
      {renderExecutionLogs()}
    </Space>
  );
}
