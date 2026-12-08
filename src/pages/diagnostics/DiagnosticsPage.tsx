import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Card, Input, Select, Space, Table, Tag, Typography } from 'antd';
import type { DiagnosticEntry, DiagnosticFilter } from '../../shared/diagnostic-log';
import { extensionApi } from '../../shared/extension-api';

const levels = { info: '信息', warn: '警告', error: '错误' };
const domains = { productCopy: '采集与上货', productAudit: '草稿与提审', store: '店铺', system: '系统',
  orders: '订单', compliance: '合规', scheduler: '任务' };
const options = (labels: Record<string, string>) => Object.entries(labels).map(([value, label]) => ({ value, label }));

export default function DiagnosticsPage() {
  const [filter, setFilter] = useState<DiagnosticFilter>({});
  const [hours, setHours] = useState<number>();
  const entries = useQuery({
    queryKey: ['diagnostics', filter, hours],
    queryFn: () => extensionApi.diagnostics.list({ ...filter, since: hours ? Date.now() - hours * 3_600_000 : undefined }),
    refetchInterval: 5000,
  });
  const data = entries.data ?? [];

  function exportLogs() {
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `lister-logs-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return <div className="workspace-page">
    {entries.error && <Alert type="error" title={entries.error.message} />}
    <Card title="诊断日志" extra={<Button disabled={!data.length} onClick={exportLogs}>导出筛选结果</Button>}>
      <Space wrap style={{ marginBottom: 12 }}>
        <Select aria-label="日志时间" placeholder="最近 7 天" allowClear value={hours} onChange={setHours}
          options={[{ value: 1, label: '最近 1 小时' }, { value: 24, label: '最近 24 小时' }]} style={{ width: 130 }} />
        <Select aria-label="日志功能" placeholder="全部功能" allowClear value={filter.domain}
          onChange={domain => setFilter(previous => ({ ...previous, domain }))} options={options(domains)} style={{ width: 145 }} />
        <Select aria-label="日志级别" placeholder="全部级别" allowClear value={filter.level}
          onChange={level => setFilter(previous => ({ ...previous, level }))} options={options(levels)} style={{ width: 130 }} />
        <Input.Search aria-label="搜索日志" placeholder="商品 ID、任务 ID 或关键字" allowClear
          onSearch={search => setFilter(previous => ({ ...previous, search }))} style={{ width: 255 }} />
        <Button onClick={() => void entries.refetch()}>刷新</Button>
      </Space>
      <Table<DiagnosticEntry> rowKey={row => row.id!} dataSource={data} loading={entries.isPending}
        size="small" scroll={{ x: 760 }} pagination={{ pageSize: 20 }}
        columns={[
          { title: '时间', width: 165, render: (_, row) => new Date(row.timestamp).toLocaleString('zh-CN') },
          { title: '级别', width: 80, render: (_, row) => <Tag color={row.level === 'error' ? 'red' : row.level === 'warn' ? 'orange' : 'blue'}>{levels[row.level]}</Tag> },
          { title: '功能', width: 120, render: (_, row) => domains[row.domain] },
          { title: '事件', render: (_, row) => <div style={{ overflowWrap: 'anywhere' }}>
            <div>{row.message}</div>
            <Typography.Text type="secondary">{row.component}
              {Object.entries(row.metadata).map(([key, value]) => ` · ${key}=${value}`)}
            </Typography.Text>
          </div> },
        ]} />
    </Card>
  </div>;
}
