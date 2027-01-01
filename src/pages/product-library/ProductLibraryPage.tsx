import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Card, Collapse, Empty, Input, Modal, Popconfirm, Select, Skeleton, Space, Spin, Table, Tag, Tooltip, Typography, message } from 'antd';
import { ArrowLeftOutlined, DeleteOutlined, DiffOutlined, FlagOutlined, PlusOutlined, RocketOutlined } from '@ant-design/icons';
import { CompactTime } from '../../components/CompactTime';
import { PageHeader } from '../../components/PageHeader';
import { queryKeys } from '../../query/query-keys';
import { extensionApi } from '../../shared/extension-api';
import {
  CATALOG_PRODUCT_SORT_FIELDS, CLOUD_PRODUCT_PAGE_SIZE, DEFAULT_CATALOG_PRODUCT_SORT, DEFAULT_LOCAL_PRODUCT_SORT,
  LOCAL_PRODUCT_SORT_FIELDS, type CatalogProductSort, type ProductLibraryRow,
} from '../../shared/product-catalog';
import { collectionFieldLabels } from '../../shared/product-collection-fields';
import { serverSortColumn, sortFromColumn } from '../../shared/table-sort-columns';
import type { Account } from '../../shared/types';
import CollectionReportDialog from './CollectionReportDialog';
import ProductEditor, { ProductVersionDiff } from './ProductEditor';
import StoreDraftUploadDialog from './StoreDraftUploadDialog';

