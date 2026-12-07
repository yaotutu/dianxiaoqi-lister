import { Fragment, useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Checkbox, Divider, Popover, Select, Space, Tag, Tooltip } from 'antd';
import { ExclamationCircleOutlined, PlayCircleOutlined, QuestionCircleOutlined, ReloadOutlined, StopOutlined } from '@ant-design/icons';
import { queryKeys } from '../../query/query-keys';
import { extensionApi } from '../../shared/extension-api';
import type { Account } from '../../shared/types';
import { publicationLabels } from '../product-copy/ManualPublication';

const audit = extensionApi.productAudit;

/** Manager 的单账号提审视图使用父级账号。Lister 在同一处工具栏提供店铺选择。 */
export default function ProductAuditPage({ accounts }: { accounts: Account[] }) {
  const [selectedAccount, setSelectedAccount] = useState<string>();
  const accountId = accounts.find(account => account.id === selectedAccount)?.id ?? accounts[0]?.id;
  return (
    <div className="workspace-page">
      {accountId
        ? <ShopAudit key={accountId} accountId={accountId} accounts={accounts} onShopChange={setSelectedAccount} />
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
  const logs = (runs.data ?? []).flatMap(run => [...run.items].reverse().map(log => ({ run, log })));
  const displayedSubmittedCount = activeRun?.items.filter(item => item.outcome === 'submitted').length ?? 0;
  const quotaTagText = quota.data ? `剩余配额 ${quota.data.quota}/${quota.data.total}` : '尚未获取提审配额';
  const quotaTagColor = quota.data ? (quota.data.quota > 0 ? 'green' : 'red') : 'default';

  // 沿用 Manager 的执行日志布局：最新在上，批次间分隔，失败原因写在对应条目下。
  const renderExecutionLogs = () => (
    <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', paddingTop: 10 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8, flexShrink: 0 }}>
        <span style={{ fontWeight: 500 }}>执行记录</span>
        <Button size="small" type="text" icon={<ReloadOutlined />} aria-label="刷新执行记录"
          onClick={() => { void runs.refetch(); void quota.refetch(); }} />
      </div>
      <div style={{ flex: 1, overflow: 'auto', minHeight: 0 }}>
        {logs.length === 0 ? (
          <div style={{ color: '#999', textAlign: 'center', padding: 32 }}>暂无记录</div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ color: '#bbb', fontSize: 11, textAlign: 'center' }}>最新</div>
            {logs.map(({ run, log }, index) => {
              const showDivider = index > 0 && run.id !== logs[index - 1]?.run.id;
              const isSuccess = log.outcome === 'submitted' || log.outcome === 'deleted';
              const kept = log.outcome === 'failed';
              const deletion = log.operation === 'delete';
              const actionLabel = log.outcome === 'deleted' ? '已删除' : deletion && kept ? '清理失败' : log.outcome === 'skipped' ? '跳过' : log.outcome === 'unconfirmed' ? '待确认' : kept ? '保留' : '提审';
              return (
                <Fragment key={`${run.id}:${log.productId}`}>
                  {showDivider && <Divider style={{ margin: '4px 0' }} />}
                  <div style={{
                    padding: '8px 12px',
                    borderRadius: 6,
                    background: isSuccess ? '#f6ffed' : kept ? '#fff7e6' : '#fff2f0',
                    borderLeft: `3px solid ${isSuccess ? '#b7eb8f' : kept ? '#ffd591' : '#ffccc7'}`,
                  }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span style={{ fontSize: 11, fontWeight: 600, color: kept ? '#fa8c16' : '#1677ff' }}>{actionLabel}</span>
                      <span style={{ flex: 1, fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {log.productTitle || log.productId}
                      </span>
                      {log.publication && <Tag>{publicationLabels[log.publication.state]}</Tag>}
                      <span style={{ color: '#bbb', fontSize: 11, whiteSpace: 'nowrap', flexShrink: 0 }}>
                        {new Date(log.timestamp ?? run.startedAt).toLocaleTimeString('zh-CN')}
                      </span>
                      {!deletion && <Button type="link" size="small" disabled={run.state === 'running' || check.isPending}
                        onClick={() => check.mutate({ runId: run.id, productId: log.productId })}>查审</Button>}
                    </div>
                    {(log.message || log.publication?.auditRemark) && (
                      <div style={{ color: '#cf1322', fontSize: 12, marginTop: 4, lineHeight: 1.6, wordBreak: 'break-all' }}>
                        {[log.message, log.publication?.auditRemark].filter(Boolean).join('；')}
                      </div>
                    )}
                  </div>
                </Fragment>
              );
            })}
          </div>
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
                  勾选后，本次任务会先清理仍为状态 8 的失效草稿。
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
            title={`任务执行中，已提审 ${displayedSubmittedCount} 个，已清理 ${activeRun.result?.deleted ?? 0} 个`} />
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
