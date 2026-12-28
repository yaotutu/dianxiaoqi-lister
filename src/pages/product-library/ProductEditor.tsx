import { useState } from 'react';
import { Alert, Button, Input, InputNumber, Space, Table, Tabs, Typography } from 'antd';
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

/** 将结构化商品字段呈现为输入控件，保留采集字段的层级。 */
function ProductField({ label, value, onChange, currency = false }: { label: string; value: unknown; onChange?: (value: unknown) => void; currency?: boolean }) {
  if (Array.isArray(value)) return <details>
    <summary>{label}（{value.length}）</summary>
    <Space orientation="vertical" style={{ width: '100%', paddingInlineStart: 12 }}>
      {value.map((item, index) => <Space key={index} orientation="vertical" style={{ width: '100%' }}>
        <ProductField label={`第 ${index + 1} 项`} value={item}
          onChange={onChange && (next => onChange(value.map((entry, i) => i === index ? next : entry)))} />
        {onChange && <Button size="small" danger onClick={() => onChange(value.filter((_, i) => i !== index))}>删除此项</Button>}
      </Space>)}
    </Space>
  </details>;
  if (value && typeof value === 'object') return <fieldset style={{ border: '1px solid #eee', padding: 12, margin: 0 }}>
    <legend>{label}</legend>
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12 }}>
      {Object.entries(value).map(([key, child]) => <ProductField key={key} label={fieldNames[key] ?? key} value={child} currency={key === 'priceMoney'}
        onChange={onChange && (next => onChange({ ...value, [key]: next }))} />)}
    </div>
  </fieldset>;
  return <label style={{ display: 'grid', gap: 4 }}>{label}
    {typeof value === 'number'
      ? <InputNumber readOnly={!onChange} style={{ width: '100%' }} value={currency ? value / 100 : value} onChange={next => onChange?.(next === null ? undefined : currency ? Math.round(next * 100) : next)} />
      : <Input readOnly={!onChange} value={typeof value === 'string' ? value : ''} onChange={event => onChange?.(event.target.value)} />}
  </label>;
}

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

  const basic = [
    { label: '商品标题', value: draft.title, change: (value: string) => change('title', value) },
    { label: '商品价格', value: draft.price.rangeText, change: (rangeText: string) => change('price', { rangeText }) },
    { label: '店铺名称', value: draft.shop.name, change: (name: string) => change('shop', { name }) },
    { label: '销量', value: draft.sales.text, change: (text: string) => change('sales', { text }) },
    { label: '配送信息', value: draft.delivery.text, change: (text: string) => change('delivery', { text }) },
    { label: '详情文字', value: draft.detail.text, change: (text: string) => change('detail', { ...draft.detail, text }) },
  ];

  type Sku = EditableProduct['sku']['matrix'][number];
  const skuRows = draft.sku.matrix.map((sku, index) => ({ ...sku, index }));
  const skuLabel = (sku: Sku) => sku.specs.map(spec => `${spec.name}：${spec.value}`).join(' / ') || sku.id;
  function updateSku(index: number, patch: Partial<Sku>) {
    change('sku', { ...draft.sku, matrix: draft.sku.matrix.map((item, i) => i === index ? { ...item, ...patch } : item) });
  }

  return <form id="product-edit-form" onSubmit={event => { event.preventDefault(); void submit(); }}>
    {error && <Alert type="error" title={error} />}
    <Tabs items={[
      { key: 'basic', label: '基本资料', children: <Table size="small" rowKey="label" showHeader={false}
        dataSource={basic} pagination={false} columns={[
          { dataIndex: 'label', width: 140 },
          { render: (_, field) => field.label === '详情文字'
            ? <Input.TextArea aria-label={field.label} readOnly={!editable} autoSize={{ minRows: 3, maxRows: 10 }}
              value={field.value} onChange={event => field.change(event.target.value)} />
            : <Input aria-label={field.label} readOnly={!editable} value={field.value}
              onChange={event => field.change(event.target.value)} /> },
        ]} /> },
      ...(['main', 'detail'] as const).map(key => ({
        key, label: `${key === 'main' ? '主图' : '详情图'}（${draft.images[key].length}）`,
        children: <ProductImageGallery urls={draft.images[key]} label={key === 'main' ? '主图' : '详情图'}
          cloud={cloud} archivedImages={archivedImages}
          onChange={editable ? urls => change('images', { ...draft.images, [key]: urls }) : undefined} />,
      })),
      { key: 'sku', label: `SKU（${skuRows.length}）`, children: <Table rowKey="index" size="small"
        dataSource={skuRows} pagination={{ pageSize: 10 }}
        expandable={{ expandedRowRender: ({ index }) => <ProductField label="规格与原始字段" value={draft.sku.matrix[index]}
          onChange={editable ? next => updateSku(index, next as Sku) : undefined} /> }}
        columns={[
          { title: '规格', key: 'specs', sorter: (a, b) => compareTableText(skuLabel(a), skuLabel(b)), render: (_, sku) => skuLabel(sku) },
          { title: '价格（元）', key: 'price', width: 130, sorter: (a, b) => compareTableNumber(a.priceMoney, b.priceMoney),
            render: (_, sku) => <InputNumber aria-label="SKU 价格" readOnly={!editable}
            value={sku.priceMoney === undefined ? null : sku.priceMoney / 100} placeholder={sku.priceText}
            onChange={value => updateSku(sku.index, { priceMoney: value === null ? undefined : Math.round(value * 100) })} /> },
          { title: '库存', key: 'quantity', width: 125, sorter: (a, b) => compareTableNumber(a.quantity, b.quantity),
            render: (_, sku) => <InputNumber aria-label="SKU 库存" readOnly={!editable}
            value={sku.quantity ?? null} placeholder={sku.stockText}
            onChange={quantity => updateSku(sku.index, { quantity: quantity ?? undefined })} /> },
          { title: '图片', render: (_, sku) => <Space style={{ width: '100%' }}>
            {sku.imageUrl && <ProductThumbnail key={sku.imageUrl} url={sku.imageUrl} cloud={cloud}
              archivedImages={archivedImages} label="SKU 图片" width={38} />}
            <Input aria-label="SKU 图片地址" readOnly={!editable} value={sku.imageUrl}
              onChange={event => updateSku(sku.index, { imageUrl: event.target.value })} />
          </Space> },
        ]} /> },
      { key: 'advanced', label: '类目与属性', children: <Space orientation="vertical" style={{ width: '100%' }}>
        {(['seller', 'category', 'params'] as const).map(key => <ProductField key={key}
          label={jsonFields.find(([name]) => name === key)![1]}
          value={key === 'category' && !draft.category.source ? { source: { id: '', rootId: '', name: '' } } : draft[key]}
          onChange={editable ? next => change(key, next as never) : undefined} />)}
        <ProductField label="规格组和选项" value={{ groups: draft.sku.groups, properties: draft.sku.properties }}
          onChange={editable ? next => change('sku', { ...draft.sku, ...next as Pick<EditableProduct['sku'], 'groups'|'properties'> }) : undefined} />
        {editable && <Button onClick={() => change('params', [...draft.params, { name: '', value: '', group: 'basic' }])}>添加商品属性</Button>}
      </Space> },
    ]} />
  </form>;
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
  if (!changes.length) return <Typography.Text type="secondary">原稿和编辑版内容一致</Typography.Text>;
  return <Space orientation="vertical" style={{ width: '100%' }}>
    {changes.map(([key, label]) => <details key={key}>
      <summary>{label}</summary>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12 }}>
        {([['采集原稿', before[key]], ['最终编辑版', after[key]]] as const).map(([name, value]) => <section key={name}>
          <Typography.Text strong>{name}</Typography.Text>
          <pre style={{ maxHeight: 280, overflow: 'auto', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
            {JSON.stringify(value, null, 2)}
          </pre>
        </section>)}
      </div>
    </details>)}
  </Space>;
}
