import { collectionFieldLabels } from '../../shared/product-collection-fields';
import { useEffect, useMemo, useState } from 'react';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Card, Descriptions, Drawer, Dropdown, Image, Input, Modal, Space, Spin, Table, Tag, Typography, message } from 'antd';
import { extensionApi } from '../../shared/extension-api';
import type { ProductLibraryRow } from '../../shared/product-catalog';
import type { Account } from '../../shared/types';
import { queryKeys } from '../../query/query-keys';
import StoreDraftUploadDialog from './StoreDraftUploadDialog';

interface Props {
  source?: 'cloud';
  stores: Pick<Account, 'id' | 'name'>[];
  onGoStoreManagement?: () => void;
  onGoPublishing?: () => void;
}

/** 本地商品主工作台：浏览、预览、删除商品，并支持单品或勾选多品批量上传草稿箱。 */
export default function ProductLibraryPage({ source, stores, onGoStoreManagement, onGoPublishing }: Props) {
  const cloud = source === 'cloud';
  const title = cloud ? '云端商品' : '本地商品';
  const queryClient = useQueryClient();
  const [uploadProducts, setUploadProducts] = useState<ProductLibraryRow[]>([]);
  const [selectedRowKeys, setSelectedRowKeys] = useState<string[]>([]);
  const [previewId, setPreviewId] = useState<string>();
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

  const cloudPreview = useQuery({
    queryKey: ['productCatalog', 'detail', previewId],
    queryFn: () => extensionApi.productCatalog.get(previewId!),
    enabled: cloud && Boolean(previewId),
    gcTime: 0,
    retry: false,
  });

  const preview = cloud
    ? cloudPreview.isError ? undefined : cloudPreview.data
    : products.data?.find(item => item.id === previewId);

  const importMutation = useMutation({
    mutationFn: extensionApi.productCatalog.import,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.productCopy.list });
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
              width: 156,
              fixed: 'right',
              render: (_, item) => (
                <Space size={4} wrap>
                  <Button size="small" type="primary" onClick={() => setUploadProducts([item])}>上传草稿箱</Button>
                  <Dropdown trigger={['click']} menu={{ items: [
                    { key: 'preview', label: '预览', onClick: () => setPreviewId(item.id) },
                    cloud ? {
                      key: 'import', label: '加入本地',
                      disabled: importMutation.isPending && importMutation.variables === item.id,
                      onClick: () => importMutation.mutate(item.id),
                    } : {
                      key: 'delete', label: '删除', danger: true,
                      disabled: removeMutation.isPending && removeMutation.variables === item.id,
                      onClick: () => Modal.confirm({
                        title: '确认删除该本地商品？',
                        content: '只删除本地采集快照，不影响已在微信小店创建的草稿。',
                        okText: '删除', cancelText: '取消', okButtonProps: { danger: true },
                        onOk: () => removeMutation.mutateAsync(item.id),
                      }),
                    },
                  ] }}>
                    <Button type="text" size="small">更多</Button>
                  </Dropdown>
                </Space>
              ),
            },
          ]}
        />
        {cloud && cloudProducts.hasNextPage && (
          <Button loading={cloudProducts.isFetchingNextPage} onClick={() => void cloudProducts.fetchNextPage()}>加载更多</Button>
        )}
      </Card>

      <Drawer open={Boolean(previewId)} title="商品预览" size="large" onClose={() => setPreviewId(undefined)}>
        {cloud && previewId && cloudPreview.isPending && <Spin />}
        {cloud && cloudPreview.error && <Alert showIcon type="error" title={cloudPreview.error.message} />}
        {preview && <Space vertical size="middle">
          {preview.missingFields.length > 0 && <Alert type="warning" showIcon title="采集数据有缺项"
            description={preview.missingFields.map(field => collectionFieldLabels[field] ?? field).join('、')} />}
          {preview.diagnostics.warnings.length > 0 && <Alert type="info" showIcon title="采集记录"
            description={<ul>{preview.diagnostics.warnings.map(warning => <li key={warning}>{warning}</li>)}</ul>} />}
          <Descriptions column={1} items={[
            { key: 'title', label: '商品', children: preview.title },
            { key: 'price', label: '价格', children: preview.price.rangeText },
            { key: 'sourceCategoryId', label: '淘宝商品类目 ID', children: preview.category.source?.id || '未采集到' },
            { key: 'sourceCategoryPath', label: '淘宝类目路径', children: preview.category.source?.path?.join(' / ') || '未采集到' },
            ...(preview.category.source?.rootId ? [
              { key: 'sourceRootCategoryId', label: '淘宝根类目 ID', children: preview.category.source.rootId },
            ] : []),
            { key: 'sku', label: '规格', children: `${preview.sku.matrix.length} 个 SKU` },
            ...preview.params.map((param, index) => ({ key: `param-${index}`, label: param.name, children: param.value })),
          ]} />
          <Image.PreviewGroup>
            <Space wrap>{preview.images.main.map((url, index) => <Image key={`${index}:${url}`} width={88} src={url} />)}</Space>
          </Image.PreviewGroup>
          {preview.detail.text && <div>{preview.detail.text}</div>}
          <Image.PreviewGroup>
            <Space wrap>{preview.images.detail.map((url, index) => <Image key={`${index}:${url}`} width={88} src={url} />)}</Space>
          </Image.PreviewGroup>
          <Button type="primary" onClick={() => { setUploadProducts([preview]); setPreviewId(undefined); }}>上传草稿箱</Button>
        </Space>}
      </Drawer>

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
