import { useEffect, useRef, useState } from 'react';
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Checkbox, Modal, Radio, Select, Space, Table, Tag, Typography, theme } from 'antd';
import { queryKeys } from '../../query/query-keys';
import { extensionApi } from '../../shared/extension-api';
import type { Account, ProductCopyRecord, ProductCopyStoreUploadResult } from '../../shared/types';

import StoreFreightTemplateDialog from '../store-management/StoreFreightTemplateDialog';

type Store = Pick<Account, 'id' | 'name'>;

interface UploadTaskRow {
  rowKey: string;
  productId: string;
  productTitle: string;
  storeId: string;
  storeName: string;
  status: 'pending' | 'uploading' | 'failed' | ProductCopyStoreUploadResult['status'];
  wxProductId?: string;
  error?: string;
}

interface UploadLogLine {
  timestamp: number;
  store: string;
  message: string;
}

const statusLabels: Record<UploadTaskRow['status'], string> = {
  pending: '待上传',
  uploading: '上传中',
  created: '已创建草稿',
  existing: '已有创建记录',
  failed: '失败',
};

interface Props {
  products: UploadProduct[];
  source?: 'cloud';
  stores: Store[];
  onClose: () => void;
  onGoStoreManagement?: () => void;
  onGoPublishing?: () => void;
}

type UploadProduct = Pick<ProductCopyRecord, 'id' | 'title'>;

function makeTaskKey(productId: string, storeId: string): string {
  return `${productId}::${storeId}`;
}

