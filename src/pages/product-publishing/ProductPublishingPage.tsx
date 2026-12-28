import { useEffect, useState } from 'react';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Card, Collapse, Descriptions, Drawer, Select, Space, Spin, Table, Tag, Timeline, Typography } from 'antd';
import { queryKeys } from '../../query/query-keys';
import { extensionApi } from '../../shared/extension-api';
import { DEFAULT_PUBLISHING_SORT, PUBLISHING_SORT_FIELDS } from '../../shared/table-sort';
import { serverSortColumn, sortFromColumn } from '../../shared/table-sort-columns';
import type { Account, ProductPublishingStatus, ProductPublishingSummary } from '../../shared/types';
import type { PublishedProductSyncStatus } from '../../shared/published-products';
import ManualPublication, { publicationLabels } from '../product-copy/ManualPublication';

interface Props {
  accounts: Account[];
}

const attemptLabels: Record<ProductPublishingStatus, string> = {
  running: '上传中',
  created: '草稿已创建',
  existing: '已有草稿',
  failed: '上传失败',
  interrupted: '上传中断',
  deleted: '草稿已删除',
};

function publishedSyncLabel(sync?: PublishedProductSyncStatus) {
  if (!sync?.state) return;
  const status = sync.state === 'online' ? '已上架' : '已下架';
  switch (sync.phase) {
    case 'synced': return `${status}，货源已同步`;
    case 'missingSource': return `${status}，缺货源`;
    case 'error': return `${status}，同步需处理`;
    default: return `${status}，待同步`;
  }
}

