import { useEffect, useRef, useState } from 'react';
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Checkbox, Collapse, Modal, Progress, Radio, Select, Space, Table, Tag, Typography, theme } from 'antd';
import { queryKeys } from '../../query/query-keys';
import { extensionApi } from '../../shared/extension-api';
import type { Account, ProductCopyRecord, ProductCopyStoreUploadResult } from '../../shared/types';
import { compareTableText } from '../../shared/table-sort';

import StoreFreightTemplateDialog from '../store-management/StoreFreightTemplateDialog';

import { runStoreDraftQueue } from './store-draft-upload-queue';

type Store = Pick<Account, 'id' | 'name'>;

interface UploadTaskRow {
  rowKey: string;
  productId: string;
  productTitle: string;
  storeId: string;
  storeName: string;
  status: 'pending' | 'uploading' | 'failed' | 'stopped' | 'paused' | ProductCopyStoreUploadResult['status'];
  step?: string;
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
  stopped: '未开始',
  paused: '店铺限流',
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

/**
 * 批量上传微信小店草稿箱向导：
 * 阶段 1（配置与预检）聚焦目标店铺、模板与运费模板就绪校验；
 * 阶段 2（执行看板）展示进度条、任务状态与可折叠的详细日志。
 */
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
  const [concurrency, setConcurrency] = useState(3);
  const [stopping, setStopping] = useState(false);
  const runningRef = useRef(false);
  const stopRequested = useRef(false);
  const logPane = useRef<HTMLDivElement>(null);
  const followLog = useRef(true);
  const [results, setResults] = useState<UploadTaskRow[]>([]);

  const isMultiProduct = products.length > 1;
  const targets = mode === 'all' ? stores : stores.filter(store => store.id === selectedId);
  const failedRows = results.filter(row => row.status === 'failed');
  const queuedRows = results.filter(row => row.status === 'pending');
  const activeRows = results.filter(row => row.status === 'uploading');
  const remainingRows = results.filter(row => row.status === 'stopped' || row.status === 'paused');
  const createdRows = results.filter(row => row.status === 'created');
  const existingRows = results.filter(row => row.status === 'existing');
  const retryableRows = [...remainingRows, ...failedRows];
  const orderedRows = [
    ...activeRows,
    ...failedRows,
    ...remainingRows,
    ...queuedRows,
    ...results.filter(row => row.status === 'created' || row.status === 'existing'),
  ];
  const options = stores.map(store => ({ value: store.id, label: store.name }));
  const hasResults = results.length > 0;
  const finishedCount = results.length - queuedRows.length - activeRows.length;
  const progressPercent = results.length > 0 ? Math.round((finishedCount / results.length) * 100) : 0;