/** 展示用户确认的目标店铺，依次提交独立请求并支持单品/多品批量创建微信草稿。 */
export default function StoreDraftUploadDialog({ products, source, stores, onClose, onGoStoreManagement, onGoPublishing }: Props) {
  const queryClient = useQueryClient();
  const { token } = theme.useToken();
  const [mode, setMode] = useState<'single' | 'all'>('single');
  const [selectedId, setSelectedId] = useState<string>(() => (stores.length === 1 ? stores[0].id : undefined) as string);
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>();
  const [forceRecreate, setForceRecreate] = useState(false);
  const [forceRefreshCache, setForceRefreshCache] = useState(false);
  const [freightStore, setFreightStore] = useState<Store>();
  const [running, setRunning] = useState(false);
  const [logs, setLogs] = useState<UploadLogLine[]>([]);
  const [now, setNow] = useState(Date.now);
  const logPane = useRef<HTMLDivElement>(null);
  const followLog = useRef(true);
  const [results, setResults] = useState<UploadTaskRow[]>([]);

  const isMultiProduct = products.length > 1;
  const targets = mode === 'all' ? stores : stores.filter(store => store.id === selectedId);
  const failedRows = results.filter(row => row.status === 'failed');
  const existingRows = results.filter(row => row.status === 'existing');
  const options = stores.map(store => ({ value: store.id, label: store.name }));
  const hasResults = results.length > 0;

  const nextTaskStores = hasResults
    ? stores.filter(store => (failedRows.length > 0 ? failedRows : existingRows).some(row => row.storeId === store.id))
    : targets;

  const appSettingsQuery = useQuery({
    queryKey: queryKeys.appSettings.item,
    queryFn: () => extensionApi.settings.get(),
  });
  const globalTemplates = appSettingsQuery.data?.publishingTemplates ?? [];
  const defaultTemplate = globalTemplates.find(item => item.isDefault) ?? globalTemplates[0];
  const effectiveTemplate = globalTemplates.find(item => item.id === selectedTemplateId) ?? defaultTemplate;

  const queries = useQueries({
    queries: stores.map(store => ({
      queryKey: queryKeys.productCopy.defaultSettings(store.id),
      queryFn: () => extensionApi.productCopy.getDefaultSettings(store.id),
    })),
  });
  const settingsByStore = new Map(stores.map((store, index) => [store.id, queries[index]]));
  const incomplete = nextTaskStores.filter(store => !settingsByStore.get(store.id)?.data?.expressTemplateId);
  const waitingForTemplates = appSettingsQuery.isPending || nextTaskStores.some(store => settingsByStore.get(store.id)?.isPending);
  const canUpload = products.length > 0 && nextTaskStores.length > 0 && !waitingForTemplates && !incomplete.length && Boolean(effectiveTemplate);

  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [running]);

  useEffect(() => {
    const pane = logPane.current;
    if (pane && followLog.current) pane.scrollTop = pane.scrollHeight;
  }, [logs]);

  function appendLog(store: string, message: string, timestamp = Date.now()) {
    setLogs(lines => [...lines, { timestamp, store, message }]);
    setNow(Date.now());
  }

  function updateRow(rowKey: string, patch: Partial<UploadTaskRow>) {
    setResults(rows => rows.map(row => (row.rowKey === rowKey ? { ...row, ...patch } : row)));
  }

  async function runTasks(tasks: Array<{ product: UploadProduct; store: Store }>, force = forceRecreate) {
    if (!effectiveTemplate || tasks.length === 0) return;
    const chosenTemplate = effectiveTemplate;
    setRunning(true);
    followLog.current = true;
    const requestId = crypto.randomUUID();
    const storeNames = new Map(stores.map(store => [store.id, store.name]));
    const taskKeys = new Set(tasks.map(task => makeTaskKey(task.product.id, task.store.id)));

    const unsubscribe = extensionApi.productCopy.onStoreUploadProgress(event => {
      if (event.requestId !== requestId) return;
      const name = storeNames.get(event.accountId);
      if (name) appendLog(name, event.message, event.timestamp);
    });

    setResults(rows => (rows.length === 0
      ? tasks.map(({ product, store }) => ({
          rowKey: makeTaskKey(product.id, store.id),
          productId: product.id,
          productTitle: product.title || product.id,
          storeId: store.id,
          storeName: store.name,
          status: 'pending',
        }))
      : rows.map(row => (taskKeys.has(row.rowKey) ? { ...row, status: 'pending', error: undefined, wxProductId: undefined } : row))));

    try {
      const touchedStoreIds = new Set<string>();
      const touchedProductIds = new Set<string>();

      for (const { product, store } of tasks) {
        const rowKey = makeTaskKey(product.id, store.id);
        touchedStoreIds.add(store.id);
        touchedProductIds.add(product.id);
        updateRow(rowKey, { status: 'uploading', error: undefined });
        appendLog(store.name, isMultiProduct ? `开始处理「${product.title || product.id}」` : '开始处理这家店铺');
        try {
          const settings = settingsByStore.get(store.id)?.data;
          if (!settings?.expressTemplateId) throw new Error('请先在店铺管理绑定运费模板');
          const result = await extensionApi.productCopy.uploadToStore(product.id, store.id, requestId, {
            id: chosenTemplate.id,
            name: chosenTemplate.name,
            priceMultiplier: chosenTemplate.priceMultiplier,
            minSkuPriceFen: chosenTemplate.minSkuPriceFen,
            expressTemplateId: settings.expressTemplateId,
          }, { force, forceRefreshCache, source });
          updateRow(rowKey, { status: result.status, wxProductId: result.productId });
          appendLog(store.name, result.status === 'created'
            ? `草稿已创建，微信商品 ID ${result.productId}`
            : `已有创建记录，微信商品 ID ${result.productId}`);
        } catch (error) {
          const reason = error instanceof Error ? error.message : '草稿上传失败';
          updateRow(rowKey, { status: 'failed', error: reason });
          appendLog(store.name, `处理失败：${reason}`);
        }
      }

      for (const storeId of touchedStoreIds) {
        void queryClient.invalidateQueries({ queryKey: queryKeys.productCopy.createdProducts(storeId) });
      }
      for (const productId of touchedProductIds) {
        void queryClient.invalidateQueries({ queryKey: queryKeys.productCopy.createdProductsForCopy(productId) });
      }
      void queryClient.invalidateQueries({ queryKey: ['productCopy', 'publishingRecords'] });
    } finally {
      unsubscribe();
      setRunning(false);
    }
  }

  function startInitialUpload() {
    if (!canUpload) return;
    const tasks: Array<{ product: UploadProduct; store: Store }> = [];
    for (const product of products) {
      for (const store of targets) {
        tasks.push({ product, store });
      }
    }
    void runTasks(tasks, forceRecreate);
  }

  function retryRows(rows: UploadTaskRow[], forceOverride: boolean) {
    const productById = new Map(products.map(item => [item.id, item]));
    const storeById = new Map(stores.map(item => [item.id, item]));
    const tasks = rows
      .map(row => ({ product: productById.get(row.productId), store: storeById.get(row.storeId) }))
      .filter((item): item is { product: UploadProduct; store: Store } => Boolean(item.product && item.store));
    void runTasks(tasks, forceOverride);
  }

  const currentLog = logs.at(-1);
  const elapsed = currentLog ? Math.max(0, Math.floor((now - currentLog.timestamp) / 1000)) : 0;
  const totalTasks = products.length * targets.length;

  return (
    <>
      <Modal
        open
        title={isMultiProduct ? `批量上传草稿箱（${products.length} 个商品）` : '上传到微信小店草稿箱'}
        width={760}
        style={{ top: 16, paddingBottom: 16 }}
        styles={{
          container: { display: 'flex', flexDirection: 'column', maxHeight: 'calc(100dvh - 32px)' },
          header: { flexShrink: 0 },
          body: { minHeight: 0, overflowY: 'auto' },
          footer: { flexShrink: 0 },
        }}
        onCancel={onClose}
        closable={!running}
        keyboard={!running}
        mask={{ closable: !running }}
        cancelText="关闭"
        cancelButtonProps={{ disabled: running }}
        okText={hasResults
          ? (failedRows.length > 0
            ? `重试失败项（${failedRows.length}）`
            : existingRows.length > 0
              ? `强制重新创建草稿（${existingRows.length}）`
              : '上传完成')
          : `上传到草稿箱${totalTasks ? `（${totalTasks} 条任务）` : ''}`}
        okButtonProps={{ disabled: !canUpload }}
        confirmLoading={running}
        onOk={() => {
          if (hasResults) {
            if (failedRows.length > 0) retryRows(failedRows, forceRecreate);
            else if (existingRows.length > 0) retryRows(existingRows, true);
            return;
          }
          startInitialUpload();
        }}
      >
        <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
          {isMultiProduct ? (
            <Typography.Text type="secondary">
              已选择 {products.length} 个商品：{products.slice(0, 3).map(item => item.title || item.id).join('、')}
              {products.length > 3 ? ` 等 ${products.length} 项` : ''}
            </Typography.Text>
          ) : (
            <span>{products[0]?.title || products[0]?.id}</span>
          )}

          {hasResults ? (
            <Space orientation="vertical" size="small" style={{ width: '100%' }}>
              <Space wrap size={4}>
                <Tag color="success">已创建 {results.filter(row => row.status === 'created').length}</Tag>
                <Tag>已有草稿 {existingRows.length}</Tag>
                <Tag color={failedRows.length ? 'error' : undefined}>失败 {failedRows.length}</Tag>
              </Space>
              <Table<UploadTaskRow>
                rowKey="rowKey"
                size="small"
                scroll={{ x: 460 }}
                pagination={{ pageSize: 8, hideOnSinglePage: true }}
                dataSource={results}
                columns={[
                  ...(isMultiProduct ? [{ title: '商品', dataIndex: 'productTitle', ellipsis: true }] : []),
                  { title: '微信小店', dataIndex: 'storeName', width: 130 },
                  {
                    title: '结果',
                    width: 120,
                    render: (_, row) => (
                      <Tag color={row.status === 'failed' ? 'error' : row.status === 'created' ? 'success' : undefined}>
                        {statusLabels[row.status]}
                      </Tag>
                    ),
                  },
                  {
                    title: '微信商品 ID / 失败原因',
                    render: (_, row) => row.error || row.wxProductId || '—',
                  },
                ]}
              />
              {!running && onGoPublishing && (
                <Typography.Link onClick={() => { onClose(); onGoPublishing(); }}>
                  前往「上架记录」查看完整流水或提交审核 →
                </Typography.Link>
              )}
            </Space>
          ) : null}

          {!running && (!hasResults || nextTaskStores.length > 0) && (
            <>
              {!hasResults && <Radio.Group aria-label="上传范围" value={mode} onChange={event => setMode(event.target.value)}
                options={[{ label: '单店', value: 'single' }, { label: '全部店铺', value: 'all' }]} />}
              {stores.length ? (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 230px), 1fr))', gap: 12 }}>
                  {!hasResults && <Space orientation="vertical" size={4} style={{ width: '100%' }}>
                    <Typography.Text strong>目标店铺</Typography.Text>
                    {mode === 'single' ? (
                      <Select aria-label="选择微信小店" placeholder="请选择目标店铺" value={selectedId}
                        options={options} onChange={setSelectedId} style={{ width: '100%' }} />
                    ) : <Space wrap>{targets.map(store => <Tag key={store.id}>{store.name}</Tag>)}</Space>}
                  </Space>}
                  <Space orientation="vertical" size={4} style={{ width: '100%' }}>
                    <Typography.Text strong>上架模板</Typography.Text>
                    <Select aria-label="选择上架模板" placeholder="请选择上架模板"
                      loading={appSettingsQuery.isPending} value={effectiveTemplate?.id}
                      options={globalTemplates.map(item => ({
                        value: item.id, label: `${item.name}${item.isDefault ? '（默认）' : ''} · × ${item.priceMultiplier}`,
                      }))}
                      onChange={setSelectedTemplateId} style={{ width: '100%' }} />
                  </Space>
                </div>
              ) : (
                <Alert type="info" showIcon title="请先绑定微信小店" action={onGoStoreManagement && (
                  <Button size="small" onClick={() => { onClose(); onGoStoreManagement(); }}>去绑定</Button>
                )} />
              )}
              {waitingForTemplates && nextTaskStores.length > 0 && <Typography.Text type="secondary">正在读取店铺绑定</Typography.Text>}
              {!waitingForTemplates && incomplete.length > 0 && (
                <Alert type="warning" showIcon title="以下店铺需要绑定运费模板" description={
                  <Space wrap>{incomplete.map(store => (
                    <Button size="small" key={store.id} onClick={() => setFreightStore(store)}>{store.name} · 去绑定</Button>
                  ))}</Space>
                } />
              )}
              <details>
                <summary>高级选项{forceRecreate || forceRefreshCache ? '（已启用）' : ''}</summary>
                <Space orientation="vertical" size={4} style={{ marginTop: 8 }}>
                  {!hasResults && <Checkbox checked={forceRecreate} onChange={event => setForceRecreate(event.target.checked)}>
                    已有创建记录时强制重新创建草稿
                  </Checkbox>}
                  <Checkbox checked={forceRefreshCache} onChange={event => setForceRefreshCache(event.target.checked)}>
                    强制重新匹配类目和属性（不走服务端缓存）
                  </Checkbox>
                </Space>
              </details>

    </>
        )}

        {currentLog && (
          <section aria-label="上传进度">

            {running && (
              <div style={{ marginBlock: 6 }}>
                <Typography.Text type="secondary">
                  {currentLog.store} · {currentLog.message}（已等待 {elapsed} 秒）
                </Typography.Text>
              </div>
            )}
            <details onToggle={event => {
              const pane = logPane.current;
              if (event.currentTarget.open && pane && followLog.current) pane.scrollTop = pane.scrollHeight;
            }}>
              <summary>详细上传日志（{logs.length} 条）</summary>
              <div ref={logPane} role="log" aria-label="实时上传日志" tabIndex={0}
                onScroll={event => {
                  const pane = event.currentTarget;
                  followLog.current = pane.scrollHeight - pane.scrollTop - pane.clientHeight < 24;
                }}
                style={{
                  maxHeight: 'min(260px, 33vh)', minHeight: 100, overflowY: 'auto', overflowWrap: 'anywhere',
                  padding: '10px 12px', background: token.colorFillQuaternary,
                  border: `1px solid ${token.colorBorderSecondary}`, borderRadius: token.borderRadius,
                  fontFamily: token.fontFamilyCode, fontSize: token.fontSizeSM, lineHeight: 1.7,
                }}>
                {logs.map((line, index) => (
                  <div key={index}>
                    {new Date(line.timestamp).toLocaleTimeString('zh-CN', { hour12: false })} [{line.store}] {line.message}
                  </div>
                ))}
              </div>
            </details>
          </section>
        )}
      </Space>
    </Modal>
    {freightStore && <StoreFreightTemplateDialog store={freightStore} onClose={() => setFreightStore(undefined)} />}
    </>
  );
}
