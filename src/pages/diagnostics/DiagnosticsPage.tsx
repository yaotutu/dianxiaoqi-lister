import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Card, Input, Select, Space, Table, Tag, Typography } from 'antd';
import { DownloadOutlined, ReloadOutlined } from '@ant-design/icons';
import { CompactTime } from '../../components/CompactTime';
import { PageHeader } from '../../components/PageHeader';
import type { DiagnosticEntry, DiagnosticFilter } from '../../shared/diagnostic-log';
import { extensionApi } from '../../shared/extension-api';
import { compareTableNumber, compareTableText } from '../../shared/table-sort';

const levels = { info: '信息', warn: '警告', error: '错误' };
const levelOrder = { info: 0, warn: 1, error: 2 };
const domains = {
  productCopy: '采集与上货', productAudit: '草稿与提审', store: '店铺', system: '系统',
  orders: '订单', compliance: '合规', scheduler: '任务',
};
const options = (labels: Record<string, string>) => Object.entries(labels).map(([value, label]) => ({ value, label }));
const eventText = (row: DiagnosticEntry) => [row.message, row.metadata.reason].filter(Boolean).join(' · ');
const productId = (row: DiagnosticEntry) => row.metadata.copyId ?? row.metadata.productId;
const durationMs = (row: DiagnosticEntry) => typeof row.metadata.durationMs === 'number' ? row.metadata.durationMs : undefined;

const traceFields = new Set(['copyId', 'productId', 'runId', 'taskId', 'requestId', 'accountId']);

const fieldLabels: Record<string, string> = {
  channel: '操作', copyId: '来源商品 ID', productId: '商品 ID', accountId: '店铺 ID',
  shopAppId: '微信店铺 AppID', taskId: '任务 ID', runId: '执行 ID', requestId: '请求 ID',
  errorCode: '错误码', errcode: '错误码', httpStatus: 'HTTP 状态', status: '状态',
  endpoint: '接口', stage: '阶段', errorKind: '错误类型', reason: '原因',
  durationMs: '耗时（毫秒）', imageIndex: '图片序号', imageCount: '图片总数',
  role: '图片用途', imageSource: '图片来源', imageHost: '图片域名',
};