interface Props {
  source?: 'cloud';
  sourceSwitcher?: ReactNode;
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

/**
 * 商品库主工作台：
 * - 列表视图：支持搜索、排序、上下文批量操作（批量上传草稿箱、批量删除）。
 * - 详情态：原地切换到全页编辑器（带吸顶动作栏与未保存保护），代替旧版巨型弹窗。
 */
export default function ProductLibraryPage({
  source,
  sourceSwitcher,
  stores,
  onGoCollection,
  onGoStoreManagement,
  onGoPublishing,
}: Props) {
  const cloud = source === 'cloud';
  const title = cloud ? '云端商品' : '本地商品';
  const queryClient = useQueryClient();
  const [uploadProducts, setUploadProducts] = useState<UploadProduct[]>([]);
  const [selectedProducts, setSelectedProducts] = useState<UploadProduct[]>([]);
  const [previewId, setPreviewId] = useState<string>();
  const [reportProduct, setReportProduct] = useState<{ id: string; title: string; collectedAt: number }>();
  const [showDiff, setShowDiff] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [batchDeleting, setBatchDeleting] = useState(false);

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

  // 全页编辑存在未保存修改时，阻止误刷新/关标签页丢失编辑内容。
  useEffect(() => {
    if (!previewId || !dirty) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [previewId, dirty]);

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

  /** 逐条删除已勾选的本地商品，复用既有单条删除接口并汇报结果。 */
  async function handleBatchRemove() {
    if (cloud || selectedProducts.length === 0 || batchDeleting) return;
    setBatchDeleting(true);
    let removedCount = 0;
    const failedIds: string[] = [];
    try {
      for (const item of selectedProducts) {
        try {
          await extensionApi.productCopy.remove(item.id);
          removedCount += 1;
        } catch {
          failedIds.push(item.id);
        }
      }
      setSelectedProducts(items => items.filter(item => failedIds.includes(item.id)));
      void queryClient.invalidateQueries({ queryKey: queryKeys.productCopy.list });
      void queryClient.invalidateQueries({ queryKey: queryKeys.productCopy.publishingProductOptions });
      if (failedIds.length > 0) {
        message.warning(`已删除 ${removedCount} 件，${failedIds.length} 件删除失败`);
      } else {
        message.success(`已删除 ${removedCount} 件本地商品`);
      }
    } finally {
      setBatchDeleting(false);
    }
  }

  const storeNameById = useMemo(() => new Map(stores.map(store => [store.id, store.name])), [stores]);

  const currentQuery = cloud ? cloudProducts : products;
  const records: LibraryItem[] = cloud
    ? cloudRows
    : products.isPlaceholderData ? [] : products.data?.items ?? [];
  const sort = cloud ? cloudSort : localSort;
  const canSort = !cloud || cloudSortAvailable;
  const isEmptyLibrary = !cloud && !products.isPending && !products.isError && products.data?.libraryCount === 0;

  // 全页编辑视图：替代旧版 1440px 巨型弹窗
  if (previewId) {
    return (
      <div className="workspace-page">
        <div className="workspace-sticky-bar">
          <Space size={10} style={{ minWidth: 0, flex: '1 1 280px' }}>
            {dirty ? (
              <Popconfirm title="放弃尚未保存的修改并返回列表？" onConfirm={closePreview} okText="放弃修改" cancelText="继续编辑">
                <Button icon={<ArrowLeftOutlined />}>返回商品库</Button>
              </Popconfirm>
            ) : (
              <Button icon={<ArrowLeftOutlined />} onClick={closePreview}>返回商品库</Button>
            )}
            <Typography.Text strong ellipsis style={{ maxWidth: 460 }}>
              {preview?.title || previewId}
            </Typography.Text>
            {dirty && <Tag color="warning">有未保存修改</Tag>}
            {showDiff && <Tag color="blue">原稿对比中</Tag>}
          </Space>

          <Space wrap>
            {preview && (
              <Button icon={<FlagOutlined />} onClick={() => setReportProduct(preview)}>
                报告采集问题
              </Button>
            )}
            {versions.data?.original && (
              <Button
                icon={<DiffOutlined />}
                disabled={dirty}
                onClick={() => setShowDiff(value => !value)}
              >
                {showDiff ? '返回编辑视图' : '对比采集原稿'}
              </Button>
            )}
            {!showDiff && preview && (
              <Button
                icon={<RocketOutlined />}
                disabled={dirty}
                onClick={() => setUploadProducts([preview])}
              >
                上传草稿箱
              </Button>
            )}
            {!showDiff && versions.data?.canEdit && (
              <Button type="primary" htmlType="submit" form="product-edit-form" disabled={!dirty}>
                保存修改
              </Button>
            )}
          </Space>
        </div>

        {versions.isPending && (
          <Card>
            <FlexLoading />
          </Card>
        )}
        {versions.error && <Alert showIcon type="error" title={versions.error.message} />}

        {preview && versions.data && (
          <div hidden={showDiff}>
            <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
              {preview.missingFields.length > 0 && (
                <Alert
                  type="warning"
                  showIcon
                  title="采集数据有缺项"
                  description={preview.missingFields.map(field => collectionFieldLabels[field] ?? field).join('、')}
                />
              )}
              {preview.diagnostics.warnings.length > 0 && (
                <Collapse
                  size="small"
                  items={[
                    {
                      key: 'warnings',
                      label: `采集诊断提示（${preview.diagnostics.warnings.length} 条）`,
                      children: (
                        <ul style={{ margin: 0, paddingLeft: 18 }}>
                          {preview.diagnostics.warnings.map(warning => <li key={warning}>{warning}</li>)}
                        </ul>
                      ),
                    },
                  ]}
                />
              )}
              <ProductEditor
                key={preview.id}
                product={preview}
                cloud={cloud}
                archivedImages={versions.data.archivedImages}
                onDirty={setDirty}
                save={versions.data.canEdit ? async (content, updatedAt) => {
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
                } : undefined}
              />
            </Space>
          </div>
        )}

        {preview && showDiff && versions.data?.original && (
          <ProductVersionDiff current={preview} original={versions.data.original} />
        )}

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

  return (
    <div className="workspace-page">
      <PageHeader
        title="商品库"
        meta={
          <Space size={8} wrap>
            {!cloud && products.data?.libraryCount !== undefined && (
              <span className="workspace-meta-badge">{products.data.libraryCount} 件</span>
            )}
            {sourceSwitcher}
          </Space>
        }
        description={cloud
          ? '团队云端共享商品库，可直接导入本地或发起微信小店草稿上传。'
          : '管理已采集的本地商品，支持全页改价编辑、单品与批量上传草稿箱。'}
        extra={onGoCollection && (
          <Button type="primary" icon={<PlusOutlined />} onClick={onGoCollection}>
            采集新商品
          </Button>
        )}
      />

      <Card>
        <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
          <div className="workspace-toolbar">
            <Space wrap>
              <Input
                aria-label={`搜索${title}`}
                placeholder="搜索商品标题或 ID…"
                allowClear
                style={{ width: 260 }}
                value={keyword}
                onChange={event => {
                  setKeyword(event.target.value);
                  if (cloud) setSelectedProducts([]);
                }}
              />
              {cloud && cloudSortAvailable && (
                <Space.Compact>
                  <Select<CatalogProductSort['field']>
                    aria-label="云端商品排序字段"
                    value={cloudSort.field}
                    options={cloudSortOptions}
                    onChange={field => changeCloudSort({ field, direction: field === 'title' ? 'asc' : 'desc' })}
                  />
                  <Select<CatalogProductSort['direction']>
                    aria-label="云端商品排序方向"
                    value={cloudSort.direction}
                    options={cloudSort.field === 'title'
                      ? [{ value: 'asc', label: '正序' }, { value: 'desc', label: '倒序' }]
                      : [{ value: 'desc', label: '最新优先' }, { value: 'asc', label: '最早优先' }]}
                    onChange={direction => changeCloudSort({ ...cloudSort, direction })}
                  />
                </Space.Compact>
              )}
            </Space>
          </div>

          {selectedProducts.length > 0 && (
            <div className="workspace-bulk-bar">
              <Typography.Text strong className="tabular-nums">
                已选择 {selectedProducts.length} 件商品
              </Typography.Text>
              <Space wrap>
                <Button
                  type="primary"
                  icon={<RocketOutlined />}
                  onClick={() => setUploadProducts(selectedProducts)}
                >
                  批量上传草稿箱（{selectedProducts.length}）
                </Button>
                {!cloud && (
                  <Popconfirm
                    title={`确认删除选中的 ${selectedProducts.length} 件本地商品？`}
                    description="只删除本地采集快照，不影响已在微信小店创建的草稿。"
                    okText="删除"
                    cancelText="取消"
                    okButtonProps={{ danger: true }}
                    onConfirm={() => void handleBatchRemove()}
                  >
                    <Button danger icon={<DeleteOutlined />} loading={batchDeleting}>
                      批量删除
                    </Button>
                  </Popconfirm>
                )}
                <Button onClick={() => setSelectedProducts([])}>取消选择</Button>
              </Space>
            </div>
          )}

          {(currentQuery.error || cloudStores.error) && (
            <Alert
              showIcon
              type="error"
              title={(currentQuery.error ?? cloudStores.error)?.message}
              action={!cloud && products.isError && <Button size="small" onClick={() => void products.refetch()}>重试</Button>}
            />
          )}
          {cloud && !cloudSortAvailable && <Alert type="info" title="更新服务端后可使用云端商品排序" />}

          {!cloud && products.isPending ? (
            <Skeleton active paragraph={{ rows: 6 }} />
          ) : isEmptyLibrary ? (
            <Empty description="暂无本地商品，先采集几件商品吧" className="workspace-empty">
              {onGoCollection && <Button type="primary" onClick={onGoCollection}>去采集商品</Button>}
            </Empty>
          ) : (
            <Table<LibraryItem>
              rowKey="id"
              size="small"
              loading={currentQuery.isPending || keyword.trim() !== search || (!cloud && products.isPlaceholderData)}
              dataSource={records}
              locale={{ emptyText: search ? '没有匹配的商品' : '暂无商品' }}
              tableLayout="auto"
              scroll={{ x: 960 }}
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
                  render: (_, item) => (
                    <Typography.Link
                      className="workspace-table-title"
                      title={item.title || item.id}
                      onClick={() => setPreviewId(item.id)}
                    >
                      {item.title || item.id}
                    </Typography.Link>
                  ),
                },
                {
                  title: '来源商品 ID',
                  ...(!cloud && serverSortColumn('id', sort)),
                  width: 188,
                  ellipsis: true,
                  render: (_, item) => <Typography.Text className="workspace-copy-id" copyable>{item.id}</Typography.Text>,
                },
                {
                  title: '采集检查',
                  width: 96,
                  render: (_, item) => item.missingFields.length ? (
                    <Tooltip title={`缺少：${item.missingFields.map(field => collectionFieldLabels[field] ?? field).join('、')}`}>
                      <Tag variant="outlined" color="warning">缺 {item.missingFields.length} 项</Tag>
                    </Tooltip>
                  ) : (
                    <Tag variant="outlined" color="success">完整</Tag>
                  ),
                },
                {
                  title: '上架状态',
                  width: 108,
                  render: (_, item) => {
                    const accountIds = cloud ? cloudStores.data?.[item.id] : item.draftAccountIds;
                    if (!accountIds) return '—';
                    const shopNames = [...new Set(accountIds.map(id => storeNameById.get(id) ?? id))];
                    return shopNames.length
                      ? <Tooltip title={shopNames.join('、')}><Tag variant="outlined" color="success">已发 {shopNames.length} 店</Tag></Tooltip>
                      : <Tag variant="outlined">未上架</Tag>;
                  },
                },
                {
                  title: '采集时间',
                  width: 142,
                  ...(canSort && serverSortColumn('collectedAt', sort)),
                  render: (_, item) => <CompactTime value={item.collectedAt || item.updatedAt} />,
                },
                {
                  title: '更新时间',
                  width: 142,
                  ...(canSort && serverSortColumn('updatedAt', sort)),
                  render: (_: unknown, item: LibraryItem) => <CompactTime value={item.updatedAt} />,
                },
                {
                  title: '操作',
                  width: cloud ? 226 : 204,
                  fixed: 'right',
                  render: (_, item) => (
                    <Space size={4}>
                      <Button size="small" type="primary" onClick={() => setUploadProducts([item])}>上传草稿箱</Button>
                      <Button size="small" onClick={() => setPreviewId(item.id)}>编辑</Button>
                      {cloud ? (
                        <Button
                          size="small"
                          loading={importMutation.isPending && importMutation.variables === item.id}
                          onClick={() => importMutation.mutate(item.id)}
                        >
                          加入本地
                        </Button>
                      ) : (
                        <Button
                          size="small"
                          danger
                          loading={removeMutation.isPending && removeMutation.variables === item.id}
                          onClick={() => Modal.confirm({
                            title: '确认删除该本地商品？',
                            content: '只删除本地采集快照，不影响已在微信小店创建的草稿。',
                            okText: '删除',
                            cancelText: '取消',
                            okButtonProps: { danger: true },
                            onOk: () => removeMutation.mutateAsync(item.id),
                          })}
                        >
                          删除
                        </Button>
                      )}
                    </Space>
                  ),
                },
              ]}
            />
          )}

          {cloud && cloudProducts.hasNextPage && (
            <Button loading={cloudProducts.isFetchingNextPage} onClick={() => void cloudProducts.fetchNextPage()}>
              加载更多云端商品
            </Button>
          )}
        </Space>
      </Card>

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

function FlexLoading() {
  return (
    <div style={{ display: 'flex', justifyContent: 'center', paddingBlock: 48 }}>
      <Spin description="正在读取商品详情…"><div style={{ minWidth: 160, minHeight: 40 }} /></Spin>
    </div>
  );
}
