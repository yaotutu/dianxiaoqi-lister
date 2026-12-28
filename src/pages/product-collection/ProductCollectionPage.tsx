import { useEffect, useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Card, Form, Input, InputNumber, Space, Table, Tabs, Tag, Typography } from 'antd';
import { queryKeys } from '../../query/query-keys';
import { extensionApi } from '../../shared/extension-api';
import { COLLECTION_QUEUE_LINKS_LIMIT, SKU_PRICE_ACCOUNT_WARNING } from '../../shared/product-collection-fields';
import { COLLECTION_QUEUE_SORT_FIELDS, DEFAULT_COLLECTION_QUEUE_SORT } from '../../shared/table-sort';
import { serverSortColumn, sortFromColumn } from '../../shared/table-sort-columns';
import type { ProductCopyBatchCommand, ProductCopyBatchPage } from '../../shared/types';

const statusLabels = { pending: '待采集', collecting: '采集中', completed: '已保存', failed: '失败' };

interface ProductCollectionPageProps {
  onGoLibrary?: () => void;
}

type SingleCollectStatus =
  | { type: 'info'; message: string }
  | { type: 'warning'; message: string }
  | { type: 'error'; message: string }
  | { type: 'success'; message: string; warning?: string };

/** 商品采集页：合并单链接即时采集和批量队列采集，只负责把商品采到本地库。 */
export default function ProductCollectionPage({ onGoLibrary }: ProductCollectionPageProps) {
  const client = useQueryClient();
  const [singleForm] = Form.useForm<{ url: string }>();
  const [batchForm] = Form.useForm<{ links: string; intervalMinutes: number }>();
  const [singleStatus, setSingleStatus] = useState<SingleCollectStatus | null>(null);
  const [singleBusy, setSingleBusy] = useState(false);
  const [batchPage, setBatchPage] = useState(1);
  const [sort, setSort] = useState(DEFAULT_COLLECTION_QUEUE_SORT);

  const batch = useQuery({
    queryKey: queryKeys.productCopy.batchPage(batchPage, sort),
    queryFn: () => extensionApi.productCopy.getBatch(batchPage, sort),
    placeholderData: keepPreviousData,
  });
  const command = useMutation({
    mutationFn: extensionApi.productCopy.updateBatch,
    onSuccess: (_result, input) => {
      if (input.action === 'add') batchForm.resetFields(['links']);
      void client.invalidateQueries({ queryKey: queryKeys.productCopy.batch });
    },
  });
  const send = (input: ProductCopyBatchCommand) => command.mutate(input);
  const state = batch.data;
  const savedInterval = state?.intervalMinutes;

  useEffect(() => extensionApi.productCopy.onBatchChanged(() => {
    void client.invalidateQueries({ queryKey: queryKeys.productCopy.batch });
  }), [client]);

  useEffect(() => {
    if (savedInterval !== undefined && !batchForm.isFieldTouched('intervalMinutes')) {
      batchForm.setFieldValue('intervalMinutes', savedInterval);
    }
  }, [batchForm, savedInterval]);

  useEffect(() => {
    const offCompleted = extensionApi.productCopy.onCompleted(record => {
      setSingleBusy(false);
      setSingleStatus({
        type: 'success',
        message: `已采集并保存到本地商品：${record.title || record.id}`,
        warning: record.skuPriceMissingCount ? SKU_PRICE_ACCOUNT_WARNING : undefined,
      });
      void client.invalidateQueries({ queryKey: queryKeys.productCopy.list });
      void client.invalidateQueries({ queryKey: queryKeys.productCopy.publishingProductOptions });
    });
    const offCurrentSaved = extensionApi.productCopy.onCurrentPageSaved(record => {
      setSingleBusy(false);
      setSingleStatus({
        type: 'success',
        message: `当前页商品已保存到本地商品：${record.title || record.id}`,
        warning: record.skuPriceMissingCount ? SKU_PRICE_ACCOUNT_WARNING : undefined,
      });
      void client.invalidateQueries({ queryKey: queryKeys.productCopy.list });
      void client.invalidateQueries({ queryKey: queryKeys.productCopy.publishingProductOptions });
    });
    const offFailed = extensionApi.productCopy.onFailed(payload => {
      setSingleBusy(false);
      setSingleStatus({
        type: 'error',
        message: `采集失败：${payload.error}`,
      });
    });
    const offChallenge = extensionApi.productCopy.onChallenge(payload => {
      setSingleStatus({
        type: 'warning',
        message: `${payload.reason || '检测到淘宝安全验证'}，请在工作标签页完成验证后自动继续`,
      });
    });
    return () => {
      offCompleted();
      offCurrentSaved();
      offFailed();
      offChallenge();
    };
  }, [client]);

  const singleOpenMutation = useMutation({
    mutationFn: (url: string) => extensionApi.productCopy.open({ url: url.trim() }),
    onMutate: () => {
      setSingleBusy(true);
      setSingleStatus({ type: 'info', message: '正在打开淘宝工作页采集商品详情，请稍候…' });
    },
    onSuccess: session => {
      if (session.status === 'completed') {
        setSingleBusy(false);
        void client.invalidateQueries({ queryKey: queryKeys.productCopy.list });
        void client.invalidateQueries({ queryKey: queryKeys.productCopy.publishingProductOptions });
      } else if (session.status === 'waiting-user-verification') {
        setSingleStatus({
          type: 'warning',
          message: session.lastError || '请在淘宝工作页完成安全验证',
        });
      }
      singleForm.resetFields(['url']);
    },
    onError: error => {
      setSingleBusy(false);
      setSingleStatus({
        type: 'error',
        message: error instanceof Error ? error.message : '无法发起商品采集',
      });
    },
  });

  return (
    <div className="workspace-page">
      <Card title="链接采集">
        <Tabs items={[
          { key: 'single', label: '单条链接', children: (
            <Space orientation="vertical" style={{ width: '100%' }}>
              <Typography.Text type="secondary">
                当前页采集请在淘宝或天猫商品页点击「采集商品」。
              </Typography.Text>
              <Form form={singleForm} layout="inline" onFinish={values => singleOpenMutation.mutate(values.url)} style={{ rowGap: 8 }}>
                <Form.Item
                  name="url"
                  rules={[{ required: true, whitespace: true, message: '请输入淘宝或天猫商品详情链接' }]}
                  style={{ flex: 1, minWidth: 'min(100%, 240px)' }}
                >
                  <Input placeholder="https://item.taobao.com/item.htm?id=..." allowClear />
                </Form.Item>
                <Form.Item>
                  <Button type="primary" htmlType="submit" loading={singleOpenMutation.isPending || singleBusy}>
                    立即采集
                  </Button>
                </Form.Item>
              </Form>
              {singleStatus && (
                <Alert
                  showIcon
                  type={singleStatus.type === 'success' && singleStatus.warning ? 'warning' : singleStatus.type}
                  title={singleStatus.message}
                  description={singleStatus.type === 'success' ? singleStatus.warning : undefined}
                  action={singleStatus.type === 'success' && onGoLibrary ? (
                    <Button size="small" type="primary" onClick={onGoLibrary}>
                      去本地商品查看
                    </Button>
                  ) : undefined}
                />
              )}
            </Space>
          ) },
          { key: 'batch', label: '批量链接', forceRender: true, children: (
            <Form form={batchForm} layout="vertical" initialValues={{ intervalMinutes: state?.intervalMinutes ?? 2 }}
              onFinish={values => send({ action: 'add', ...values })}>
              <Form.Item name="links" label="淘宝 / 天猫商品链接（每行一个）"
                rules={[{ required: true, whitespace: true }, { max: COLLECTION_QUEUE_LINKS_LIMIT, message: '链接太多，请分批加入队列' }]}>
                <Input.TextArea rows={4} placeholder="每行粘贴一个商品详情链接，相同商品只入队一次" />
              </Form.Item>
              <Form.Item name="intervalMinutes" label="采集间隔（分钟）" rules={[{ required: true }]}>
                <InputNumber min={1} max={60} precision={0} />
              </Form.Item>
              <Button type="primary" htmlType="submit" loading={command.isPending}>加入队列</Button>
            </Form>
          ) },
        ]} />
      </Card>
      <Card title="采集队列" extra={(
        <Button loading={command.isPending} disabled={!state?.running && !state?.hasWork}
          onClick={() => send({ action: state?.running ? 'pause' : 'resume' })}>
          {state?.running ? '暂停队列' : '开始 / 继续采集'}
        </Button>
      )}>
        {state?.pauseReason && <Alert showIcon type="warning" title={state.pauseReason} />}
        {(command.error || batch.error) && <Alert showIcon type="error" title={(command.error || batch.error)?.message} />}
        <Table<ProductCopyBatchPage['items'][number]> rowKey="key" size="small" loading={batch.isPending || batch.isPlaceholderData}
          dataSource={batch.isPlaceholderData ? [] : state?.items ?? []} tableLayout="fixed" scroll={{ x: 950 }}
          sortDirections={['ascend', 'descend', 'ascend']}
          onChange={(_, _filters, sorter, action) => {
            if (action.action !== 'sort') return;
            setSort(sortFromColumn(sorter, COLLECTION_QUEUE_SORT_FIELDS) ?? DEFAULT_COLLECTION_QUEUE_SORT);
            setBatchPage(1);
          }} pagination={{
            current: batch.isPlaceholderData ? batchPage : state?.page ?? batchPage,
            pageSize: state?.pageSize ?? 10,
            total: state?.total ?? 0,
            showSizeChanger: false,
            onChange: setBatchPage,
          }} columns={[
            { title: '入队顺序', width: 105, ...serverSortColumn('position', sort), render: (_, item) => item.position + 1 },
            { title: '商品 ID', width: 155, dataIndex: 'key', ...serverSortColumn('key', sort), ellipsis: true },
            { title: '商品链接', dataIndex: 'url', ellipsis: true },
            { title: '状态', width: 100, ...serverSortColumn('status', sort), render: (_, item) => <Tag>{statusLabels[item.status]}</Tag> },
            { title: '结果说明', width: 290, ellipsis: true, render: (_, item) => item.error || item.warning || '—' },
            { title: '操作', width: 90, render: (_, item) => (item.status === 'failed' || (item.status === 'completed' && item.warning)) && (
              <Button size="small" disabled={command.isPending} onClick={() => send({ action: 'retry', key: item.key })}>重试</Button>
            ) },
          ]} />
      </Card>
    </div>
  );
}
