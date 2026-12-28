import CollectionReportDialog from './CollectionReportDialog';
import { collectionFieldLabels } from '../../shared/product-collection-fields';
import { useEffect, useMemo, useState } from 'react';
import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Card, Empty, Input, Modal, Popconfirm, Select, Space, Spin, Table, Tag, Typography, message } from 'antd';
import { extensionApi } from '../../shared/extension-api';
import {
  CATALOG_PRODUCT_SORT_FIELDS, CLOUD_PRODUCT_PAGE_SIZE, DEFAULT_CATALOG_PRODUCT_SORT, DEFAULT_LOCAL_PRODUCT_SORT,
  LOCAL_PRODUCT_SORT_FIELDS, type CatalogProductSort, type ProductLibraryRow,
} from '../../shared/product-catalog';
import { serverSortColumn, sortFromColumn } from '../../shared/table-sort-columns';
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

type UploadProduct = Pick<ProductLibraryRow, 'id' | 'title'>;
type LibraryItem = ProductLibraryRow & { draftAccountIds?: string[] };

const cloudSortOptions = [
  { value: 'collectedAt', label: '采集时间' },
  { value: 'updatedAt', label: '更新时间' },
  { value: 'title', label: '商品名称' },
];

async function readProductVersions(id: string, cloud: boolean) {
  // 扩展管理页有同样的服务端权限，直接复用鉴权请求，避免将整个详情跨进程回传。
  if (cloud) {
    const { getCloudProductVersions } = await import('../../background/services/product-catalog-client');
    return getCloudProductVersions(id);
  }
  const { getLocalProductVersions } = await import('../../background/store/local-product-detail');
  return getLocalProductVersions(id);
}

