import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Card, Form, Input, Popconfirm, Space } from 'antd';
import { queryKeys } from '../../query/query-keys';
import { extensionApi } from '../../shared/extension-api';
import type { UserModelInput } from '../../shared/user-model';

/** 按当前服务端和用户限定表单与查询，切换账号时清空尚未保存的密钥。 */
export default function UserModelSettingsCard() {
  const settings = useQuery({ queryKey: queryKeys.appSettings.item, queryFn: extensionApi.settings.get });
  const account = settings.data?.wishopServer;
  return <Card title="大模型">
    {account?.userId && account.token
      ? <UserModelForm key={JSON.stringify([account.baseUrl, account.userId])}
        scope={[account.baseUrl, account.userId]} />
      : <Alert type="info" title="绑定店小七账号后可配置自有模型" />}
  </Card>;
}

function UserModelForm({ scope }: { scope: [string, string] }) {
  const client = useQueryClient();
  const [form] = Form.useForm<UserModelInput>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const queryKey = ['wishopServer', 'userModel', ...scope];
  const query = useQuery({ queryKey, queryFn: extensionApi.settings.getUserModel, retry: false });

  useEffect(() => {
    form.setFieldsValue({ baseURL: query.data?.baseURL ?? '', model: query.data?.model ?? '', apiKey: '' });
  }, [form, query.data]);

  async function save(values?: UserModelInput) {
    setPending(true);
    setError(undefined);
    try {
      const configuration = values
        ? await extensionApi.settings.saveUserModel(values)
        : await extensionApi.settings.removeUserModel();
      form.setFieldValue('apiKey', '');
      client.setQueryData(queryKey, configuration);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '模型配置保存失败');
    } finally {
      setPending(false);
    }
  }

  return <Form form={form} layout="vertical" onFinish={values => void save(values)} style={{ maxWidth: 760 }}>
    <Space orientation="vertical" style={{ width: '100%', marginBottom: 16 }}>
      <Alert type="info" title={query.isPending ? '正在读取模型配置' : query.data
        ? `正在使用自有模型 ${query.data.model}，不消耗平台调用次数`
        : '当前使用店小七默认模型'} />
      {(error || query.error) && <Alert type="error" title={error || query.error?.message} />}
    </Space>
    <div style={{ display: 'grid', gridTemplateColumns: '3fr 2fr', gap: 16 }}>
      <Form.Item name="baseURL" label="模型接口地址" rules={[{ required: true }]}>
        <Input placeholder="https://api.example.com/v1" />
      </Form.Item>
      <Form.Item name="model" label="模型名称" rules={[{ required: true }]}>
        <Input placeholder="模型服务提供的名称" />
      </Form.Item>
    </div>
    <Form.Item name="apiKey" label="API 密钥" rules={[{ required: true }]}>
      <Input.Password autoComplete="new-password" placeholder={query.data ? '已保存。更新配置时请重新填写' : '输入模型 API 密钥'} />
    </Form.Item>
    <Space>
      <Button htmlType="submit" type="primary" loading={pending} disabled={query.isPending}>保存自有模型</Button>
      {query.data && <Popconfirm title="确定移除自有模型并切回平台模型？" onConfirm={() => save()}>
        <Button disabled={pending}>切回平台模型</Button>
      </Popconfirm>}
    </Space>
  </Form>;
}
