import { useState, type CSSProperties } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Card, Checkbox, Form, Input, InputNumber, Modal, Popconfirm, Select, Space, Table, Tabs, Tag, Typography, message } from 'antd';
import { queryKeys } from '../../query/query-keys';
import { extensionApi } from '../../shared/extension-api';
import { DEFAULT_PRODUCT_COPY_PRICE_MULTIPLIER } from '../../shared/product-copy-pricing';
import { DEFAULT_CATEGORY_DEPOSIT_LIMIT_FEN, WX_SHOP_IMAGE_LIMITS, type PublishingTemplateItem } from '../../shared/settings';
import { compareTableNumber, compareTableText } from '../../shared/table-sort';

interface TemplateFormValues {
  name: string;
  platform: 'wxshop';
  mainImageLimit?: number | null;
  detailImageLimit?: number | null;
  priceMultiplier: number;
  minSkuPriceYuan: number;
  autoApplyCategory: boolean;
  maxCategoryDepositYuan: number;
  isDefault: boolean;
}

const fieldGrid: CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 240px), 1fr))',
  columnGap: 20,
};

/** 根据编辑/新建意图更新模板列表并确保有且仅有一个默认模板。 */
function applyTemplateListChange(
  current: PublishingTemplateItem[],
  nextItem: PublishingTemplateItem,
): PublishingTemplateItem[] {
  const exists = current.some(item => item.id === nextItem.id);
  const replaced = exists
    ? current.map(item => (item.id === nextItem.id ? nextItem : item))
    : [...current, nextItem];

  if (!nextItem.isDefault) {
    return replaced;
  }
  return replaced.map(item => ({
    ...item,
    isDefault: item.id === nextItem.id,
  }));
}

