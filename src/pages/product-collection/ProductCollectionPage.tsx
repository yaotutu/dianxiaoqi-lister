import { useEffect, useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Card, Empty, Form, Input, InputNumber, Segmented, Space, Table, Tag, Typography } from 'antd';
import { ArrowRightOutlined, PauseCircleOutlined, PlayCircleOutlined } from '@ant-design/icons';
import { PageHeader } from '../../components/PageHeader';
import { queryKeys } from '../../query/query-keys';
import { extensionApi } from '../../shared/extension-api';
import { COLLECTION_QUEUE_LINKS_LIMIT, SKU_PRICE_ACCOUNT_WARNING } from '../../shared/product-collection-fields';
import { COLLECTION_QUEUE_SORT_FIELDS, DEFAULT_COLLECTION_QUEUE_SORT } from '../../shared/table-sort';
import { serverSortColumn, sortFromColumn } from '../../shared/table-sort-columns';
import type { ProductCopyBatchCommand, ProductCopyBatchPage } from '../../shared/types';

const statusMeta: Record<ProductCopyBatchPage['items'][number]['status'], { label: string; color: string }> = {
  pending: { label: '待采集', color: 'default' },
  collecting: { label: '采集中', color: 'processing' },
  completed: { label: '已保存', color: 'success' },
  failed: { label: '失败', color: 'error' },
};

interface ProductCollectionPageProps {
  onGoLibrary?: () => void;
}

type CollectMode = 'single' | 'batch';

type SingleCollectStatus =
  | { type: 'info'; message: string }
  | { type: 'warning'; message: string }
  | { type: 'error'; message: string }
  | { type: 'success'; message: string; warning?: string };