/** 本地商品主工作台：浏览、预览、删除商品，并支持单品或勾选多品批量上传草稿箱。 */
export default function ProductLibraryPage({ source, stores, onGoCollection, onGoStoreManagement, onGoPublishing }: Props) {
  const cloud = source === 'cloud';
  const title = cloud ? '云端商品' : '本地商品';
  const queryClient = useQueryClient();
  const [uploadProducts, setUploadProducts] = useState<UploadProduct[]>([]);
  const [selectedProducts, setSelectedProducts] = useState<UploadProduct[]>([]);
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
  const [search, setSearch] = useState('');
  const [localPage, setLocalPage] = useState(1);
  const [localSort, setLocalSort] = useState(DEFAULT_LOCAL_PRODUCT_SORT);
  const [cloudPage, setCloudPage] = useState(1);
  const [cloudSort, setCloudSort] = useState(DEFAULT_CATALOG_PRODUCT_SORT);

  /** 换排序时回到第一页，当前勾选仍按商品 ID 保留。 */
  function changeCloudSort(sort: CatalogProductSort) {
    setCloudSort(sort);
    setCloudPage(1);
  }

  useEffect(() => {
    if (keyword.trim() === search) return;
    const timer = setTimeout(() => {
      setSearch(keyword.trim());
      setLocalPage(1);
      setCloudPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [keyword, search]);

  const products = useQuery({
    queryKey: queryKeys.productCopy.localPage(localPage, search, localSort),
    queryFn: () => extensionApi.productLibrary.listLocal({ page: localPage, search, sort: localSort }),
    placeholderData: keepPreviousData,
    enabled: !cloud,
  });

  useEffect(() => {
    const refresh = () => { void queryClient.invalidateQueries({ queryKey: queryKeys.productCopy.list }); };
    if (cloud) {
      return extensionApi.productCopy.onPublishingRecordsChanged(() => {
        void queryClient.invalidateQueries({ queryKey: queryKeys.productCopy.publishingDraftStores });
      });
    }
    const offCompletion = extensionApi.productCopy.onCompleted(refresh);
    const offCurrentPage = extensionApi.productCopy.onCurrentPageSaved(refresh);
    const offPublishing = extensionApi.productCopy.onPublishingRecordsChanged(refresh);
    return () => { offCompletion(); offCurrentPage(); offPublishing(); };
  }, [cloud, queryClient]);

  const cloudProducts = useInfiniteQuery({
    queryKey: queryKeys.productCatalog.sortedProducts(search, cloudSort),
    queryFn: ({ pageParam }) => extensionApi.productCatalog.list(pageParam, search, cloudSort),
    initialPageParam: '',
    getNextPageParam: page => page.nextCursor ?? undefined,
    enabled: cloud,
    gcTime: 0,
    retry: false,
  });

  // 旧服务端仍可返回原有分页，只在确认排序参数后显示排序控件。
  const firstCloudPage = cloudProducts.data?.pages[0];
  const appliedCloudSort = firstCloudPage?.sort;
  const cloudSortAvailable = !firstCloudPage ||
    (appliedCloudSort?.field === cloudSort.field && appliedCloudSort.direction === cloudSort.direction);

  const cloudRows = cloudProducts.isError ? [] : cloudProducts.data?.pages.flatMap(page => page.items) ?? [];
  const firstCloudRow = (cloudPage - 1) * CLOUD_PRODUCT_PAGE_SIZE;
  const visibleCloudIds = cloudRows.slice(firstCloudRow, firstCloudRow + CLOUD_PRODUCT_PAGE_SIZE).map(row => row.id);
  const cloudStores = useQuery({
    queryKey: queryKeys.productCopy.publishingDraftStoresPage(visibleCloudIds),
    queryFn: () => extensionApi.productCopy.getPublishingDraftStores(visibleCloudIds),
    enabled: cloud && visibleCloudIds.length > 0,
  });

  const versionsKey = ['productLibrary', 'versions', cloud, previewId];
  const versions = useQuery({
    queryKey: versionsKey,
    queryFn: () => readProductVersions(previewId!, cloud),
    enabled: Boolean(previewId),
    gcTime: 0,
    retry: false,
  });
  const preview = versions.isError ? undefined : versions.data?.current;

  const importMutation = useMutation({
    mutationFn: extensionApi.productCatalog.import,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.productCopy.list });
      void queryClient.invalidateQueries({ queryKey: queryKeys.productCopy.publishingProductOptions });
      message.success('已加入本地商品');
    },
    onError: error => message.error(error.message),
  });

  const removeMutation = useMutation({
    mutationFn: (copyId: string) => extensionApi.productCopy.remove(copyId),
    onSuccess: (_data, copyId) => {
      setSelectedProducts(items => items.filter(item => item.id !== copyId));
      void queryClient.invalidateQueries({ queryKey: queryKeys.productCopy.list });
      void queryClient.invalidateQueries({ queryKey: queryKeys.productCopy.publishingProductOptions });
      message.success('已删除本地商品');
    },
    onError: error => {
      message.error(error instanceof Error ? error.message : '删除本地商品失败');
    },
  });

  const storeNameById = useMemo(() => new Map(stores.map(store => [store.id, store.name])), [stores]);

  const currentQuery = cloud ? cloudProducts : products;
  const records: LibraryItem[] = cloud
    ? cloudRows
    : products.isPlaceholderData ? [] : products.data?.items ?? [];
  const sort = cloud ? cloudSort : localSort;
  const canSort = !cloud || cloudSortAvailable;

  // 空库、初次加载和读取失败各自显示独立状态，避免出现一张不可操作的空表。
  if (!cloud && (products.isPending || products.isError || products.data?.libraryCount === 0)) {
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
        title={cloud ? title : `${title}（${products.data?.libraryCount ?? 0}）`}
        extra={(
          <Space wrap>
            <Button
              type="primary"
              disabled={selectedProducts.length === 0}
              onClick={() => setUploadProducts(selectedProducts)}
            >
              批量上传草稿箱{selectedProducts.length > 0 ? `（${selectedProducts.length}）` : ''}
            </Button>
            {cloud && cloudSortAvailable && (
              <Space.Compact>
                <Select<CatalogProductSort['field']> aria-label="云端商品排序字段" value={cloudSort.field}
                  options={cloudSortOptions} onChange={field => changeCloudSort({ field, direction: field === 'title' ? 'asc' : 'desc' })} />
                <Select<CatalogProductSort['direction']> aria-label="云端商品排序方向" value={cloudSort.direction}
                  options={cloudSort.field === 'title'
                    ? [{ value: 'asc', label: '正序' }, { value: 'desc', label: '倒序' }]
                    : [{ value: 'desc', label: '最新优先' }, { value: 'asc', label: '最早优先' }]}
                  onChange={direction => changeCloudSort({ ...cloudSort, direction })} />
              </Space.Compact>
            )}
            <Input
              aria-label={`搜索${title}`}
              placeholder="搜索商品标题或 ID"
              allowClear
              style={{ width: 220 }}
              value={keyword}
              onChange={event => {
                setKeyword(event.target.value);
                if (cloud) setSelectedProducts([]);
              }}
            />
          </Space>
        )}
      >
        {(currentQuery.error || cloudStores.error) && <Alert showIcon type="error" title={(currentQuery.error ?? cloudStores.error)?.message} />}
        {cloud && !cloudSortAvailable && <Alert type="info" title="更新服务端后可使用云端商品排序" />}
        <Table<LibraryItem>
          rowKey="id"
          size="small"
          loading={currentQuery.isPending || keyword.trim() !== search || (!cloud && products.isPlaceholderData)}
          dataSource={records}
          locale={{ emptyText: search ? '没有匹配的商品' : '暂无商品' }}
          tableLayout="auto"
          scroll={{ x: 1120 }}
          sortDirections={['ascend', 'descend', 'ascend']}
          onChange={(_, _filters, sorter, action) => {
            if (action.action !== 'sort') return;
            if (cloud) {
              const next = sortFromColumn(sorter, CATALOG_PRODUCT_SORT_FIELDS);
              if (next) changeCloudSort(next);
            } else {
              setLocalSort(sortFromColumn(sorter, LOCAL_PRODUCT_SORT_FIELDS) ?? DEFAULT_LOCAL_PRODUCT_SORT);
              setLocalPage(1);
            }
          }}
          pagination={cloud ? { current: cloudPage, pageSize: CLOUD_PRODUCT_PAGE_SIZE, showSizeChanger: false, onChange: setCloudPage } : {
            current: products.isPlaceholderData ? localPage : products.data?.page ?? localPage,
            pageSize: products.data?.pageSize ?? 10,
            total: products.data?.total ?? 0,
            showSizeChanger: false,
            onChange: setLocalPage,
          }}
          rowSelection={{
            columnWidth: cloud ? 44 : undefined,
            selectedRowKeys: selectedProducts.map(item => item.id),
            preserveSelectedRowKeys: true,
            // 翻页继续保留勾选，只缓存上传弹窗需要的 ID 和标题。
            onChange: (_keys, rows) => setSelectedProducts(rows.map(({ id, title }) => ({ id, title }))),
          }}
          columns={[
            {
              title: '商品',
              ...(canSort && serverSortColumn('title', sort)),
              ellipsis: { showTitle: false },
              render: (_, item) => <Typography.Link className="workspace-table-title" title={item.title || item.id}
                onClick={() => setPreviewId(item.id)}>{item.title || item.id}</Typography.Link>,
            },
            {
              title: '来源商品 ID',
              ...(!cloud && serverSortColumn('id', sort)),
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
                const accountIds = cloud ? cloudStores.data?.[item.id] : item.draftAccountIds;
                if (!accountIds) return '—';
                const stores = [...new Set(accountIds.map(id => storeNameById.get(id) ?? id))];
                return stores.length ? <Tag color="success" title={stores.join('、')}>已发 {stores.length} 家店</Tag> : <Tag>未上架</Tag>;
              },
            },
            {
              title: '采集时间',
              width: 165,
              ...(canSort && serverSortColumn('collectedAt', sort)),
              render: (_, item) => new Date(item.collectedAt || item.updatedAt).toLocaleString(),
            },
            {
              title: '更新时间',
              width: 165,
              ...(canSort && serverSortColumn('updatedAt', sort)),
              render: (_: unknown, item: LibraryItem) => new Date(item.updatedAt).toLocaleString(),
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
              if (cloud) {
                const { editCloudProduct } = await import('../../background/services/product-catalog-client');
                await editCloudProduct(preview.id, updatedAt, content);
              } else {
                await extensionApi.productLibrary.edit(preview.id, updatedAt, content);
              }
              const latest = await queryClient.fetchQuery({
                queryKey: versionsKey, queryFn: () => readProductVersions(preview.id, cloud), staleTime: 0,
              });
              void queryClient.invalidateQueries({ queryKey: cloud ? queryKeys.productCatalog.products : queryKeys.productCopy.list });
              if (!cloud) void queryClient.invalidateQueries({ queryKey: queryKeys.productCopy.publishingProductOptions });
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