export default function DiagnosticsPage() {
  const [filter, setFilter] = useState<DiagnosticFilter>({});
  const [searchText, setSearchText] = useState('');
  const [hours, setHours] = useState<number>();
  const entries = useQuery({
    queryKey: ['diagnostics', filter, hours],
    queryFn: () => extensionApi.diagnostics.list({ ...filter, since: hours ? Date.now() - hours * 3_600_000 : undefined }),
    refetchInterval: 5000,
  });
  const data = entries.data ?? [];

  function trace(value: string) {
    setSearchText(value);
    // 追踪同一对象时一起显示开始、结束和失败记录。
    setFilter({ search: value });
  }

  function exportLogs() {
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `lister-logs-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <div className="workspace-page">
      <PageHeader
        title="诊断日志"
        meta={<span className="workspace-meta-badge">{data.length} 条</span>}
        description="按时间、功能域与商品/任务 ID 追踪采集、上货及微信接口调用详情。"
        extra={(
          <Button icon={<DownloadOutlined />} disabled={!data.length} onClick={exportLogs}>
            导出筛选结果
          </Button>
        )}
      />
      {entries.error && <Alert showIcon type="error" title={entries.error.message} />}
      <Card>
        <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
          <div className="workspace-toolbar">
            <Space wrap>
              <Select
                aria-label="日志时间"
                placeholder="最近 7 天"
                allowClear
                value={hours}
                onChange={setHours}
                options={[{ value: 1, label: '最近 1 小时' }, { value: 24, label: '最近 24 小时' }]}
                style={{ width: 130 }}
              />
              <Select
                aria-label="日志功能"
                placeholder="全部功能"
                allowClear
                value={filter.domain}
                onChange={domain => setFilter(previous => ({ ...previous, domain }))}
                options={options(domains)}
                style={{ width: 145 }}
              />
              <Select
                aria-label="日志级别"
                placeholder="全部级别"
                allowClear
                value={filter.level}
                onChange={level => setFilter(previous => ({ ...previous, level }))}
                options={options(levels)}
                style={{ width: 130 }}
              />
              <Input.Search
                aria-label="搜索日志"
                placeholder="商品 ID、任务 ID 或关键字…"
                allowClear
                value={searchText}
                onChange={event => setSearchText(event.target.value)}
                onSearch={search => setFilter(previous => ({ ...previous, search }))}
                style={{ width: 255 }}
              />
              <Button icon={<ReloadOutlined />} onClick={() => void entries.refetch()}>刷新</Button>
            </Space>
          </div>
          <Table<DiagnosticEntry>
            rowKey={row => row.id!}
            dataSource={data}
            loading={entries.isPending}
            size="small"
            tableLayout="fixed"
            scroll={{ x: 1120 }}
            expandable={{
              rowExpandable: row => Boolean(Object.keys(row.metadata).length),
              expandRowByClick: true,
              expandedRowRender: row => (
                <Space orientation="vertical" size="small" style={{ width: '100%', overflowWrap: 'anywhere' }}>
                  <Typography.Text copyable={{ text: JSON.stringify(row, null, 2) }}>复制这条日志 JSON</Typography.Text>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 260px), 1fr))', gap: '4px 16px' }}>
                    {Object.entries(row.metadata).map(([key, value]) => (
                      <div key={key}>
                        <Typography.Text type="secondary" title={key}>{fieldLabels[key] ?? key} </Typography.Text>
                        {traceFields.has(key)
                          ? <Typography.Link className="tabular-nums" onClick={() => trace(String(value))}>{String(value)}</Typography.Link>
                          : <Typography.Text className="tabular-nums">{String(value)}</Typography.Text>}
                      </div>
                    ))}
                  </div>
                </Space>
              ),
            }}
            pagination={{ pageSize: 20 }}
            columns={[
              {
                title: '时间',
                key: 'timestamp',
                width: 142,
                defaultSortOrder: 'descend',
                sorter: (a, b) => a.timestamp - b.timestamp,
                render: (_, row) => <CompactTime value={row.timestamp} />,
              },
              {
                title: '级别',
                key: 'level',
                width: 76,
                sorter: (a, b) => levelOrder[a.level] - levelOrder[b.level],
                render: (_, row) => (
                  <Tag color={row.level === 'error' ? 'red' : row.level === 'warn' ? 'orange' : 'blue'}>
                    {levels[row.level]}
                  </Tag>
                ),
              },
              {
                title: '功能',
                key: 'domain',
                width: 110,
                sorter: (a, b) => compareTableText(domains[a.domain], domains[b.domain]),
                render: (_, row) => domains[row.domain],
              },
              {
                title: '事件 / 失败原因',
                key: 'event',
                ellipsis: true,
                sorter: (a, b) => compareTableText(eventText(a), eventText(b)),
                render: (_, row) => eventText(row),
              },
              {
                title: '来源商品 / 商品 ID',
                key: 'productId',
                width: 176,
                ellipsis: { showTitle: false },
                sorter: (a, b) => compareTableText(String(productId(a) ?? ''), String(productId(b) ?? '')),
                render: (_, row) => {
                  const id = productId(row);
                  return id === undefined ? '—' : (
                    <Typography.Link
                      className="tabular-nums"
                      title={`筛选商品 ${id}`}
                      onClick={event => { event.stopPropagation(); trace(String(id)); }}
                    >
                      {String(id)}
                    </Typography.Link>
                  );
                },
              },
              {
                title: '操作 / 阶段',
                width: 210,
                ellipsis: true,
                render: (_, row) => [
                  row.metadata.channel ?? row.metadata.stage ?? row.component,
                  row.metadata.imageIndex !== undefined ? `图 ${row.metadata.imageIndex}/${row.metadata.imageCount ?? '?'}` : undefined,
                ].filter(Boolean).join(' · '),
              },
              {
                title: '错误码 / 状态',
                width: 120,
                ellipsis: true,
                render: (_, row) => (
                  <span className="tabular-nums">
                    {[
                      row.metadata.errorCode ?? row.metadata.errcode,
                      row.metadata.httpStatus ?? row.metadata.status,
                    ].filter(value => value !== undefined).join(' / ') || '—'}
                  </span>
                ),
              },
              {
                title: '耗时',
                key: 'durationMs',
                width: 88,
                sorter: (a, b) => compareTableNumber(durationMs(a), durationMs(b)),
                render: (_, row) => (
                  <span className="tabular-nums">
                    {row.metadata.durationMs === undefined ? '—' : `${row.metadata.durationMs} ms`}
                  </span>
                ),
              },
            ]}
          />
        </Space>
      </Card>
    </div>
  );
}
