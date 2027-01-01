import { useState } from 'react';
import { Alert, Button, Card, Collapse, Input, InputNumber, Popover, Segmented, Select, Space, Table, Tag, Typography, message } from 'antd';
import { PlusOutlined, DeleteOutlined } from '@ant-design/icons';
import ProductImageGallery, { ProductThumbnail } from './ProductImageGallery';
import { editableFields, parseEditableProduct, type EditableProduct } from '../../shared/editable-product';
import { compareTableNumber, compareTableText } from '../../shared/table-sort';

const jsonFields = [
  ['shop', '店铺名称'], ['seller', '卖家资料'], ['category', '货源类目'], ['params', '商品属性'],
  ['sku', 'SKU 规格、价格、库存和图片'], ['sales', '销量'], ['delivery', '配送信息'],
] as const;

const fieldNames: Record<string, string> = {
  name: '名称', shopName: '店铺名称', sellerId: '卖家 ID', shopId: '店铺 ID',
  id: '标识', rootId: '根类目 ID', path: '类目路径', source: '淘宝类目', value: '值',
  group: '分组', groups: '规格组', properties: '规格选项', matrix: 'SKU 明细',
  values: '选项值', specs: '规格组合', priceText: '价格文案', priceMoney: '价格（元）',
  stockText: '库存文案', quantity: '库存', imageUrl: '图片地址', logisticsTime: '发货时间',
  text: '文字', skuId: 'SKU ID', propPath: '规格路径', vid: '选项 ID', pid: '规格 ID',
};

type BulkPriceMode = 'multiplier' | 'offset' | 'fixed';