/** 上架记录页：专心展示各店铺上传流水、类目转换明细以及草稿提审/查审/删除操作。 */
export default function ProductPublishingPage({ accounts }: Props) {
  const client = useQueryClient();
  const [filter, setFilter] = useState<string>();
  const [storeFilter, setStoreFilter] = useState<string>();
  const [statusFilter, setStatusFilter] = useState<ProductPublishingStatus>();
  const [selected, setSelected] = useState<string>();
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState(DEFAULT_PUBLISHING_SORT);
  const [loadProductOptions, setLoadProductOptions] = useState(false);
  const [productInput, setProductInput] = useState('');
  const [productSearch, setProductSearch] = useState('');
  const [selectedProductLabel, setSelectedProductLabel] = useState<string>();

  useEffect(() => {
    const timer = setTimeout(() => setProductSearch(productInput.trim()), 250);
    return () => clearTimeout(timer);
  }, [productInput]);

  // 下拉框只加载匹配关键词的候选项，选择后保留标签以供继续筛选。
  const products = useQuery({
    queryKey: queryKeys.productCopy.publishingProductSearch(productSearch, storeFilter),
    queryFn: () => extensionApi.productCopy.searchPublishingProducts(productSearch, storeFilter),
    enabled: loadProductOptions,
  });
  const query = { page, accountId: storeFilter, copyId: filter, status: statusFilter, sort };
  const records = useQuery({
    queryKey: queryKeys.productCopy.publishingRecords(query),
    queryFn: () => extensionApi.productCopy.listPublishingRecords(query),
    placeholderData: keepPreviousData,
    refetchInterval: query => query.state.data?.hasRunning ? 2500 : false,
  });
  const detail = useQuery({
    queryKey: queryKeys.productCopy.publishingRecord(selected),
    queryFn: () => extensionApi.productCopy.getPublishingRecord(selected!),
    enabled: selected !== undefined,
    gcTime: 0,
    retry: false,
    refetchInterval: query => query.state.data?.status === 'running' ? 2500 : false,
  });

  useEffect(() => {
    const refreshOptions = () => { void client.invalidateQueries({ queryKey: queryKeys.productCopy.publishingProductOptions }); };
    const offPublishing = extensionApi.productCopy.onPublishingRecordsChanged(() => {
      void client.invalidateQueries({ queryKey: ['productCopy', 'publishingRecords'] });
      refreshOptions();
    });
    const offCollected = extensionApi.productCopy.onCompleted(refreshOptions);
    const offCurrentPage = extensionApi.productCopy.onCurrentPageSaved(refreshOptions);
    const offSync = extensionApi.publishedProducts.onChanged(() => {
      void client.invalidateQueries({ queryKey: ['productCopy', 'publishingRecords'] });
    });
    return () => { offPublishing(); offCollected(); offCurrentPage(); offSync(); };
  }, [client]);

  const record = detail.data;
  const searching = products.isFetching || productInput.trim() !== productSearch;
  const recordOptions = searching ? [] : (products.data ?? []).map(item => ({
    value: item.copyId, label: `${item.title}（${item.copyId}）`,
  }));
  const shopNames = new Map(accounts.map(account => [account.id, account.name]));
  const error = records.error ?? products.error;

  return (
    <div className="workspace-page">
      {error && <Alert type="error" title={error.message} />}
      <Card
        title="上架记录"
      >
        <Space wrap style={{ marginBottom: 12 }}>
          <Select
            aria-label="按状态筛选"
            placeholder="全部状态"
            allowClear
            value={statusFilter}
            style={{ width: 140 }}
            options={(Object.keys(attemptLabels) as ProductPublishingStatus[]).map(key => ({
              value: key,
              label: attemptLabels[key],
            }))}
            onChange={value => { setStatusFilter(value); setPage(1); }}
          />
          <Select
            aria-label="按店铺筛选"
            placeholder="全部店铺"
            allowClear
            value={storeFilter}
            style={{ width: 160 }}
            options={accounts.map(store => ({ value: store.id, label: store.name }))}
            onChange={value => { setStoreFilter(value); setPage(1); }}
          />
          <Select<string, { value: string; label: string }>
            aria-label="按本地商品筛选上架记录"
            placeholder="搜索商品标题或 ID"
            allowClear
            value={filter}
            style={{ width: 220 }}
            options={recordOptions}
            loading={searching}
            onOpenChange={open => { if (open) setLoadProductOptions(true); }}
            showSearch={{ filterOption: false, searchValue: productInput, onSearch: setProductInput }}
            labelRender={({ label }) => label ?? selectedProductLabel ?? filter}
            notFoundContent={searching ? '正在搜索…' : '没有匹配的商品'}
            onChange={(value, option) => {
              setFilter(value);
              setSelectedProductLabel(Array.isArray(option) ? undefined : option?.label);
              setProductInput('');
              setPage(1);
            }}
          />
        </Space>
        <Table<ProductPublishingSummary>
          rowKey="id"
          size="small"
          tableLayout="auto"
          scroll={{ x: 1460 }}
          sortDirections={['ascend', 'descend', 'ascend']}
          onChange={(_, _filters, sorter, action) => {
            if (action.action !== 'sort') return;
            setSort(sortFromColumn(sorter, PUBLISHING_SORT_FIELDS) ?? DEFAULT_PUBLISHING_SORT);
            setPage(1);
          }}
          loading={records.isPending || records.isPlaceholderData}
          dataSource={records.isPlaceholderData ? [] : records.data?.items}
          pagination={{
            current: records.isPlaceholderData ? page : records.data?.page ?? page,
            pageSize: records.data?.pageSize ?? 12,
            total: records.data?.total ?? 0,
            showSizeChanger: false,
            onChange: setPage,
          }}
          columns={[
            {
              title: '商品',
              ...serverSortColumn('title', sort),
              ellipsis: { showTitle: false },
              render: (_, item) => <Typography.Link className="workspace-table-title" title={item.title} onClick={() => setSelected(item.id)}>{item.title || item.copyId}</Typography.Link>,
            },
            {
              title: '来源商品 ID',
              ...serverSortColumn('copyId', sort),
              // 优先按完整 ID 与复制按钮的内容宽度分配这一列。
              width: '1%',
              render: (_, item) => <Typography.Text className="workspace-copy-id" copyable>{item.copyId}</Typography.Text>,
            },
            { title: '店铺', width: 125, ellipsis: true, render: (_, item) => shopNames.get(item.accountId) ?? item.accountId },
            { title: '微信商品 ID', width: 145, render: (_, item) => item.productId ? <Typography.Text copyable>{item.productId}</Typography.Text> : '—' },
            {
              title: '状态',
              width: 118,
              render: (_, item) => {
                const state = item.status === 'created' ? item.publicationState : undefined;
                const formal = item.publishedSync?.state;
                return <Tag color={formal === 'online' ? 'success' : formal === 'offline' ? undefined
                  : item.status === 'failed' || state === 'rejected' ? 'error'
                  : item.status === 'running' ? 'processing' : state === 'online' ? 'success' : undefined}>
                  {formal ? (formal === 'online' ? '已确认正式上架' : '已确认下架')
                    : state ? publicationLabels[state] : attemptLabels[item.status]}
                </Tag>;
              },
            },
            {
              title: '当前步骤 / 结果',
              width: 270,
              ellipsis: true,
              render: (_, item) => publishedSyncLabel(item.publishedSync) || item.latestMessage || '—',
            },
            { title: '操作时间', width: 165, ellipsis: true, ...serverSortColumn('createdAt', sort), render: (_, item) => new Date(item.createdAt).toLocaleString('zh-CN') },
            { title: '更新时间', width: 165, ellipsis: true, ...serverSortColumn('updatedAt', sort), render: (_, item) => new Date(item.updatedAt).toLocaleString('zh-CN') },
            {
              title: '操作',
              width: 85,
              fixed: 'right',
              render: (_, item) => <Button size="small" onClick={() => setSelected(item.id)}>查看详情</Button>,
            },
          ]}
        />
      </Card>

      <Drawer title="上架记录详情" width="min(540px, 100vw)" open={selected !== undefined} onClose={() => setSelected(undefined)}>
        {selected && detail.isPending && <Spin />}
        {detail.error && <Alert type="error" title={detail.error.message} />}
        {detail.data === null && <Alert type="info" title="该上架记录已不存在" />}
        {record && <Space vertical style={{ width: '100%' }}>
          <span>{shopNames.get(record.accountId) ?? record.accountId} · {record.title}</span>
          <Typography.Text type="secondary" copyable={{ text: record.copyId }}>来源商品 ID {record.copyId}</Typography.Text>
          {record.productId && <Typography.Text type="secondary" copyable={{ text: record.productId }}>
            微信商品 ID {record.productId}
          </Typography.Text>}
          {record.sourceUrl && <Typography.Text copyable={{ text: record.sourceUrl }}>
            来源链接 {record.sourceUrl}
          </Typography.Text>}
          {record.status === 'interrupted' && <Alert type="warning" title="上传过程中断，最终结果未确认" />}
          {record.error && <Alert type="error" title={record.error} />}
          {publishedSyncLabel(record.publishedSync) &&
            <Alert type={record.publishedSync?.issue ? 'warning' : 'info'} title={publishedSyncLabel(record.publishedSync)}
              description={record.publishedSync?.issue} />}
          {record.template && <Typography.Text>上架模板{record.template.name ? `（${record.template.name}）` : ''} · 价格系数 {record.template.priceMultiplier}
            {record.template.expressTemplateId ? ` · 运费模板 ID ${record.template.expressTemplateId}` : ''}</Typography.Text>}
          {record.categoryConversion && <details>
            <summary>类目转换</summary>
            <Card
              size="small"
              title="类目转换记录"
              extra={record.categoryConversion.forcedRefresh
                ? <Tag color="orange">强制重算</Tag>
                : record.categoryConversion.cacheSource === 'title'
                  ? <Tag color="blue">标题永久缓存</Tag>
                  : record.categoryConversion.cacheSource === 'source_category'
                    ? <Tag color="cyan">类目映射缓存</Tag>
                    : record.categoryConversion.cacheHit
                      ? <Tag color="blue">缓存命中</Tag>
                      : <Tag color="green">模型推理</Tag>}
            >
              <Space orientation="vertical" size="small" style={{ width: '100%' }}>
                <Descriptions size="small" column={1}>
                  <Descriptions.Item label="来源类目">
                    {record.categoryConversion.sourceCategory || '无'}
                    {record.categoryConversion.sourceCategoryId ? ` (${record.categoryConversion.sourceCategoryId})` : ''}
                  </Descriptions.Item>
                  <Descriptions.Item label="命中微信类目">
                    {record.categoryConversion.selectedPath} ({record.categoryConversion.selectedLeafId})
                  </Descriptions.Item>
                  <Descriptions.Item label="备选类目">
                    {record.categoryConversion.alternatives.length > 0
                      ? record.categoryConversion.alternatives.map(item => `${item.path} (${item.leafId})`).join('；')
                      : '无'}
                  </Descriptions.Item>
                  <Descriptions.Item label="转换明细">
                    {[
                      record.categoryConversion.model ? `模型 ${record.categoryConversion.model}` : '',
                      record.categoryConversion.candidateCount > 0 ? `候选 ${record.categoryConversion.candidateCount} 个` : '',
                      typeof record.categoryConversion.durationMs === 'number' ? `耗时 ${record.categoryConversion.durationMs}ms` : '',
                      record.categoryConversion.logId !== undefined ? `记录 #${record.categoryConversion.logId}` : '',
                    ].filter(Boolean).join(' · ') || '—'}
                  </Descriptions.Item>
                  {record.categoryConversion.requestId && (
                    <Descriptions.Item label="Request ID">{record.categoryConversion.requestId}</Descriptions.Item>
                  )}
                </Descriptions>
                {record.categoryConversion.candidates.length > 0 && (
                  <Collapse
                    size="small"
                    items={[{
                      key: 'candidates',
                      label: `召回候选列表（${record.categoryConversion.candidates.length}）`,
                      children: (
                        <Space orientation="vertical" size={2}>
                          {record.categoryConversion.candidates.map(item => (
                            <Typography.Text key={item.id} type="secondary">
                              {item.path} ({item.id})
                            </Typography.Text>
                          ))}
                        </Space>
                      ),
                    }]}
                  />
                )}
              </Space>
            </Card>
          </details>}
          <Timeline items={record.events.map(event => ({
            title: new Date(event.timestamp).toLocaleTimeString('zh-CN', { hour12: false }),
            content: event.publication
              ? `${event.message}：${publicationLabels[event.publication.state]}${event.publication.auditRemark ? `（${event.publication.auditRemark}）` : ''}`
              : event.message,
          }))} />
          {record.draft && <ManualPublication key={record.id} draft={record.draft}
            verified={record.draft.skuVerified === true} publication={record.draft.publication}
            formalState={record.publishedSync?.state} />}
        </Space>}
      </Drawer>
    </div>
  );
}
