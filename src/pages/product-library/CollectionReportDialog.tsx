import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Alert, Form, Input, Modal, Select } from 'antd';
import { extensionApi } from '../../shared/extension-api';
import type { CollectionIssue } from '../../shared/collection-report';

export default function CollectionReportDialog({ product, close }: {
  product: { id: string; title: string; collectedAt: number }; close: () => void;
}) {
  const [id] = useState(() => crypto.randomUUID());
  const [pending, setPending] = useState(false);
  const [receipt, setReceipt] = useState('');
  const [error, setError] = useState('');
  const [form] = Form.useForm<{ category: CollectionIssue; description: string }>();
  const availability = useQuery({
    queryKey: ['collectionReport', product.id, product.collectedAt],
    queryFn: () => extensionApi.productLibrary.reportAvailability(product.id, product.collectedAt),
    retry: false, gcTime: 0,
  });
  const pageBytes = availability.data?.pageBytes ?? 0;

  return <Modal open title="报告采集问题" width={680}
    onCancel={pending ? undefined : close} closable={!pending} keyboard={!pending}
    mask={{ closable: false }} confirmLoading={pending} okButtonProps={{ disabled: pageBytes === 0 }} cancelButtonProps={{ disabled: pending }}
    okText="提交报错" onOk={() => form.submit()} footer={receipt ? null : undefined}>
    {receipt ? <Alert type="success" showIcon title="报错已提交" description={`报错编号 ${receipt}`} /> : <>
      <p>{product.title} · {product.id}</p>
      <Form form={form} layout="vertical" onFinish={async ({ category, description }) => {
        setPending(true);
        setError('');
        try {
          setReceipt(await extensionApi.productLibrary.submitReport({
            id, productId: product.id, collectedAt: product.collectedAt, category, description: description.trim(),
          }));
        } catch (failure) {
          setError(failure instanceof Error ? failure.message : '提交失败，请重试');
        } finally {
          setPending(false);
        }
      }}>
        <Form.Item name="category" label="问题类型" rules={[{ required: true, message: '请选择问题类型' }]}>
          <Select options={[
            { value: 'images', label: '图片混入、缺失或顺序错误' },
            { value: 'sku', label: '价格、库存或规格错误' },
            { value: 'description', label: '标题、属性或详情错误' },
            { value: 'other', label: '其他采集问题' },
          ]} />
        </Form.Item>
        <Form.Item name="description" label="问题说明" rules={[{
          validator: async (_, value: unknown) => {
            if (typeof value !== 'string' || value.trim().length < 5) throw new Error('请说明哪里有问题、预期是什么');
          },
        }]}>
          <Input.TextArea rows={4} maxLength={2000} showCount
            placeholder="例如：第 16 张详情图是另一个商品，预期只保留当前商品的图片。" />
        </Form.Item>
        {availability.isPending ? <Alert type="info" title="正在检查本机采集现场" /> : pageBytes > 0
          ? <Alert type="info" title={`将附上采集时的页面（${(pageBytes / 1024 / 1024).toFixed(2)} MiB），可能包含登录后可见信息`} />
          : <Alert type="warning" title="页面快照不可用，请重新采集后提交"
              description={availability.data?.pageStatus} />}
        {error && <Alert style={{ marginTop: 12 }} type="error" showIcon title={error} />}
      </Form>
    </>}
  </Modal>;
}
