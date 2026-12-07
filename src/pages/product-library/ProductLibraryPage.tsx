import { collectionFieldLabels } from '../../shared/product-collection-fields';
import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Card, Descriptions, Drawer, Image, Input, Popconfirm, Space, Table, Tag, message } from 'antd';
import { extensionApi } from '../../shared/extension-api';
import type { Account, ProductCopyRecord } from '../../shared/types';
import { queryKeys } from '../../query/query-keys';
import SharedProductLibrary from './SharedProductLibrary';
import StoreDraftUploadDialog from './StoreDraftUploadDialog';

interface Props {
  stores: Pick<Account, 'id' | 'name'>[];
  onGoStoreManagement?: () => void;
  onGoPublishing?: () => void;
}

/** 本地商品主工作台：浏览、预览、删除商品，并支持单品或勾选多品批量上传草稿箱。 */
export default function ProductLibraryPage({ stores, onGoStoreManagement, onGoPublishing }: Props) {
  const queryClient = useQueryClient();
  const [uploadProducts, setUploadProducts] = useState<ProductCopyRecord[]>([]);
  const [selectedRowKeys, setSelectedRowKeys] = useState<string[]>([]);
  const [preview, setPreview] = useState<ProductCopyRecord>();
  const [showShared, setShowShared] = useState(false);
  const [keyword, setKeyword] = useState('');

  const products = useQuery({
    queryKey: queryKeys.productCopy.list,
    queryFn: extensionApi.productCopy.list,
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
  const records = products.data ?? [];
  const visibleRecords = records.filter(item =>
    item.title.toLowerCase().includes(search) || item.id.toLowerCase().includes(search),
  );
  const selectedProducts = records.filter(item => selectedRowKeys.includes(item.id));

  return (
    <div className="workspace-page">
      <Card
        title={`本地商品（${records.length}）`}
        extra={(
          <Space wrap>
            <Button onClick={() => setShowShared(true)}>共享商品</Button>
            <Button
              type="primary"
              disabled={selectedProducts.length === 0}
              onClick={() => setUploadProducts(selectedProducts)}
            >
              批量上传草稿箱{selectedProducts.length > 0 ? `（${selectedProducts.length}）` : ''}
            </Button>
            <Input
              aria-label="搜索本地商品"
              placeholder="搜索商品标题或 ID"
              allowClear
              style={{ width: 220 }}
              value={keyword}
              onChange={event => setKeyword(event.target.value)}
            />
          </Space>
        )}
      >
        {products.error && <Alert showIcon type="error" title={products.error.message} />}
        <Table<ProductCopyRecord>
          rowKey="id"
          size="small"
          loading={products.isPending}
          dataSource={visibleRecords}
          scroll={{ x: 920 }}
          pagination={{ pageSize: 10 }}
          rowSelection={{
            selectedRowKeys,
            onChange: keys => setSelectedRowKeys(keys.map(String)),
          }}
          columns={[
            { title: '商品', dataIndex: 'title', ellipsis: true },
            { title: '采集时间', width: 165, render: (_, item) => new Date(item.collectedAt || item.updatedAt).toLocaleString() },
            {
              title: '采集检查',
              width: 140,
              render: (_, item) => (item.missingFields.length ? (
                <Button type="link" size="small" onClick={() => setPreview(item)}>缺 {item.missingFields.length} 项 · 查看</Button>
              ) : <Tag color="success">检查通过</Tag>),
            },
            {
              title: '上架状态',
              width: 170,
              render: (_, item) => {
                const publishedStores = Array.from(createdStoresByCopyId.get(item.id) ?? []);
                if (publishedStores.length === 0) return <Tag>未上架</Tag>;
                return (
                  <Tag color="success" title={publishedStores.join('、')}>
                    已发 {publishedStores.length} 家店
                  </Tag>
                );
              },
            },
            {
              title: '操作',
              width: 220,
              render: (_, item) => (
                <Space size="small">
                  <Button size="small" onClick={() => setPreview(item)}>预览</Button>
                  <Button size="small" type="primary" onClick={() => setUploadProducts([item])}>上传草稿箱</Button>
                  <Popconfirm
                    title="确认删除该本地商品？"
                    description="只删除本地采集快照，不影响已在微信小店创建的草稿。"
                    okText="删除"
                    cancelText="取消"
                    onConfirm={() => void removeMutation.mutateAsync(item.id)}
                  >
                    <Button size="small" danger loading={removeMutation.isPending && removeMutation.variables === item.id}>
                      删除
                    </Button>
                  </Popconfirm>
                </Space>
              ),
            },
          ]}
        />
      </Card>

      <Drawer open={Boolean(preview)} title="商品预览" size="large" onClose={() => setPreview(undefined)}>
        {preview && <Space vertical size="middle">
          {preview.missingFields.length > 0 && <Alert type="warning" showIcon title="采集数据有缺项"
            description={preview.missingFields.map(field => collectionFieldLabels[field] ?? field).join('、')} />}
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
          <Button type="primary" onClick={() => { setUploadProducts([preview]); setPreview(undefined); }}>上传草稿箱</Button>
        </Space>}
      </Drawer>

      {showShared && (
        <SharedProductLibrary
          localIds={records.map(item => item.id)}
          onClose={() => setShowShared(false)}
        />
      )}

      {uploadProducts.length > 0 && (
        <StoreDraftUploadDialog
          products={uploadProducts}
          stores={stores}
          onClose={() => setUploadProducts([])}
          onGoStoreManagement={onGoStoreManagement}
          onGoPublishing={onGoPublishing}
        />
      )}
    </div>
  );
}