  const nextTaskStores = hasResults
    ? stores.filter(store => (retryableRows.length > 0 ? retryableRows : existingRows).some(row => row.storeId === store.id))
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
    const pane = logPane.current;
    if (pane && followLog.current) pane.scrollTop = pane.scrollHeight;
  }, [logs]);

  function appendLog(store: string, message: string, timestamp = Date.now()) {
    setLogs(lines => [...lines, { timestamp, store, message }]);
  }

  function updateRow(rowKey: string, patch: Partial<UploadTaskRow>) {
    setResults(rows => rows.map(row => (row.rowKey === rowKey ? { ...row, ...patch } : row)));
  }

  async function runTasks(tasks: Array<{ product: UploadProduct; store: Store }>, force = forceRecreate) {
    if (runningRef.current || !effectiveTemplate || tasks.length === 0) return;
    const chosenTemplate = effectiveTemplate;
    runningRef.current = true;
    stopRequested.current = false;
    setStopping(false);
    setRunning(true);
    followLog.current = true;
    const taskKeys = new Set(tasks.map(task => makeTaskKey(task.product.id, task.store.id)));
    const progressByRequest = new Map<string, { rowKey: string; storeLabel: string }>();

    // 每条商品×店铺任务使用独立请求 ID，同店并发也能准确归属进度。
    const unsubscribe = extensionApi.productCopy.onStoreUploadProgress(event => {
      const task = progressByRequest.get(event.requestId);
      if (!task) return;
      updateRow(task.rowKey, { step: event.message });
      appendLog(task.storeLabel, event.message, event.timestamp);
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
      : rows.map(row => (taskKeys.has(row.rowKey) ? { ...row, status: 'pending', error: undefined, wxProductId: undefined, step: undefined } : row))));

    try {
      const touchedStoreIds = new Set<string>();
      const touchedProductIds = new Set<string>();
      const { pending, pausedStores } = await runStoreDraftQueue(tasks, {
        concurrency,
        perStore: 2,
        storeId: task => task.store.id,
        shouldStop: () => stopRequested.current,
        run: async ({ product, store }) => {
          const rowKey = makeTaskKey(product.id, store.id);
          const requestId = crypto.randomUUID();
          const storeLabel = `${store.name} · ${product.id}`;
          progressByRequest.set(requestId, { rowKey, storeLabel });
          touchedStoreIds.add(store.id);
          touchedProductIds.add(product.id);
          updateRow(rowKey, { status: 'uploading', step: '正在开始上传' });
          appendLog(storeLabel, '开始上传草稿箱');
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
            appendLog(storeLabel, `${statusLabels[result.status]}，微信商品 ID ${result.productId}`);
          } catch (error) {
            const reason = error instanceof Error ? error.message : '草稿上传失败';
            updateRow(rowKey, { status: 'failed', error: reason });
            appendLog(storeLabel, `处理失败：${reason}`);
            // 仅微信接口明确报告频率限制时暂停该店，平台模型额度错误仍按单条处理。
            if (/微信小店接口(?: HTTP 429\b|返回错误[^\n]*?(?:频率超限|频率限制|请求过于频繁|api freq out of limit))/iu.test(reason)) {
              appendLog(storeLabel, '微信接口限流，暂停该店后续任务');
              return 'pause-store';
            }
          } finally {
            progressByRequest.delete(requestId);
          }
        },
      });
      for (const { product, store } of pending) {
        const paused = pausedStores.has(store.id);
        updateRow(makeTaskKey(product.id, store.id), {
          status: paused ? 'paused' : 'stopped',
          step: paused ? '该店铺限流，等待手动继续' : '已停止排队，尚未发送请求',
        });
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
      runningRef.current = false;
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

  const totalTasks = products.length * targets.length;
  const nothingLeftToAction = hasResults && !running && retryableRows.length === 0 && existingRows.length === 0;

  return (
    <>
      <Modal
        open
        title={isMultiProduct ? `批量上传草稿箱（${products.length} 个商品）` : '上传到微信小店草稿箱'}
        width={880}
        style={{ top: 20, paddingBottom: 20 }}
        styles={{
          container: { display: 'flex', flexDirection: 'column', maxHeight: 'calc(100dvh - 40px)' },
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
          ? (remainingRows.length > 0
            ? `继续未完成项（${retryableRows.length}）`
            : failedRows.length > 0
              ? `重试失败项（${failedRows.length}）`
              : existingRows.length > 0
                ? `强制重新创建草稿（${existingRows.length}）`
                : '上传完成')
          : `开始上传${totalTasks ? `（${totalTasks} 条任务）` : ''}`}
        okButtonProps={{ disabled: !canUpload || nothingLeftToAction }}
        confirmLoading={running}
        footer={(_, { OkBtn, CancelBtn }) => running ? (
          <Button
            danger
            disabled={stopping}
            onClick={() => {
              stopRequested.current = true;
              setStopping(true);
            }}
          >
            {stopping ? '等待已发出的任务完成…' : '停止排队'}
          </Button>
        ) : (
          <Space>
            {hasResults && onGoPublishing && (
              <Button onClick={() => { onClose(); onGoPublishing(); }}>
                前往「上货中心」查看或提审
              </Button>
            )}
            <CancelBtn />
            {!nothingLeftToAction && <OkBtn />}
          </Space>
        )}
        onOk={() => {
          if (hasResults) {
            if (retryableRows.length > 0) retryRows(retryableRows, forceRecreate);
            else if (existingRows.length > 0) retryRows(existingRows, true);
            return;
          }
          startInitialUpload();
        }}
      >
        <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
          {/* 选中商品摘要条 */}
          <div
            style={{
              padding: '8px 12px',
              background: '#F8FAFC',
              border: '1px solid #E5E7EB',
              borderRadius: 8,
            }}
          >
            {isMultiProduct ? (
              <Typography.Text type="secondary">
                已选择 <strong className="tabular-nums">{products.length}</strong> 个商品：
                {products.slice(0, 3).map(item => item.title || item.id).join('、')}
                {products.length > 3 ? ` 等 ${products.length} 项` : ''}
              </Typography.Text>
            ) : (
              <Typography.Text strong>{products[0]?.title || products[0]?.id}</Typography.Text>
            )}
          </div>

          {/* 阶段 2：执行看板 */}
          {hasResults && (
            <Space orientation="vertical" size="small" style={{ width: '100%' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                <div style={{ flex: '1 1 240px' }}>
                  <Progress
                    percent={progressPercent}
                    status={running ? 'active' : failedRows.length > 0 ? 'exception' : 'success'}
                    size="small"
                  />
                </div>
                <Space wrap size={4}>
                  <Tag color="processing" className="tabular-nums">执行中 {activeRows.length}</Tag>
                  <Tag className="tabular-nums">排队 {queuedRows.length}</Tag>
                  {remainingRows.length > 0 && <Tag color="warning" className="tabular-nums">未开始 {remainingRows.length}</Tag>}
                  <Tag color="success" className="tabular-nums">已创建 {createdRows.length}</Tag>
                  <Tag className="tabular-nums">已有草稿 {existingRows.length}</Tag>
                  <Tag color={failedRows.length ? 'error' : undefined} className="tabular-nums">失败 {failedRows.length}</Tag>
                </Space>
              </div>
              <Table<UploadTaskRow>
                rowKey="rowKey"
                size="small"
                scroll={{ x: 460 }}
                pagination={{ pageSize: 8, hideOnSinglePage: true }}
                dataSource={orderedRows}
                columns={[
                  ...(isMultiProduct ? [{
                    title: '商品',
                    dataIndex: 'productTitle',
                    ellipsis: true,
                    sorter: (a: UploadTaskRow, b: UploadTaskRow) => compareTableText(a.productTitle, b.productTitle),
                  }] : []),
                  {
                    title: '微信小店',
                    dataIndex: 'storeName',
                    width: 130,
                    sorter: (a, b) => compareTableText(a.storeName, b.storeName),
                  },
                  {
                    title: '结果',
                    key: 'status',
                    width: 118,
                    sorter: (a, b) => compareTableText(statusLabels[a.status], statusLabels[b.status]),
                    render: (_, row) => (
                      <Tag color={
                        row.status === 'failed' ? 'error'
                          : row.status === 'created' ? 'success'
                            : row.status === 'uploading' ? 'processing'
                              : row.status === 'paused' ? 'warning' : undefined
                      }>
                        {statusLabels[row.status]}
                      </Tag>
                    ),
                  },
                  {
                    title: '当前步骤 / 结果',
                    ellipsis: true,
                    render: (_, row) => row.error || row.wxProductId || row.step || '—',
                  },
                ]}
              />
            </Space>
          )}

          {/* 阶段 1：配置与预检（运行中隐藏配置区，避免表单与进度抢焦点） */}
          {!running && (!hasResults || nextTaskStores.length > 0) && (
            <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
              {!hasResults && (
                <div>
                  <Typography.Text strong style={{ display: 'block', marginBottom: 6 }}>
                    上传店铺范围
                  </Typography.Text>
                  <Radio.Group
                    aria-label="上传范围"
                    value={mode}
                    optionType="button"
                    buttonStyle="solid"
                    onChange={event => setMode(event.target.value)}
                    options={[{ label: '指定单店', value: 'single' }, { label: '全部已绑定店铺', value: 'all' }]}
                  />
                </div>
              )}

              {stores.length ? (
                <div className="workspace-form-grid">
                  {!hasResults && (
                    <Space orientation="vertical" size={4} style={{ width: '100%' }}>
                      <Typography.Text strong>目标店铺</Typography.Text>
                      {mode === 'single' ? (
                        <Select
                          aria-label="选择微信小店"
                          placeholder="请选择目标店铺"
                          value={selectedId}
                          options={options}
                          onChange={setSelectedId}
                          style={{ width: '100%' }}
                        />
                      ) : (
                        <Space wrap>{targets.map(store => <Tag key={store.id}>{store.name}</Tag>)}</Space>
                      )}
                    </Space>
                  )}
                  <Space orientation="vertical" size={4} style={{ width: '100%' }}>
                    <Typography.Text strong>上架模板</Typography.Text>
                    <Select
                      aria-label="选择上架模板"
                      placeholder="请选择上架模板"
                      loading={appSettingsQuery.isPending}
                      value={effectiveTemplate?.id}
                      options={globalTemplates.map(item => ({
                        value: item.id,
                        label: `${item.name}${item.isDefault ? '（默认）' : ''} · × ${item.priceMultiplier}`,
                      }))}
                      onChange={setSelectedTemplateId}
                      style={{ width: '100%' }}
                    />
                  </Space>
                </div>
              ) : (
                <Alert
                  type="info"
                  showIcon
                  title="尚未绑定微信小店"
                  description="请先在店铺管理绑定至少一家微信小店后再上传草稿。"
                  action={onGoStoreManagement && (
                    <Button size="small" type="primary" onClick={() => { onClose(); onGoStoreManagement(); }}>
                      去绑定店铺
                    </Button>
                  )}
                />
              )}

              {waitingForTemplates && nextTaskStores.length > 0 && (
                <Typography.Text type="secondary">正在检查店铺运费模板配置…</Typography.Text>
              )}

              {!waitingForTemplates && incomplete.length > 0 && (
                <Alert
                  type="warning"
                  showIcon
                  title="上传前请先绑定以下店铺的运费模板"
                  description={
                    <Space wrap>
                      {incomplete.map(store => (
                        <Button size="small" key={store.id} onClick={() => setFreightStore(store)}>
                          {store.name} · 立即绑定
                        </Button>
                      ))}
                    </Space>
                  }
                />
              )}

              {!hasResults && totalTasks > 0 && (
                <Typography.Text type="secondary" className="tabular-nums">
                  预计执行：{products.length} 件商品 × {targets.length} 家店 = {totalTasks} 条上传任务
                </Typography.Text>
              )}

              <Collapse
                size="small"
                items={[
                  {
                    key: 'advanced',
                    label: `高级上传选项${forceRecreate || forceRefreshCache ? '（已启用强制选项）' : ''}`,
                    children: (
                      <Space orientation="vertical" size={8}>
                        <Space wrap>
                          <label htmlFor="draft-upload-concurrency">并发任务数</label>
                          <Select
                            id="draft-upload-concurrency"
                            size="small"
                            value={concurrency}
                            onChange={setConcurrency}
                            options={[1, 2, 3, 4, 5].map(value => ({ value, label: `${value} 条并发` }))}
                          />
                          <Typography.Text type="secondary">同店上限 2 条</Typography.Text>
                        </Space>
                        {!hasResults && (
                          <Checkbox checked={forceRecreate} onChange={event => setForceRecreate(event.target.checked)}>
                            已有创建记录时强制重新创建草稿
                          </Checkbox>
                        )}
                        <Checkbox checked={forceRefreshCache} onChange={event => setForceRefreshCache(event.target.checked)}>
                          强制重新匹配类目和属性（不走服务端缓存）
                        </Checkbox>
                      </Space>
                    ),
                  },
                ]}
              />
            </Space>
          )}

          {logs.length > 0 && (
            <Collapse
              size="small"
              onChange={keys => {
                const pane = logPane.current;
                if (keys.includes('logs') && pane && followLog.current) pane.scrollTop = pane.scrollHeight;
              }}
              items={[
                {
                  key: 'logs',
                  label: `详细上传日志（${logs.length} 条）`,
                  children: (
                    <div
                      ref={logPane}
                      role="log"
                      aria-label="实时上传日志"
                      tabIndex={0}
                      onScroll={event => {
                        const pane = event.currentTarget;
                        followLog.current = pane.scrollHeight - pane.scrollTop - pane.clientHeight < 24;
                      }}
                      className="tabular-nums"
                      style={{
                        maxHeight: 'min(240px, 30vh)',
                        minHeight: 96,
                        overflowY: 'auto',
                        overflowWrap: 'anywhere',
                        padding: '10px 12px',
                        background: token.colorFillQuaternary,
                        border: `1px solid ${token.colorBorderSecondary}`,
                        borderRadius: token.borderRadius,
                        fontFamily: token.fontFamilyCode,
                        fontSize: token.fontSizeSM,
                        lineHeight: 1.7,
                      }}
                    >
                      {logs.map((line, index) => (
                        <div key={index}>
                          {new Date(line.timestamp).toLocaleTimeString('zh-CN', { hour12: false })} [{line.store}] {line.message}
                        </div>
                      ))}
                    </div>
                  ),
                },
              ]}
            />
          )}
        </Space>
      </Modal>
      {freightStore && <StoreFreightTemplateDialog store={freightStore} onClose={() => setFreightStore(undefined)} />}
    </>
  );
}
