import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Card, Popconfirm, Popover, Select, Space, Table, Tag, Typography } from 'antd';
import { DeleteOutlined, QuestionCircleOutlined, ReloadOutlined } from '@ant-design/icons';
import { PageHeader } from '../../components/PageHeader';
import { queryKeys } from '../../query/query-keys';
import {
  DRAFT_BOX_PAGE_SIZE, DRAFT_BOX_SORT_FIELDS, draftBoxStatusLabels,
  type DraftBoxDeleteItem, type DraftBoxFilter, type DraftBoxRow, type DraftBoxSort, type DraftBoxStatus,
} from '../../shared/draft-box';
import { extensionApi } from '../../shared/extension-api';
import { serverSortColumn, sortFromColumn } from '../../shared/table-sort-columns';
import type { Account } from '../../shared/types';

const outcomes = { deleted: '已删除', skipped: '已跳过', failed: '删除失败', unconfirmed: '待确认' };
const filterOptions = [
  { value: 'all', label: '全部状态' },
  ...Object.entries(draftBoxStatusLabels).map(([value, label]) => ({ value, label })),
];

export default function DraftBoxPage({ accounts, selectedAccount, onShopChange, embedded }: {
  accounts: Account[];
  selectedAccount?: string;
  onShopChange: (id: string) => void;
  embedded?: boolean;
}) {
  const account = accounts.find(item => item.id === selectedAccount) ?? accounts[0];
  return (
    <div className="workspace-page">
      {!embedded && (
        <PageHeader
          title="草稿箱"
          description="查看微信小店当前草稿状态，并支持一键全选与清理失效草稿（状态 8）。"
        />
      )}
      {account
        ? <ShopDraftBox key={account.id} account={account} accounts={accounts} onShopChange={onShopChange} />
        : <Alert showIcon title="请先在店铺管理中绑定微信小店" type="info" />}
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
  const [cursors, setCursors] = useState(['']);
  const [sort, setSort] = useState<DraftBoxSort>();
  const cursor = cursors.at(-1)!;
  const client = useQueryClient();
  const drafts = useQuery({
    queryKey: queryKeys.draftBox.list(accountId, filter, cursor, sort),
    queryFn: () => extensionApi.draftBox.list(accountId, filter, cursor, sort),
    staleTime: 30_000,
    refetchOnWindowFocus: false,
    retry: false,
  });
  const selectAll = useMutation({
    mutationFn: async () => {
      const ids = new Set<string>();
      const visited = new Set<string>();
      let next: string | null = '';
      let failedReads = 0;
      // 显式全选时才遍历全部候选，后端仍按页返回，避免把整店草稿放进一条消息。
      while (next !== null && !visited.has(next)) {
        visited.add(next);
        const page = await extensionApi.draftBox.list(accountId, filter, next, sort);
        for (const row of page.rows) if (row.deletable) ids.add(row.productId);
        failedReads += page.failedReads;
        next = page.nextCursor;
      }
      return { ids: [...ids], failedReads };
    },
    onSuccess: ({ ids }) => setSelection(ids),
  });
  const refresh = useMutation({
    mutationFn: () => extensionApi.draftBox.refresh(accountId),
    onSuccess: async () => {
      setCursors(['']);
      setSelection([]);
      selectAll.reset();
      await client.invalidateQueries({ queryKey: queryKeys.draftBox.account(accountId), refetchType: 'none' });
      if (!cursor) await drafts.refetch();
    },
  });
  const remove = useMutation({
    mutationFn: async (ids: string[]) => {
      const results: DraftBoxDeleteItem[] = [];
      // 跨页选中的草稿分批提交，已完成的删除结果在后续请求失败时仍可查看。
      for (let offset = 0; offset < ids.length; offset += DRAFT_BOX_PAGE_SIZE) {
        const batch = ids.slice(offset, offset + DRAFT_BOX_PAGE_SIZE);
        try {
          results.push(...await extensionApi.draftBox.delete(accountId, batch));
        } catch (error) {
          const message = error instanceof Error ? error.message : '删除请求未完成';
          results.push(...batch.map(productId => ({ productId, outcome: 'unconfirmed' as const, message })));
          for (const productId of ids.slice(offset + batch.length)) {
            results.push({ productId, outcome: 'skipped', message: '前一批请求未完成' });
          }
          break;
        }
      }
      return results;
    },
    onSettled: async () => {
      setSelection([]);
      setCursors(['']);
      selectAll.reset();
      await Promise.all([
        client.invalidateQueries({ queryKey: queryKeys.draftBox.account(accountId), refetchType: 'none' }),
        client.invalidateQueries({ queryKey: ['productCopy', 'publishingRecords'] }),
        client.invalidateQueries({ queryKey: queryKeys.productCopy.createdProducts(accountId) }),
        client.invalidateQueries({ queryKey: ['productCopy', 'createdProductsForCopy'] }),
        client.invalidateQueries({ queryKey: ['productCopy', 'createdProduct', accountId] }),
      ]);
      if (!cursor) await drafts.refetch();
    },
  });

  const rows = drafts.data?.rows ?? [];
  const nextCursor = drafts.data?.nextCursor;
  const hasNext = Boolean(nextCursor && !cursors.includes(nextCursor));
  const results = remove.data ?? [];
  const removed = results.filter(item => item.outcome === 'deleted').length;
  const issues = results.filter(item => item.outcome !== 'deleted' || item.message);
  const working = refresh.isPending || remove.isPending || selectAll.isPending;
  const busy = working || drafts.isFetching;
  const error = remove.error ?? selectAll.error ?? refresh.error ?? drafts.error;

  return (
    <Card>
      <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
        <div className="workspace-toolbar">
          <Space wrap>
            <Select
              aria-label="店铺"
              value={accountId}
              style={{ width: 170 }}
              disabled={working}
              options={accounts.map(item => ({ label: item.name, value: item.id }))}
              onChange={onShopChange}
            />
            <Select<DraftBoxFilter>
              aria-label="草稿状态"
              value={filter}
              options={filterOptions}
              style={{ width: 150 }}
              disabled={working}
              onChange={value => { setFilter(value); setCursors(['']); setSelection([]); remove.reset(); selectAll.reset(); }}
            />
            <Button
              icon={<ReloadOutlined />}
              loading={drafts.isFetching || refresh.isPending}
              disabled={working}
              onClick={() => refresh.mutate()}
            >
              刷新草稿
            </Button>
          </Space>

          <Space wrap size="small">
            <Button
              disabled={busy || (!rows.some(row => row.deletable) && !hasNext && cursors.length === 1)}
              loading={selectAll.isPending}
              onClick={() => selectAll.mutate()}
            >
              全选失效草稿
            </Button>
            <Popconfirm
              title={`永久删除「${account.name}」的 ${selection.length} 条失效草稿？`}
              description="微信小店中的草稿删除后无法恢复。"
              okText="删除"
              cancelText="取消"
              okButtonProps={{ danger: true }}
              onConfirm={() => remove.mutate(selection)}
            >
              <Button danger icon={<DeleteOutlined />} disabled={busy || selection.length === 0} loading={remove.isPending}>
                删除所选（{selection.length}）
              </Button>
            </Popconfirm>
            <Popover
              trigger="click"
              title="什么是失效草稿（状态 8）？"
              content={(
                <div style={{ maxWidth: 300 }}>
                  商品曾经提交审核但未通过，需要修改后再重新创建上架。插件仅允许清理仍处于状态 8 的失效草稿，防止误删审核中或正常草稿。
                </div>
              )}
            >
              <Button type="text" size="small" aria-label="查看失效草稿说明" icon={<QuestionCircleOutlined />}>
                仅可删状态 8
              </Button>
            </Popover>
          </Space>
        </div>

        {error && <Alert showIcon type="error" title={error.message} />}
        {Boolean(drafts.data?.failedReads) && (
          <Alert showIcon type="warning" title={`${drafts.data?.failedReads} 条草稿详情读取失败`} />
        )}
        {Boolean(selectAll.data?.failedReads) && (
          <Alert showIcon type="warning" title={`全选时有 ${selectAll.data?.failedReads} 条草稿详情读取失败`} />
        )}
        {remove.data && (
          <Alert
            showIcon
            type={issues.length ? 'warning' : 'success'}
            title={`已删除 ${removed} 条失效草稿`}
            description={issues.length > 0 && (
              <ul style={{ margin: 0, paddingLeft: 18 }}>
                {issues.map(item => (
                  <li key={item.productId}>
                    {item.productId} · {outcomes[item.outcome]}{item.message && `：${item.message}`}
                  </li>
                ))}
              </ul>
            )}
          />
        )}

        <Table<DraftBoxRow>
          size="small"
          tableLayout="fixed"
          scroll={{ x: 680 }}
          rowKey="productId"
          dataSource={rows}
          loading={drafts.isFetching}
          pagination={false}
          onChange={(_, _filters, sorter, action) => {
            if (action.action !== 'sort' || working) return;
            setSort(sortFromColumn(sorter, DRAFT_BOX_SORT_FIELDS));
            setCursors(['']);
          }}
          locale={{ emptyText: hasNext ? '本页没有匹配的草稿，可继续查看下一页' : '本页没有匹配的草稿' }}
          rowSelection={{
            selectedRowKeys: selection,
            preserveSelectedRowKeys: true,
            onChange: keys => setSelection(keys.map(String)),
            getCheckboxProps: row => ({ disabled: busy || !row.deletable }),
          }}
          columns={[
            { title: '商品', dataIndex: 'title', ellipsis: true, ...serverSortColumn('title', sort) },
            {
              title: '微信商品 ID',
              width: 175,
              dataIndex: 'productId',
              ...serverSortColumn('productId', sort),
              render: (id: string) => <Typography.Text className="tabular-nums" copyable>{id}</Typography.Text>,
            },
            {
              title: '草稿状态',
              width: 175,
              ...serverSortColumn('state', sort),
              render: (_, row) => (
                <Tag variant="outlined" color={statusColors[row.state]}>
                  {draftBoxStatusLabels[row.state]}{row.editStatus === undefined ? '' : `（${row.editStatus}）`}
                </Tag>
              ),
            },
          ]}
        />

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
          <Typography.Text type="secondary" className="tabular-nums">
            本页 {rows.length} 条{selection.length > 0 ? ` · 已选 ${selection.length} 条` : ''}
          </Typography.Text>
          <Space size={10}>
            <Button disabled={busy || cursors.length === 1} onClick={() => setCursors(items => items.slice(0, -1))}>
              上一页
            </Button>
            <Typography.Text type="secondary" className="tabular-nums">第 {cursors.length} 页</Typography.Text>
            <Button disabled={busy || !hasNext} onClick={() => {
              if (nextCursor) setCursors(items => [...items, nextCursor]);
            }}>
              下一页
            </Button>
          </Space>
        </div>
      </Space>
    </Card>
  );
}

const statusColors: Partial<Record<DraftBoxStatus, string>> = {
  reviewing: 'processing', rejected: 'error', failed: 'warning', approved: 'success',
};
