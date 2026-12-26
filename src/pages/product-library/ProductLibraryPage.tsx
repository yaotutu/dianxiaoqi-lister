import CollectionReportDialog from './CollectionReportDialog';
import { collectionFieldLabels } from '../../shared/product-collection-fields';
import { useEffect, useMemo, useState } from 'react';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Card, Empty, Input, Modal, Popconfirm, Space, Spin, Table, Tag, Typography, message } from 'antd';
import { extensionApi } from '../../shared/extension-api';
import type { ProductLibraryRow } from '../../shared/product-catalog';
import type { Account } from '../../shared/types';
import { queryKeys } from '../../query/query-keys';
import ProductEditor, { ProductVersionDiff } from './ProductEditor';
import StoreDraftUploadDialog from './StoreDraftUploadDialog';

interface Props {
  source?: 'cloud';
  stores: Pick<Account, 'id' | 'name'>[];
  onGoCollection?: () => void;
  onGoStoreManagement?: () => void;
  onGoPublishing?: () => void;
}

/** 本地商品主工作台：浏览、预览、删除商品，并支持单品或勾选多品批量上传草稿箱。 */
export default function ProductLibraryPage({ source, stores, onGoCollection, onGoStoreManagement, onGoPublishing }: Props) {
  const cloud = source === 'cloud';
  const title = cloud ? '云端商品' : '本地商品';
  const queryClient = useQueryClient();
  const [uploadProducts, setUploadProducts] = useState<ProductLibraryRow[]>([]);
  const [selectedRowKeys, setSelectedRowKeys] = useState<string[]>([]);
  const [previewId, setPreviewId] = useState<string>();
  const [reportProduct, setReportProduct] = useState<{ id: string; title: string; collectedAt: number }>();
  const [showDiff, setShowDiff] = useState(false);
  const [dirty, setDirty] = useState(false);
  function closePreview() {
    setPreviewId(undefined);
    setShowDiff(false);
    setDirty(false);
  }
  const [keyword, setKeyword] = useState('');
  const [cloudSearch, setCloudSearch] = useState('');

  useEffect(() => {
    if (!cloud) return;
    const timer = setTimeout(() => setCloudSearch(keyword.trim()), 300);
    return () => clearTimeout(timer);
  }, [cloud, keyword]);

  const products = useQuery({
    queryKey: queryKeys.productCopy.list,
    queryFn: extensionApi.productCopy.list,
    enabled: !cloud,
  });

  const cloudProducts = useInfiniteQuery({
    queryKey: ['productCatalog', 'products', cloudSearch],
    queryFn: ({ pageParam }) => extensionApi.productCatalog.list(pageParam, cloudSearch),
    initialPageParam: '',
    getNextPageParam: page => page.nextCursor ?? undefined,
    enabled: cloud,
    gcTime: 0,
    retry: false,
  });

  const versionsKey = ['productLibrary', 'versions', cloud, previewId];
  const versions = useQuery({
    queryKey: versionsKey,
    queryFn: () => extensionApi.productLibrary.versions(previewId!, cloud),
    enabled: Boolean(previewId),
    gcTime: 0,
    retry: false,
  });
  const preview = versions.isError ? undefined : versions.data?.current;

  const importMutation = useMutation({
    mutationFn: extensionApi.productCatalog.import,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.productCopy.list });
      void queryClient.invalidateQueries({ queryKey: queryKeys.productCopy.summaries });
      message.success('已加入本地商品');
    },
    onError: error => message.error(error.message),
  });

  const publishingRecords = useQuery({
    queryKey: queryKeys.productCopy.publishingRecords(''),
    queryFn: () => extensionApi.productCopy.listPublishingRecords(''),
  });

  const removeMutation = useMutation({
    mutationFn: (copyId: string) => extensionApi.productCopy.remove(copyId),
    onSuccess: (_data, copyId) => {
      setSelectedRowKeys(keys => keys.filter(key => key !== copyId));
      void queryClient.invalidateQueries({ queryKey: queryKeys.productCopy.list });
      void queryClient.invalidateQueries({ queryKey: queryKeys.productCopy.summaries });
      message.success('已删除本地商品');
    },
    onError: error => {
      message.error(error instanceof Error ? error.message : '删除本地商品失败');
    },
  });

  const storeNameById = useMemo(() => new Map(stores.map(store => [store.id, store.name])), [stores]);

  /** 统计每个商品当前已有有效草稿（含刚创建或历史存在、未删除）的店铺名称。 */
  const createdStoresByCopyId = useMemo(() => {
    const map = new Map<string, Set<string>>();
    for (const record of publishingRecords.data ?? []) {
      if (record.status === 'created' || record.status === 'existing' || record.draft) {
        let set = map.get(record.copyId);
        if (!set) {
          set = new Set<string>();
          map.set(record.copyId, set);
        }
        set.add(storeNameById.get(record.accountId) ?? record.accountId);
      }
    }
    return map;
  }, [publishingRecords.data, storeNameById]);

  const search = keyword.trim().toLowerCase();
  const currentQuery = cloud ? cloudProducts : products;
  const records = cloud
    ? cloudProducts.isError ? [] : cloudProducts.data?.pages.flatMap(page => page.items) ?? []
    : products.data ?? [];
  const visibleRecords = cloud ? records : records.filter(item =>
    item.title.toLowerCase().includes(search) || item.id.toLowerCase().includes(search),
  );
  const selectedProducts = records.filter(item => selectedRowKeys.includes(item.id));

  // 空库、初次加载和读取失败各自显示独立状态，避免出现一张不可操作的空表。
  if (!cloud && (products.isPending || products.isError || records.length === 0)) {
    return <Card title="本地商品">
      {products.isError ? (
        <Alert showIcon type="error" title={products.error.message}
          action={<Button onClick={() => void products.refetch()}>重试</Button>} />
      ) : products.isPending ? (
        <Spin tip="正在读取本地商品"><div style={{ minHeight: 100 }} /></Spin>
      ) : (
        <Empty description="暂无本地商品">
          {onGoCollection && <Button type="primary" onClick={onGoCollection}>去采集商品</Button>}
        </Empty>
      )}
    </Card>;
  }

  return (
    <div className="workspace-page">
      <Card
        title={cloud ? title : `${title}（${records.length}）`}
        extra={(
          <Space wrap>
            <Button
              type="primary"
              disabled={selectedProducts.length === 0}
              onClick={() => setUploadProducts(selectedProducts)}
            >
              批量上传草稿箱{selectedProducts.length > 0 ? `（${selectedProducts.length}）` : ''}
            </Button>
            <Input
              aria-label={`搜索${title}`}
              placeholder="搜索商品标题或 ID"
              allowClear
              style={{ width: 220 }}
              value={keyword}
              onChange={event => {
                setKeyword(event.target.value);
                if (cloud) setSelectedRowKeys([]);
              }}
            />
          </Space>
        )}
      >
        {currentQuery.error && <Alert showIcon type="error" title={currentQuery.error.message} />}
        <Table<ProductLibraryRow>
          rowKey="id"
          size="small"
          loading={currentQuery.isPending || (cloud && keyword.trim() !== cloudSearch)}
          dataSource={visibleRecords}
          locale={{ emptyText: search ? '没有匹配的商品' : '暂无商品' }}
          tableLayout="auto"
          scroll={{ x: 1000 }}
          pagination={{ pageSize: 10 }}
          rowSelection={{
            columnWidth: cloud ? 44 : undefined,
            selectedRowKeys,
            onChange: keys => setSelectedRowKeys(keys.map(String)),
          }}
          columns={[
            {
              title: '商品',
              ellipsis: { showTitle: false },
              render: (_, item) => <Typography.Link className="workspace-table-title" title={item.title || item.id}
                onClick={() => setPreviewId(item.id)}>{item.title || item.id}</Typography.Link>,
            },
            {
              title: '来源商品 ID',
              // 优先按完整 ID 与复制按钮的内容宽度分配这一列。
              width: '1%',
              render: (_, item) => <Typography.Text className="workspace-copy-id" copyable>{item.id}</Typography.Text>,
            },
            {
              title: '采集检查',
              width: 110,
              render: (_, item) => item.missingFields.length
                ? <Tag color="warning">缺 {item.missingFields.length} 项</Tag> : <Tag color="success">检查通过</Tag>,
            },
            {
              title: '上架状态',
              width: 125,
              render: (_, item) => {
                const stores = [...(createdStoresByCopyId.get(item.id) ?? [])];
                return stores.length ? <Tag color="success" title={stores.join('、')}>已发 {stores.length} 家店</Tag> : <Tag>未上架</Tag>;
              },
            },
            {
              title: '采集时间',
              width: 165,
              render: (_, item) => new Date(item.collectedAt || item.updatedAt).toLocaleString(),
            },
            {
              title: '操作',
              width: cloud ? 232 : 210,
              fixed: 'right',
              render: (_, item) => (
                <Space size={4}>
                  <Button size="small" type="primary" onClick={() => setUploadProducts([item])}>上传草稿箱</Button>
                  <Button size="small" onClick={() => setPreviewId(item.id)}>预览</Button>
                  {cloud
                    ? <Button size="small" loading={importMutation.isPending && importMutation.variables === item.id}
                        onClick={() => importMutation.mutate(item.id)}>加入本地</Button>
                    : <Button size="small" danger loading={removeMutation.isPending && removeMutation.variables === item.id}
                        onClick={() => Modal.confirm({
                          title: '确认删除该本地商品？',
                          content: '只删除本地采集快照，不影响已在微信小店创建的草稿。',
                          okText: '删除', cancelText: '取消', okButtonProps: { danger: true },
                          onOk: () => removeMutation.mutateAsync(item.id),
                        })}>删除</Button>}
                </Space>
              ),
            },
          ]}
        />
        {cloud && cloudProducts.hasNextPage && (
          <Button loading={cloudProducts.isFetchingNextPage} onClick={() => void cloudProducts.fetchNextPage()}>加载更多</Button>
        )}
      </Card>

      <Modal open={Boolean(previewId)} title={showDiff ? '对比采集原稿' : '商品详情'}
        width="min(1440px, calc(100vw - 80px))" onCancel={closePreview} destroyOnHidden
        closable={!dirty} keyboard={!dirty} mask={{ closable: !dirty }}
        style={{ top: 24, paddingBottom: 24 }}
        styles={{
          container: { display: 'flex', flexDirection: 'column', maxHeight: 'calc(100dvh - 48px)' },
          body: { overflowY: 'auto', minHeight: 0 },
          footer: { flexShrink: 0 },
        }}
        footer={<Space>
          {preview && <Button onClick={() => setReportProduct(preview)}>报告采集问题</Button>}
          {dirty ? <Popconfirm title="放弃尚未保存的修改？" onConfirm={closePreview} okText="放弃修改">
            <Button>关闭</Button>
          </Popconfirm> : <Button onClick={closePreview}>关闭</Button>}
          {versions.data?.original && <Button disabled={dirty} onClick={() => setShowDiff(value => !value)}>
            {showDiff ? '返回商品详情' : '对比采集原稿'}
          </Button>}
          {!showDiff && preview && <Button disabled={dirty} onClick={() => {
            setUploadProducts([preview]); closePreview();
          }}>上传草稿箱</Button>}
          {!showDiff && versions.data?.canEdit &&
            <Button type="primary" htmlType="submit" form="product-edit-form" disabled={!dirty}>保存修改</Button>}
        </Space>}>
        {previewId && versions.isPending && <Spin />}
        {versions.error && <Alert showIcon type="error" title={versions.error.message} />}
        {preview && versions.data && <div hidden={showDiff}>
          {preview.missingFields.length > 0 && <Alert type="warning" showIcon title="采集数据有缺项"
            description={preview.missingFields.map(field => collectionFieldLabels[field] ?? field).join('、')} />}
          {preview.diagnostics.warnings.length > 0 && <details style={{ marginTop: 8 }}>
            <summary>采集记录</summary>
            <ul>{preview.diagnostics.warnings.map(warning => <li key={warning}>{warning}</li>)}</ul>
          </details>}
          <ProductEditor key={preview.id} product={preview} cloud={cloud} archivedImages={versions.data.archivedImages}
            onDirty={setDirty} save={versions.data.canEdit ? async (content, updatedAt) => {
              await extensionApi.productLibrary.edit(preview.id, cloud, updatedAt, content);
              const latest = await queryClient.fetchQuery({
                queryKey: versionsKey, queryFn: () => extensionApi.productLibrary.versions(preview.id, cloud), staleTime: 0,
              });
              void queryClient.invalidateQueries({ queryKey: cloud ? ['productCatalog', 'products'] : queryKeys.productCopy.list });
              if (!cloud) void queryClient.invalidateQueries({ queryKey: queryKeys.productCopy.summaries });
              message.success('商品已保存');
              return latest.current.updatedAt;
            } : undefined} />
        </div>}
        {preview && showDiff && versions.data?.original &&
          <ProductVersionDiff current={preview} original={versions.data.original} />}
      </Modal>

      {reportProduct && <CollectionReportDialog product={reportProduct} close={() => setReportProduct(undefined)} />}

      {uploadProducts.length > 0 && (
        <StoreDraftUploadDialog
          products={uploadProducts}
          source={source}
          stores={stores}
          onClose={() => setUploadProducts([])}
          onGoStoreManagement={onGoStoreManagement}
          onGoPublishing={onGoPublishing}
        />
      )}
    </div>
  );
}