/** 结构化渲染原始采集嵌套字段，仅放在次级折叠面板内，消除原生 fieldset/details 调试器感。 */
function StructuredObjectFields({ label, value, onChange }: {
  label: string;
  value: unknown;
  onChange?: (value: unknown) => void;
}) {
  if (Array.isArray(value)) {
    return (
      <div style={{ display: 'grid', gap: 10 }}>
        {value.map((item, index) => (
          <div
            key={index}
            style={{
              padding: 12,
              border: '1px solid #E5E7EB',
              borderRadius: 8,
              background: '#FAFAFA',
              display: 'grid',
              gap: 10,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <Typography.Text strong style={{ fontSize: 12 }} className="tabular-nums">
                {label} #{index + 1}
              </Typography.Text>
              {onChange && (
                <Button
                  size="small"
                  type="text"
                  danger
                  icon={<DeleteOutlined />}
                  onClick={() => onChange(value.filter((_, i) => i !== index))}
                >
                  删除
                </Button>
              )}
            </div>
            <StructuredObjectFields
              label={`第 ${index + 1} 项`}
              value={item}
              onChange={onChange && (next => onChange(value.map((entry, i) => i === index ? next : entry)))}
            />
          </div>
        ))}
      </div>
    );
  }

  if (value && typeof value === 'object') {
    return (
      <div className="workspace-form-grid">
        {Object.entries(value).map(([key, child]) => (
          <StructuredObjectFields
            key={key}
            label={fieldNames[key] ?? key}
            value={child}
            onChange={onChange && (next => onChange({ ...value, [key]: next }))}
          />
        ))}
      </div>
    );
  }

  const isCurrency = label === '价格（元）';
  return (
    <label style={{ display: 'grid', gap: 4, fontSize: 12, color: 'var(--text-secondary)' }}>
      <span>{label}</span>
      {typeof value === 'number' ? (
        <InputNumber
          readOnly={!onChange}
          style={{ width: '100%' }}
          value={isCurrency ? value / 100 : value}
          onChange={next => onChange?.(next === null ? undefined : isCurrency ? Math.round(next * 100) : next)}
        />
      ) : (
        <Input
          readOnly={!onChange}
          value={typeof value === 'string' ? value : ''}
          onChange={event => onChange?.(event.target.value)}
        />
      )}
    </label>
  );
}

/**
 * 全页商品编辑器：把商家最高频的基础资料、主图/详情图与 SKU 批量调价放到首屏，
 * 原始货源类目/属性收进默认折叠的次级分区。
 */
export default function ProductEditor({ product, cloud, archivedImages, save, onDirty }: {
  product: EditableProduct & { updatedAt: number };
  save?: (value: EditableProduct, updatedAt: number) => Promise<number>;
  onDirty: (dirty: boolean) => void;
  cloud: boolean;
  archivedImages?: Record<string, string>;
}) {
  const [baseline, setBaseline] = useState(product.updatedAt);
  const [draft, setDraft] = useState(() => editableFields(product));
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [imageGroup, setImageGroup] = useState<'main' | 'detail'>('main');
  const [bulkPriceMode, setBulkPriceMode] = useState<BulkPriceMode>('multiplier');
  const [bulkPriceValue, setBulkPriceValue] = useState<number | null>(null);
  const [bulkStockValue, setBulkStockValue] = useState<number | null>(null);
  const editable = Boolean(save) && !pending;

  function change<K extends keyof EditableProduct>(key: K, value: EditableProduct[K]) {
    setDraft(current => ({ ...current, [key]: value }));
    onDirty(true);
  }

  async function submit() {
    if (!save || pending) return;
    setError('');
    setPending(true);
    try {
      const content = parseEditableProduct(draft);
      setBaseline(await save(content, baseline));
      setDraft(content);
      onDirty(false);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '保存商品失败');
    } finally {
      setPending(false);
    }
  }

  type Sku = EditableProduct['sku']['matrix'][number];
  const skuRows = draft.sku.matrix.map((sku, index) => ({ ...sku, index }));
  const skuLabel = (sku: Sku) => sku.specs.map(spec => `${spec.name}：${spec.value}`).join(' / ') || sku.id;

  function updateSku(index: number, patch: Partial<Sku>) {
    change('sku', {
      ...draft.sku,
      matrix: draft.sku.matrix.map((item, i) => (i === index ? { ...item, ...patch } : item)),
    });
  }

  /** 对全部 SKU 执行批量改价或改库存（在本地草稿内即时预览）。 */
  function applyBulkSkuChanges() {
    if (!editable || draft.sku.matrix.length === 0) return;
    if (bulkPriceValue === null && bulkStockValue === null) return;

    const nextMatrix = draft.sku.matrix.map(item => {
      let nextPriceMoney = item.priceMoney;
      if (bulkPriceValue !== null) {
        if (bulkPriceMode === 'fixed') {
          nextPriceMoney = Math.max(0, Math.round(bulkPriceValue * 100));
        } else if (typeof item.priceMoney === 'number') {
          nextPriceMoney = bulkPriceMode === 'multiplier'
            ? Math.max(0, Math.round(item.priceMoney * bulkPriceValue))
            : Math.max(0, item.priceMoney + Math.round(bulkPriceValue * 100));
        }
      }
      const nextQuantity = bulkStockValue !== null ? Math.max(0, Math.round(bulkStockValue)) : item.quantity;
      return {
        ...item,
        priceMoney: nextPriceMoney,
        quantity: nextQuantity,
      };
    });

    change('sku', { ...draft.sku, matrix: nextMatrix });
    message.success(`已更新全部 ${nextMatrix.length} 个 SKU，请点击右上角「保存修改」生效`);
  }

  return (
    <form id="product-edit-form" onSubmit={event => { event.preventDefault(); void submit(); }}>
      <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
        {error && <Alert showIcon type="error" title={error} />}

        {/* 1. 基础资料卡片：结构化表单网格，替代旧版无表头表格 */}
        <Card title="基础资料">
          <div style={{ display: 'grid', gap: 14 }}>
            <label style={{ display: 'grid', gap: 6 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <Typography.Text strong>商品标题</Typography.Text>
                <Typography.Text type="secondary" className="tabular-nums" style={{ fontSize: 12 }}>
                  {draft.title.length} 字
                </Typography.Text>
              </div>
              <Input
                aria-label="商品标题"
                readOnly={!editable}
                value={draft.title}
                onChange={event => change('title', event.target.value)}
                placeholder="请输入商品标题"
              />
            </label>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))', gap: '12px 16px' }}>
              <label style={{ display: 'grid', gap: 6 }}>
                <Typography.Text strong>展示价格区间</Typography.Text>
                <Input
                  aria-label="商品价格"
                  readOnly={!editable}
                  value={draft.price.rangeText}
                  onChange={event => change('price', { rangeText: event.target.value })}
                />
              </label>
              <label style={{ display: 'grid', gap: 6 }}>
                <Typography.Text strong>来源店铺</Typography.Text>
                <Input
                  aria-label="店铺名称"
                  readOnly={!editable}
                  value={draft.shop.name}
                  onChange={event => change('shop', { name: event.target.value })}
                />
              </label>
              <label style={{ display: 'grid', gap: 6 }}>
                <Typography.Text strong>销量文案</Typography.Text>
                <Input
                  aria-label="销量"
                  readOnly={!editable}
                  value={draft.sales.text}
                  onChange={event => change('sales', { text: event.target.value })}
                />
              </label>
              <label style={{ display: 'grid', gap: 6 }}>
                <Typography.Text strong>配送信息</Typography.Text>
                <Input
                  aria-label="配送信息"
                  readOnly={!editable}
                  value={draft.delivery.text}
                  onChange={event => change('delivery', { text: event.target.value })}
                />
              </label>
            </div>

            <label style={{ display: 'grid', gap: 6 }}>
              <Typography.Text strong>详情文字</Typography.Text>
              <Input.TextArea
                aria-label="详情文字"
                readOnly={!editable}
                placeholder="暂无详情文字（可选填）"
                autoSize={{ minRows: 2, maxRows: 8 }}
                value={draft.detail.text}
                onChange={event => change('detail', { ...draft.detail, text: event.target.value })}
              />
            </label>
          </div>
        </Card>

        {/* 2. 商品图片画廊：主图与详情图用 Segmented 切换 */}
        <Card
          title="商品图片"
          extra={(
            <Segmented<'main' | 'detail'>
              value={imageGroup}
              onChange={setImageGroup}
              options={[
                { value: 'main', label: `主图（${draft.images.main.length}）` },
                { value: 'detail', label: `详情图（${draft.images.detail.length}）` },
              ]}
            />
          )}
        >
          <ProductImageGallery
            urls={draft.images[imageGroup]}
            label={imageGroup === 'main' ? '主图' : '详情图'}
            cloud={cloud}
            archivedImages={archivedImages}
            onChange={editable ? urls => change('images', { ...draft.images, [imageGroup]: urls }) : undefined}
          />
        </Card>

        {/* 3. SKU 规格与批量改价/改库存 */}
        <Card
          title={(
            <Space size={8}>
              <span>SKU 规格与价格库存</span>
              <Tag className="tabular-nums">{skuRows.length} 项</Tag>
            </Space>
          )}
        >
          <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
            {editable && skuRows.length > 0 && (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  flexWrap: 'wrap',
                  gap: 10,
                  padding: '10px 12px',
                  background: '#F8FAFC',
                  border: '1px solid #E5E7EB',
                  borderRadius: 8,
                }}
              >
                <Space wrap size="small">
                  <Typography.Text strong style={{ fontSize: 12 }}>批量调价/库存：</Typography.Text>
                  <Select<BulkPriceMode>
                    aria-label="批量调价方式"
                    size="small"
                    value={bulkPriceMode}
                    onChange={setBulkPriceMode}
                    style={{ width: 128 }}
                    options={[
                      { value: 'multiplier', label: '价格乘以倍率' },
                      { value: 'offset', label: '价格统一加减(元)' },
                      { value: 'fixed', label: '价格统一设为(元)' },
                    ]}
                  />
                  <InputNumber
                    aria-label="批量调价数值"
                    size="small"
                    placeholder={bulkPriceMode === 'multiplier' ? '如 1.3' : '金额（元）'}
                    step={bulkPriceMode === 'multiplier' ? 0.1 : 1}
                    precision={2}
                    value={bulkPriceValue}
                    onChange={setBulkPriceValue}
                    style={{ width: 125 }}
                  />
                  <InputNumber
                    aria-label="统一库存数量"
                    size="small"
                    min={0}
                    precision={0}
                    placeholder="统一库存（可选）"
                    value={bulkStockValue}
                    onChange={setBulkStockValue}
                    style={{ width: 135 }}
                  />
                </Space>
                <Button
                  size="small"
                  type="primary"
                  ghost
                  disabled={bulkPriceValue === null && bulkStockValue === null}
                  onClick={applyBulkSkuChanges}
                >
                  应用到全部 SKU
                </Button>
              </div>
            )}

            <Table
              rowKey="index"
              size="small"
              dataSource={skuRows}
              pagination={{ pageSize: 12, hideOnSinglePage: true }}
              expandable={{
                expandedRowRender: ({ index }) => (
                  <StructuredObjectFields
                    label="SKU 原始字段"
                    value={draft.sku.matrix[index]}
                    onChange={editable ? next => updateSku(index, next as Sku) : undefined}
                  />
                ),
              }}
              columns={[
                {
                  title: '规格',
                  key: 'specs',
                  sorter: (a, b) => compareTableText(skuLabel(a), skuLabel(b)),
                  render: (_, sku) => <span style={{ fontWeight: 500 }}>{skuLabel(sku)}</span>,
                },
                {
                  title: '价格（元）',
                  key: 'price',
                  width: 136,
                  sorter: (a, b) => compareTableNumber(a.priceMoney, b.priceMoney),
                  render: (_, sku) => (
                    <InputNumber
                      aria-label="SKU 价格"
                      className="tabular-nums"
                      readOnly={!editable}
                      style={{ width: '100%' }}
                      value={sku.priceMoney === undefined ? null : sku.priceMoney / 100}
                      placeholder={sku.priceText}
                      onChange={value => updateSku(sku.index, { priceMoney: value === null ? undefined : Math.round(value * 100) })}
                    />
                  ),
                },
                {
                  title: '库存',
                  key: 'quantity',
                  width: 124,
                  sorter: (a, b) => compareTableNumber(a.quantity, b.quantity),
                  render: (_, sku) => (
                    <InputNumber
                      aria-label="SKU 库存"
                      className="tabular-nums"
                      readOnly={!editable}
                      style={{ width: '100%' }}
                      value={sku.quantity ?? null}
                      placeholder={sku.stockText}
                      onChange={quantity => updateSku(sku.index, { quantity: quantity ?? undefined })}
                    />
                  ),
                },
                {
                  title: 'SKU 图片',
                  width: 112,
                  render: (_, sku) => (
                    <Space size={6} align="center">
                      {sku.imageUrl ? (
                        <ProductThumbnail
                          key={sku.imageUrl}
                          url={sku.imageUrl}
                          cloud={cloud}
                          archivedImages={archivedImages}
                          label="SKU 图片"
                          width={36}
                        />
                      ) : (
                        <span
                          style={{
                            width: 36,
                            height: 36,
                            borderRadius: 6,
                            background: '#F3F4F6',
                            border: '1px dashed #D1D5DB',
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            fontSize: 11,
                            color: 'var(--text-muted)',
                          }}
                        >
                          无图
                        </span>
                      )}
                      {editable && (
                        <Popover
                          trigger="click"
                          title="编辑 SKU 图片地址"
                          content={(
                            <Input
                              aria-label="SKU 图片地址"
                              style={{ width: 320 }}
                              placeholder="粘贴图片 HTTP/HTTPS 地址…"
                              value={sku.imageUrl}
                              onChange={event => updateSku(sku.index, { imageUrl: event.target.value })}
                            />
                          )}
                        >
                          <Button size="small" type="link" style={{ paddingInline: 2 }}>改图</Button>
                        </Popover>
                      )}
                    </Space>
                  ),
                },
              ]}
            />
          </Space>
        </Card>

        {/* 4. 货源类目与扩展属性：次级结构默认折叠，减少首屏噪音 */}
        <Collapse
          items={[
            {
              key: 'advanced',
              label: `货源类目、卖家资料与原始属性（${draft.params.length} 项属性）`,
              children: (
                <Space orientation="vertical" size="large" style={{ width: '100%' }}>
                  <Card size="small" title="货源类目">
                    <StructuredObjectFields
                      label="货源类目"
                      value={!draft.category.source ? { source: { id: '', rootId: '', name: '' } } : draft.category}
                      onChange={editable ? next => change('category', next as EditableProduct['category']) : undefined}
                    />
                  </Card>
                  <Card size="small" title="卖家资料">
                    <StructuredObjectFields
                      label="卖家资料"
                      value={draft.seller}
                      onChange={editable ? next => change('seller', next as EditableProduct['seller']) : undefined}
                    />
                  </Card>
                  <Card
                    size="small"
                    title={`商品属性（${draft.params.length}）`}
                    extra={editable && (
                      <Button
                        size="small"
                        icon={<PlusOutlined />}
                        onClick={() => change('params', [...draft.params, { name: '', value: '', group: 'basic' }])}
                      >
                        添加属性
                      </Button>
                    )}
                  >
                    <StructuredObjectFields
                      label="属性"
                      value={draft.params}
                      onChange={editable ? next => change('params', next as EditableProduct['params']) : undefined}
                    />
                  </Card>
                  <Card size="small" title="规格组与选项定义">
                    <StructuredObjectFields
                      label="规格组和选项"
                      value={{ groups: draft.sku.groups, properties: draft.sku.properties }}
                      onChange={editable
                        ? next => change('sku', { ...draft.sku, ...next as Pick<EditableProduct['sku'], 'groups' | 'properties'> })
                        : undefined}
                    />
                  </Card>
                </Space>
              ),
            },
          ]}
        />
      </Space>
    </form>
  );
}