/** 商品采集页：合并单链接即时采集和批量队列采集，只负责把商品采到本地库。 */
export default function ProductCollectionPage({ onGoLibrary }: ProductCollectionPageProps) {
  const client = useQueryClient();
  const [mode, setMode] = useState<CollectMode>('single');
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
      offCurrentPage();
      offFailed();
      offChallenge();
    };
    function offCurrentPage() {
      offCurrentSaved();
    }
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

  const queueTotal = state?.total ?? 0;

  return (
    <div className="workspace-page">
      <PageHeader
        title="商品采集"
        description="支持单链接即时采集与批量队列采集；也可以在淘宝/天猫详情页点击右下角「采集当前商品」。"
        extra={onGoLibrary && (
          <Button icon={<ArrowRightOutlined />} iconPlacement="end" onClick={onGoLibrary}>
            前往商品库选品
          </Button>
        )}
      />

      <Card
        title="导入货源链接"
        extra={(
          <Segmented<CollectMode>
            value={mode}
            onChange={setMode}
            options={[
              { value: 'single', label: '单链接即时采集' },
              { value: 'batch', label: '批量队列采集' },
            ]}
          />
        )}
      >
        {mode === 'single' ? (
          <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
            <Form
              form={singleForm}
              layout="inline"
              onFinish={values => singleOpenMutation.mutate(values.url)}
              style={{ rowGap: 8 }}
            >
              <Form.Item
                name="url"
                rules={[{ required: true, whitespace: true, message: '请输入淘宝或天猫商品详情链接' }]}
                style={{ flex: 1, minWidth: 'min(100%, 320px)' }}
              >
                <Input
                  aria-label="淘宝或天猫商品详情链接"
                  placeholder="https://item.taobao.com/item.htm?id=…"
                  allowClear
                />
              </Form.Item>
              <Form.Item style={{ marginInlineEnd: 0 }}>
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
                    去商品库查看
                  </Button>
                ) : undefined}
              />
            )}
          </Space>
        ) : (
          <Form
            form={batchForm}
            layout="vertical"
            initialValues={{ intervalMinutes: state?.intervalMinutes ?? 2 }}
            onFinish={values => send({ action: 'add', ...values })}
          >
            <Form.Item
              name="links"
              label="淘宝 / 天猫商品链接（每行一个）"
              rules={[
                { required: true, whitespace: true, message: '请粘贴至少一条商品详情链接' },
                { max: COLLECTION_QUEUE_LINKS_LIMIT, message: '链接太多，请分批加入队列' },
              ]}
            >
              <Input.TextArea rows={4} placeholder="每行粘贴一个商品详情链接，相同商品会自动去重只入队一次" />
            </Form.Item>
            <Space align="end" wrap size="middle">
              <Form.Item
                name="intervalMinutes"
                label="采集间隔（分钟）"
                rules={[{ required: true }]}
                style={{ marginBottom: 0 }}
              >
                <InputNumber min={1} max={60} precision={0} style={{ width: 120 }} />
              </Form.Item>
              <Button type="primary" htmlType="submit" loading={command.isPending}>
                加入采集队列
              </Button>
            </Space>
          </Form>
        )}
      </Card>

      <Card
        title={(
          <Space size={8}>
            <span>采集队列</span>
            <Tag className="tabular-nums">{queueTotal} 条</Tag>
            {state?.running && <Tag color="processing">采集中</Tag>}
          </Space>
        )}
        extra={(
          <Button
            type={state?.running ? 'default' : 'primary'}
            ghost={!state?.running}
            icon={state?.running ? <PauseCircleOutlined /> : <PlayCircleOutlined />}
            loading={command.isPending}
            disabled={!state?.running && !state?.hasWork}
            onClick={() => send({ action: state?.running ? 'pause' : 'resume' })}
          >
            {state?.running ? '暂停队列' : '开始 / 继续采集'}
          </Button>
        )}
      >
        <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
          {state?.pauseReason && <Alert showIcon type="warning" title={state.pauseReason} />}
          {(command.error || batch.error) && (
            <Alert showIcon type="error" title={(command.error || batch.error)?.message} />
          )}
          <Table<ProductCopyBatchPage['items'][number]>
            rowKey="key"
            size="small"
            loading={batch.isPending || batch.isPlaceholderData}
            dataSource={batch.isPlaceholderData ? [] : state?.items ?? []}
            tableLayout="fixed"
            scroll={{ x: 880 }}
            locale={{
              emptyText: (
                <Empty
                  image={Empty.PRESENTED_IMAGE_SIMPLE}
                  description="采集队列为空，可在上方输入链接入队，或切换「批量队列采集」一次添加多条"
                />
              ),
            }}
            sortDirections={['ascend', 'descend', 'ascend']}
            onChange={(_, _filters, sorter, action) => {
              if (action.action !== 'sort') return;
              setSort(sortFromColumn(sorter, COLLECTION_QUEUE_SORT_FIELDS) ?? DEFAULT_COLLECTION_QUEUE_SORT);
              setBatchPage(1);
            }}
            pagination={{
              current: batch.isPlaceholderData ? batchPage : state?.page ?? batchPage,
              pageSize: state?.pageSize ?? 10,
              total: state?.total ?? 0,
              showSizeChanger: false,
              hideOnSinglePage: true,
              onChange: setBatchPage,
            }}
            columns={[
              {
                title: '序号',
                width: 78,
                ...serverSortColumn('position', sort),
                render: (_, item) => <span className="tabular-nums">{item.position + 1}</span>,
              },
              {
                title: '商品 ID',
                width: 155,
                dataIndex: 'key',
                ...serverSortColumn('key', sort),
                ellipsis: true,
                render: (value: string) => <Typography.Text className="workspace-copy-id" copyable>{value}</Typography.Text>,
              },
              {
                title: '商品链接',
                dataIndex: 'url',
                ellipsis: true,
              },
              {
                title: '状态',
                width: 96,
                ...serverSortColumn('status', sort),
                render: (_, item) => {
                  const meta = statusMeta[item.status];
                  return <Tag color={meta.color}>{meta.label}</Tag>;
                },
              },
              {
                title: '结果说明',
                width: 260,
                ellipsis: true,
                render: (_, item) => item.error || item.warning || '—',
              },
              {
                title: '操作',
                width: 84,
                render: (_, item) => (item.status === 'failed' || (item.status === 'completed' && item.warning)) && (
                  <Button
                    size="small"
                    disabled={command.isPending}
                    onClick={() => send({ action: 'retry', key: item.key })}
                  >
                    重试
                  </Button>
                ),
              },
            ]}
          />
        </Space>
      </Card>
    </div>
  );
}
