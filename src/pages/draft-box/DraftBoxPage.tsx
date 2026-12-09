import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Card, Popconfirm, Select, Space, Table, Tag, Typography } from 'antd';
import { queryKeys } from '../../query/query-keys';
import { draftBoxStatusLabels, type DraftBoxFilter, type DraftBoxRow, type DraftBoxStatus } from '../../shared/draft-box';
import { extensionApi } from '../../shared/extension-api';
import type { Account } from '../../shared/types';

const outcomes = { deleted: '已删除', skipped: '已跳过', failed: '删除失败', unconfirmed: '待确认' };
const filterOptions = [
  { value: 'all', label: '全部状态' },
  ...Object.entries(draftBoxStatusLabels).map(([value, label]) => ({ value, label })),
];

export default function DraftBoxPage({ accounts, selectedAccount, onShopChange }: {
  accounts: Account[];
  selectedAccount?: string;
  onShopChange: (id: string) => void;
}) {
  const account = accounts.find(item => item.id === selectedAccount) ?? accounts[0];
  return (
    <div className="workspace-page">
      {account
        ? <ShopDraftBox key={account.id} account={account} accounts={accounts} onShopChange={onShopChange} />
        : <Alert title="请先在店铺管理中绑定微信小店" type="info" />}
    </div>
  );
}

/** 换店铺或筛选条件时清空选择，删除操作只提交当前表格明确选中的商品。 */
function ShopDraftBox({ account, accounts, onShopChange }: {
  account: Account;
  accounts: Account[];
  onShopChange: (id: string) => void;
}) {
  const accountId = account.id;
  const [filter, setFilter] = useState<DraftBoxFilter>('all');
  const [selection, setSelection] = useState<string[]>([]);
  const client = useQueryClient();
  const drafts = useQuery({
    queryKey: queryKeys.draftBox.list(accountId, filter),
    queryFn: () => extensionApi.draftBox.list(accountId, filter),
    staleTime: 30_000,
    refetchOnWindowFocus: false,
    retry: false,
  });
  const remove = useMutation({
    mutationFn: (ids: string[]) => extensionApi.draftBox.delete(accountId, ids),
    onSettled: async () => {
      setSelection([]);
      await Promise.all([
        client.invalidateQueries({ queryKey: queryKeys.draftBox.account(accountId) }),
        client.invalidateQueries({ queryKey: ['productCopy', 'publishingRecords'] }),
        client.invalidateQueries({ queryKey: queryKeys.productCopy.createdProducts(accountId) }),
        client.invalidateQueries({ queryKey: ['productCopy', 'createdProductsForCopy'] }),
        client.invalidateQueries({ queryKey: ['productCopy', 'createdProduct', accountId] }),
      ]);
    },
  });

  const rows = drafts.data?.rows ?? [];
  const available = rows.filter(row => row.deletable).map(row => row.productId);
  const selected = selection.filter(id => available.includes(id));
  const results = remove.data ?? [];
  const removed = results.filter(item => item.outcome === 'deleted').length;
  const issues = results.filter(item => item.outcome !== 'deleted' || item.message);
  const busy = remove.isPending || drafts.isFetching;
  const error = remove.error ?? drafts.error;

  return (
    <Card title="草稿箱" extra={
      <Space wrap>
        <Select aria-label="店铺" value={accountId} style={{ width: 160 }} disabled={remove.isPending}
          options={accounts.map(item => ({ label: item.name, value: item.id }))} onChange={onShopChange} />
        <Select<DraftBoxFilter> aria-label="草稿状态" value={filter} options={filterOptions} style={{ width: 140 }}
          disabled={remove.isPending} onChange={value => { setFilter(value); setSelection([]); remove.reset(); }} />
        <Button loading={drafts.isFetching} disabled={remove.isPending} onClick={() => { void drafts.refetch(); }}>刷新</Button>
      </Space>
    }>
      <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
        {error && <Alert type="error" title={error.message} />}
        {Boolean(drafts.data?.failedReads) && <Alert type="warning" title={`${drafts.data?.failedReads} 条草稿详情读取失败`} />}
        {remove.data && <Alert type={issues.length ? 'warning' : 'success'} title={`已删除 ${removed} 条草稿`}
          description={issues.length > 0 && <ul>{issues.map(item => (
            <li key={item.productId}>{item.productId} · {outcomes[item.outcome]}{item.message && `：${item.message}`}</li>
          ))}</ul>} />}
        <Space wrap>
          <Button disabled={busy || available.length === 0} onClick={() => setSelection(available)}>全选可删除草稿</Button>
          <Popconfirm title={`永久删除「${account.name}」的 ${selected.length} 条失效草稿？`}
            description="微信小店中的草稿删除后无法恢复。"
            okText="删除" cancelText="取消" okButtonProps={{ danger: true }} onConfirm={() => remove.mutate(selected)}>
            <Button danger disabled={busy || selected.length === 0} loading={remove.isPending}>删除所选（{selected.length}）</Button>
          </Popconfirm>
          <Typography.Text type="secondary">仅状态 8 的失效草稿可删除</Typography.Text>
        </Space>
        <Table<DraftBoxRow> size="small" tableLayout="fixed" scroll={{ x: 680 }} rowKey="productId" dataSource={rows} loading={drafts.isFetching} pagination={{ pageSize: 15 }}
          rowSelection={{
            selectedRowKeys: selected,
            onChange: keys => setSelection(keys.map(String)),
            getCheckboxProps: row => ({ disabled: busy || !row.deletable }),
          }}
          columns={[
            { title: '商品', dataIndex: 'title', ellipsis: true },
            { title: '微信商品 ID', width: 165, dataIndex: 'productId' },
            {
              title: '草稿状态', width: 170, render: (_, row) => (
                <Tag color={statusColors[row.state]}>{draftBoxStatusLabels[row.state]}{row.editStatus === undefined ? '' : `（${row.editStatus}）`}</Tag>
              ),
            },
          ]} />
      </Space>
    </Card>
  );
}

const statusColors: Partial<Record<DraftBoxStatus, string>> = {
  reviewing: 'processing', rejected: 'error', failed: 'warning', approved: 'success',
};