/** 全局上架模板管理卡片：所有微信小店共用这套模板，支持新建、编辑、复制、设默认与删除。 */
export default function PublishingTemplatesCard() {
  const queryClient = useQueryClient();
  const [form] = Form.useForm<TemplateFormValues>();
  const [editing, setEditing] = useState<PublishingTemplateItem | null>(null);
  const [activeTab, setActiveTab] = useState('basic');
  const [modalOpen, setModalOpen] = useState(false);

  const settingsQuery = useQuery({
    queryKey: queryKeys.appSettings.item,
    queryFn: () => extensionApi.settings.get(),
  });

  const templates = settingsQuery.data?.publishingTemplates ?? [];

  const saveTemplatesMutation = useMutation({
    mutationFn: (nextTemplates: PublishingTemplateItem[]) =>
      extensionApi.settings.update({ publishingTemplates: nextTemplates }),
    onSuccess: updated => {
      queryClient.setQueryData(queryKeys.appSettings.item, updated);
    },
    onError: error => {
      message.error(error instanceof Error ? error.message : '保存上架模板失败');
    },
  });

  function openCreate() {
    setEditing(null);
    form.setFieldsValue({
      name: '',
      platform: 'wxshop',
      mainImageLimit: null,
      detailImageLimit: null,
      priceMultiplier: DEFAULT_PRODUCT_COPY_PRICE_MULTIPLIER,
      minSkuPriceYuan: 0,
      autoApplyCategory: true,
      maxCategoryDepositYuan: DEFAULT_CATEGORY_DEPOSIT_LIMIT_FEN / 100,
      isDefault: templates.length === 0,
    });
    setActiveTab('basic');
    setModalOpen(true);
  }

  function openEdit(item: PublishingTemplateItem) {
    setEditing(item);
    form.setFieldsValue({
      name: item.name,
      platform: item.platform ?? 'wxshop',
      mainImageLimit: item.imageLimits?.main ?? null,
      detailImageLimit: item.imageLimits?.detail ?? null,
      priceMultiplier: item.priceMultiplier,
      minSkuPriceYuan: (item.minSkuPriceFen ?? 0) / 100,
      autoApplyCategory: item.autoApplyCategory !== false,
      maxCategoryDepositYuan: (item.maxCategoryDepositFen ?? DEFAULT_CATEGORY_DEPOSIT_LIMIT_FEN) / 100,
      isDefault: item.isDefault,
    });
    setActiveTab('basic');
    setModalOpen(true);
  }

  async function duplicateTemplate(item: PublishingTemplateItem) {
    const copy: PublishingTemplateItem = {
      id: crypto.randomUUID(),
      name: `${item.name} 副本`.slice(0, 40),
      platform: item.platform,
      imageLimits: item.imageLimits,
      priceMultiplier: item.priceMultiplier,
      minSkuPriceFen: item.minSkuPriceFen,
      autoApplyCategory: item.autoApplyCategory,
      maxCategoryDepositFen: item.maxCategoryDepositFen,
      isDefault: false,
      updatedAt: Date.now(),
    };
    await saveTemplatesMutation.mutateAsync([...templates, copy]);
    message.success('已复制模板');
  }

  async function setDefaultTemplate(targetId: string) {
    const next = templates.map(item => ({
      ...item,
      isDefault: item.id === targetId,
      updatedAt: item.id === targetId ? Date.now() : item.updatedAt,
    }));
    await saveTemplatesMutation.mutateAsync(next);
    message.success('已设为默认模板');
  }

  async function deleteTemplate(targetId: string) {
    if (templates.length <= 1) return;
    const remaining = templates.filter(item => item.id !== targetId);
    const next = remaining.some(item => item.isDefault)
      ? remaining
      : remaining.map((item, index) => ({ ...item, isDefault: index === 0 }));
    await saveTemplatesMutation.mutateAsync(next);
    message.success('模板已删除');
  }

  async function handleModalSubmit(values: TemplateFormValues) {
    const trimmedName = values.name.trim();
    const isOnlyOneDefaultEditing = Boolean(editing?.isDefault && !values.isDefault && templates.every(t => t.id === editing.id || !t.isDefault));
    const nextItem: PublishingTemplateItem = {
      id: editing?.id ?? crypto.randomUUID(),
      name: trimmedName,
      platform: values.platform,
      imageLimits: { main: values.mainImageLimit ?? undefined, detail: values.detailImageLimit ?? undefined },
      priceMultiplier: values.priceMultiplier,
      minSkuPriceFen: values.minSkuPriceYuan ? Math.round(values.minSkuPriceYuan * 100) : undefined,
      autoApplyCategory: values.autoApplyCategory,
      maxCategoryDepositFen: Math.round(values.maxCategoryDepositYuan * 100),
      isDefault: isOnlyOneDefaultEditing ? true : Boolean(values.isDefault),
      updatedAt: Date.now(),
    };

    await saveTemplatesMutation.mutateAsync(applyTemplateListChange(templates, nextItem));
    setModalOpen(false);
    form.resetFields();
    message.success(editing ? '上架模板已更新' : '上架模板已新建');
  }

  return (
    <Card
      title="上架模板"
      extra={(
        <Button type="primary" size="small" onClick={openCreate}>
          新建模板
        </Button>
      )}
    >
      <Space orientation="vertical" style={{ width: '100%' }}>
        {settingsQuery.error && <Alert type="error" title={settingsQuery.error.message} />}
        {saveTemplatesMutation.error && <Alert type="error" title={saveTemplatesMutation.error.message} />}

        <Table<PublishingTemplateItem>
          rowKey="id"
          size="small"
          pagination={false}
          scroll={{ x: 650 }}
          loading={settingsQuery.isPending}
          dataSource={templates}
          columns={[
            {
              title: '模板名称',
              dataIndex: 'name',
              sorter: (a, b) => compareTableText(a.name, b.name),
              render: (name: string, item) => (
                <Space size="small">
                  <span>{name}</span>
                  {item.isDefault && <Tag color="blue">默认</Tag>}
                </Space>
              ),
            },
            {
              title: '价格系数',
              dataIndex: 'priceMultiplier',
              sorter: (a, b) => a.priceMultiplier - b.priceMultiplier,
              width: 120,
              render: (value: number) => <span className="tabular-nums">× {value}</span>,
            },
            {
              title: 'SKU 价格门槛',
              key: 'minSkuPriceFen',
              width: 135,
              sorter: (a, b) => compareTableNumber(a.minSkuPriceFen || undefined, b.minSkuPriceFen || undefined),
              render: (_, item) => <span className="tabular-nums">{item.minSkuPriceFen ? `¥${(item.minSkuPriceFen / 100).toFixed(2)}` : '未设置'}</span>,
            },
            {
              title: '操作',
              width: 240,
              render: (_, item) => (
                <Space size="small">
                  <Button size="small" type="link" onClick={() => openEdit(item)}>
                    编辑
                  </Button>
                  <Button size="small" type="link" disabled={saveTemplatesMutation.isPending} onClick={() => void duplicateTemplate(item)}>
                    复制
                  </Button>
                  {!item.isDefault && (
                    <Button size="small" type="link" disabled={saveTemplatesMutation.isPending} onClick={() => void setDefaultTemplate(item.id)}>
                      设为默认
                    </Button>
                  )}
                  <Popconfirm
                    title="确认删除该上架模板？"
                    okText="删除"
                    cancelText="取消"
                    disabled={templates.length <= 1}
                    onConfirm={() => void deleteTemplate(item.id)}
                  >
                    <Button size="small" type="link" danger disabled={templates.length <= 1 || saveTemplatesMutation.isPending}>
                      删除
                    </Button>
                  </Popconfirm>
                </Space>
              ),
            },
          ]}
        />
      </Space>

      <Modal
        title={editing ? '编辑上架模板' : '新建上架模板'}
        open={modalOpen}
        width={720}
        forceRender
        style={{ top: 16, paddingBottom: 16 }}
        styles={{
          // 小屏时滚动表单，标题和保存按钮始终留在弹窗内。
          container: { display: 'flex', flexDirection: 'column', maxHeight: 'calc(100dvh - 32px)' },
          header: { flexShrink: 0 },
          body: { minHeight: 0, overflowY: 'auto', overscrollBehaviorY: 'contain' },
          footer: { flexShrink: 0 },
        }}
        okText="保存"
        cancelText="取消"
        confirmLoading={saveTemplatesMutation.isPending}
        onOk={() => form.submit()}
        onCancel={() => {
          if (!saveTemplatesMutation.isPending) {
            form.resetFields();
            setModalOpen(false);
          }
        }}
      >
        <Form<TemplateFormValues>
          form={form}
          layout="vertical"
          onFinish={values => void handleModalSubmit(values)}
          onFinishFailed={({ errorFields }) => {
            const field = errorFields[0]?.name[0];
            // 自动切换到首个校验失败的字段所在标签页。
            setActiveTab(field === 'mainImageLimit' || field === 'detailImageLimit' || field === 'maxCategoryDepositYuan'
              ? 'advanced' : 'basic');
          }}
        >
          <Tabs
            activeKey={activeTab}
            onChange={setActiveTab}
            size="small"
            items={[
              {
                key: 'basic',
                label: '基础设置',
                forceRender: true,
                children: (
                  <>
                    <div style={fieldGrid}>
                      <Form.Item
                        name="name"
                        label="模板名称"
                        rules={[
                          { required: true, whitespace: true, message: '请输入模板名称' },
                          { max: 40, message: '模板名称不超过 40 个字符' },
                        ]}
                      >
                        <Input placeholder="例如：高利润模板 / 常规引流模板" />
                      </Form.Item>
                      <Form.Item name="platform" label="适用平台" rules={[{ required: true }]}>
                        <Select options={[{ value: 'wxshop', label: '微信小店' }]} />
                      </Form.Item>
                      <Form.Item
                        name="priceMultiplier"
                        label="价格系数"
                        rules={[{ required: true, type: 'number', min: 0.01, message: '请输入大于 0 的价格系数' }]}
                      >
                        <InputNumber min={0.01} step={0.1} style={{ width: '100%' }} />
                      </Form.Item>
                      <Form.Item
                        name="minSkuPriceYuan"
                        label="跳过低于此价格的 SKU（元）"
                        extra="按加价前的货源价筛选。零价、负价和缺价始终跳过。"
                        rules={[{ required: true, type: 'number', min: 0, max: Number.MAX_SAFE_INTEGER / 100, message: '请输入有效的价格门槛' }]}
                      >
                        <InputNumber min={0} max={Number.MAX_SAFE_INTEGER / 100} precision={2} style={{ width: '100%' }} />
                      </Form.Item>
                    </div>
                    <Form.Item name="isDefault" valuePropName="checked">
                      <Checkbox disabled={Boolean(editing?.isDefault)}>
                        设为默认模板（上架时自动优先选中）
                      </Checkbox>
                    </Form.Item>
                  </>
                ),
              },
              {
                key: 'advanced',
                label: '高级设置',
                // 两个面板始终注册字段，用户在任一标签页保存都能校验完整模板。
                forceRender: true,
                children: (
                  <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
                    <Alert type="info" title="建议保留平台默认值。平台规则变更时可手动调整，实际能否上架以平台校验为准。" />
                    <div style={fieldGrid}>
                      {([
                        { field: 'mainImageLimit', label: '主图上限', recommended: WX_SHOP_IMAGE_LIMITS.main, min: 3 },
                        { field: 'detailImageLimit', label: '详情图上限', recommended: WX_SHOP_IMAGE_LIMITS.detail, min: 1 },
                      ] as const).map(({ field, label, recommended, min }) => (
                        <Form.Item key={field} label={label} extra={`微信小店预设 ${recommended} 张，留空时跟随预设。`}>
                          <Space.Compact style={{ width: '100%' }}>
                            <Form.Item name={field} noStyle rules={[{ type: 'integer', min, message: `请输入不小于 ${min} 的整数` }]}>
                              <InputNumber min={min} precision={0} placeholder={String(recommended)} style={{ flex: 1, minWidth: 0 }} />
                            </Form.Item>
                            <Button onClick={() => form.setFieldValue(field, null)}>恢复默认</Button>
                          </Space.Compact>
                        </Form.Item>
                      ))}
                      <Form.Item name="maxCategoryDepositYuan" label="类目保证金上限（元）"
                        extra="超过上限的商品会跳过，插件不会缴纳保证金。"
                        rules={[{ required: true, type: 'number', min: 0, max: Number.MAX_SAFE_INTEGER / 100, message: '请输入有效的保证金上限' }]}>
                        <InputNumber min={0} max={Number.MAX_SAFE_INTEGER / 100} precision={2} style={{ width: '100%' }} />
                      </Form.Item>
                      <Form.Item name="autoApplyCategory" valuePropName="checked">
                        <Checkbox>自动申请类目</Checkbox>
                      </Form.Item>
                    </div>
                  </Space>
                ),
              },
            ]}
          />
        </Form>
      </Modal>
    </Card>
  );
}