/** 按业务字段比较 A/B，排序对象键以忽略 JSONB 返回的属性顺序差异。 */
function comparable(value: unknown): string {
  return JSON.stringify(value, (_, item) => item && typeof item === 'object' && !Array.isArray(item)
    ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item);
}

export function ProductVersionDiff({ original, current }: { original: EditableProduct; current: EditableProduct }) {
  const before = editableFields(original);
  const after = editableFields(current);
  const fields = [
    ['title', '标题'], ['price', '价格'], ['images', '主图和详情图'], ['detail', '详情'], ...jsonFields,
  ] as const;

  const changes = fields.filter(([key]) => comparable(before[key]) !== comparable(after[key]));
  if (!changes.length) {
    return (
      <Card>
        <Typography.Text type="secondary">原稿和当前编辑版内容一致，暂无差异。</Typography.Text>
      </Card>
    );
  }

  return (
    <Collapse
      defaultActiveKey={changes.map(([key]) => key)}
      items={changes.map(([key, label]) => ({
        key,
        label,
        children: (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 16 }}>
            {([['采集原稿', before[key]], ['当前编辑版', after[key]]] as const).map(([name, value]) => (
              <section key={name}>
                <Typography.Text strong>{name}</Typography.Text>
                <pre
                  style={{
                    marginTop: 8,
                    padding: 12,
                    maxHeight: 320,
                    overflow: 'auto',
                    whiteSpace: 'pre-wrap',
                    overflowWrap: 'anywhere',
                    background: '#F8FAFC',
                    border: '1px solid #E5E7EB',
                    borderRadius: 8,
                    fontSize: 12,
                  }}
                >
                  {JSON.stringify(value, null, 2)}
                </pre>
              </section>
            ))}
          </div>
        ),
      }))}
    />
  );
}
