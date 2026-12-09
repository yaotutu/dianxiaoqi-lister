import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Checkbox, Collapse, Popover, Select, Space, Tag, Tooltip } from 'antd';
import { ExclamationCircleOutlined, PlayCircleOutlined, QuestionCircleOutlined, ReloadOutlined, StopOutlined } from '@ant-design/icons';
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

/** Manager 的单账号提审视图使用父级账号。Lister 在同一处工具栏提供店铺选择。 */
export default function ProductAuditPage({ accounts, selectedAccount, onShopChange }: {
  accounts: Account[];
  selectedAccount?: string;
  onShopChange: (id: string) => void;
}) {
  const accountId = accounts.find(account => account.id === selectedAccount)?.id ?? accounts[0]?.id;
  return (
    <div className="workspace-page">
      {accountId
        ? <ShopAudit key={accountId} accountId={accountId} accounts={accounts} onShopChange={onShopChange} />
        : <Alert title="请先在店铺管理中绑定微信小店" type="info" />}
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
    queryKey: runsKey, queryFn: () => audit.runs(accountId), retry: false,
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
    <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', paddingTop: 10 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8, flexShrink: 0 }}>
        <span style={{ fontWeight: 500 }}>执行记录</span>
        <Space wrap size="small">
          <Checkbox checked={failuresOnly} onChange={event => setFailuresOnly(event.target.checked)}>只看失败和待确认</Checkbox>
          <Button size="small" type="text" icon={<ReloadOutlined />} aria-label="刷新执行记录"
          onClick={() => { void runs.refetch(); void quota.refetch(); }} />
        </Space>
      </div>
      <div style={{ flex: 1, overflow: 'auto', minHeight: 0 }}>
        {logDays.length === 0 ? (
          <div style={{ color: '#999', textAlign: 'center', padding: 32 }}>{failuresOnly ? '暂无失败或待确认记录' : '暂无记录'}</div>
        ) : (
          <Collapse size="small"
            activeKey={logDays.filter(([day]) => openedDays[day] ?? day === today).map(([day]) => day)}
            onChange={keys => setOpenedDays(Object.fromEntries(logDays.map(([day]) => [day, keys.includes(day)])))}
            items={logDays.map(([day, batches]) => ({
              key: day,
              label: day === today ? `今天 · ${day}` : day,
              children: [...batches.values()].map(({ run, rows }) => {
                const productRows = rows.filter(({ log }) => log.productId);
                const taskRows = rows.filter(({ log }) => !log.productId);
                const taskDetails = taskRows.map(({ log, key, timestamp }) => (
                  <div key={key} style={{ display: 'flex', gap: 8, paddingBlock: 3 }}>
                    <time>{timeFormat.format(timestamp)}</time>
                    <span>{log.message}</span>
                  </div>
                ));
                return (
                  <section key={run.id} style={{ paddingBlock: 6 }}>
                    <div style={{ color: '#595959', fontSize: 12, paddingBlock: 6, borderBottom: '1px solid #f0f0f0' }}>
                      批次开始于 {dayFormat.format(run.startedAt)} {timeFormat.format(run.startedAt)}
                    </div>
                    {productRows.map(({ log, key, timestamp }) => {
                      const { productId } = log;
                      const failed = log.outcome === 'failed' || log.outcome === 'unconfirmed';
                      return (
                        <div key={key} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '4px 10px',
                          padding: '8px 0', borderBottom: '1px solid #f0f0f0' }}>
                          <span title={productId} style={{ flex: '1 1 170px', overflowWrap: 'anywhere' }}>
                            {log.productTitle || productId}
                          </span>
                          {log.editStatus !== undefined && <Tag color={log.editStatus === 8 ? 'orange' : 'default'}>
                            编辑状态 {log.editStatus}
                          </Tag>}
                          <strong style={{ color: failed ? '#ad4e00' : '#1677ff' }}>{actionLabel(log)}</strong>
                          {log.publication && <Tag>{publicationLabels[log.publication.state]}</Tag>}
                          <span style={{ flex: '2 1 200px', color: failed ? '#ad4e00' : '#595959', overflowWrap: 'anywhere' }}>
                            {[log.message, log.publication?.auditRemark].filter(Boolean).join('；')}
                          </span>
                          <time style={{ color: '#595959', fontSize: 12 }}>{timeFormat.format(timestamp)}</time>
                          {productId && !log.operation && <Button type="link" size="small" disabled={run.state === 'running' || check.isPending}
                            onClick={() => check.mutate({ runId: run.id, productId })}>查审</Button>}
                        </div>
                      );
                    })}
                    {productRows.length && taskRows.length ? (
                      <details style={{ paddingBlock: 6, color: '#595959', fontSize: 12 }}>
                        <summary>任务过程</summary>
                        {taskDetails}
                      </details>
                    ) : taskDetails}
                  </section>
                );
              }),
            }))}
          />
        )}
      </div>
    </div>
  );

  return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
      <div style={{ flexShrink: 0, borderBottom: '1px solid #f0f0f0', paddingBottom: 10 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <Select aria-label="店铺" value={accountId} onChange={onShopChange} style={{ width: 160 }}
            options={accounts.map(account => ({ label: account.name, value: account.id }))} />
          <Space wrap>
            <Space size={4}>
              <Checkbox checked={deleteFailedDrafts} disabled={start.isPending || Boolean(activeRun)}
                onChange={event => setDeleteFailedDrafts(event.target.checked)}>
                删除状态 8 的草稿
              </Checkbox>
              <Popover trigger="click" title="状态 8 是什么意思？" content={
                <div style={{ maxWidth: 300 }}>
                  商品曾经提交审核但未通过。原草稿需要修改后才能重新上架，直接重复提审没有意义。
                  勾选后，任务按草稿顺序处理，遇到仍为状态 8 的失效草稿就清理。
                </div>
              }>
                <Button type="text" size="small" aria-label="查看状态 8 说明" icon={<QuestionCircleOutlined />} />
              </Popover>
            </Space>
            <Tooltip title={quota.error?.message ?? quotaTagText}><Tag color={quotaTagColor}>{quotaTagText}</Tag></Tooltip>
            <Button type="primary" icon={<PlayCircleOutlined />} onClick={() => start.mutate()}
              loading={start.isPending || Boolean(activeRun)} disabled={runs.isPending || (quota.data?.quota === 0 && !deleteFailedDrafts)}>
              开始提审
            </Button>
            {activeRun && <Button danger icon={<StopOutlined />} loading={stop.isPending} onClick={() => stop.mutate(activeRun.id)}>停止</Button>}
          </Space>
        </div>
        {error && <Alert style={{ marginTop: 10 }} type="error" title={error.message} />}
        {activeRun && (
          <Alert style={{ marginTop: 10 }} type="info" showIcon icon={<ExclamationCircleOutlined />}
            title={`任务执行中，已提审 ${displayedSubmittedCount} 个，已清理 ${displayedDeletedCount} 个`} />
        )}
        {latest && !activeRun && (result || latest.message) && (
          <Alert style={{ marginTop: 10 }} type={latest.state === 'failed' ? 'error' : latest.state === 'completed' ? 'success' : 'warning'} showIcon
            title={<Space wrap>
              {result && <>
                <span>扫描 {result.scanned}</span>
                {result.submitted > 0 && <Tag color="success">提审成功 {result.submitted}</Tag>}
                {result.deleted > 0 && <Tag color="success">已删除 {result.deleted}</Tag>}
                {result.kept > 0 && <Tag color="orange">保留草稿 {result.kept}</Tag>}
                {result.skipped > 0 && <Tag>跳过 {result.skipped}</Tag>}
                {result.errors > 0 && <Tag color="error">错误 {result.errors}</Tag>}
              </>}
              {latest.message && <span>{latest.message}</span>}
            </Space>} />
        )}
      </div>
      {renderExecutionLogs()}
    </div>
  );
}
