import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Card, Descriptions, Form, Input, Space, Tag, Typography, message } from 'antd';
import { queryKeys } from '../../query/query-keys';
import { extensionApi } from '../../shared/extension-api';
import type { WishopServerConnectionTestResult } from '../../shared/settings';
import {
  getWishopServerOriginPattern,
  normalizeWishopServerBaseUrl,
  WISHOP_SERVER_ORIGIN,
} from '../../shared/wishop-server';

interface WishopServerFormValues {
  baseUrl: string;
  userId: string;
  token: string;
}

/**
 * 在用户点击手势内为自定义服务端域名申请 Chrome optional_host_permissions。
 * 默认服务端地址已声明在 host_permissions，无需弹窗授权。
 */
async function ensureHostPermission(baseUrl: string): Promise<string> {
  const normalizedUrl = normalizeWishopServerBaseUrl(baseUrl);
  const pattern = getWishopServerOriginPattern(normalizedUrl);
  const defaultPattern = getWishopServerOriginPattern(WISHOP_SERVER_ORIGIN);
  if (pattern === defaultPattern || !chrome?.permissions?.request) {
    return normalizedUrl;
  }
  const granted = await chrome.permissions.request({ origins: [pattern] });
  if (!granted) {
    throw new Error(`未获得访问 ${pattern} 的浏览器权限，无法连接该服务端`);
  }
  return normalizedUrl;
}

/** 团队自建店小七服务端配置卡片：支持设置服务地址、访问 Token 与在线连通性测试。 */
export default function WishopServerSettingsCard() {
  const [form] = Form.useForm<WishopServerFormValues>();
  const queryClient = useQueryClient();
  const [testResult, setTestResult] = useState<WishopServerConnectionTestResult | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const settingsQuery = useQuery({
    queryKey: queryKeys.appSettings.item,
    queryFn: () => extensionApi.settings.get(),
  });

  const savedServer = settingsQuery.data?.wishopServer;
  const savedBaseUrl = savedServer?.baseUrl || WISHOP_SERVER_ORIGIN;
  const hasAccount = Boolean(savedServer?.userId && savedServer.token);
  const profileQuery = useQuery({
    queryKey: queryKeys.wishopServer.profile(savedBaseUrl, savedServer?.userId ?? ''),
    queryFn: extensionApi.settings.getWishopProfile,
    enabled: hasAccount,
    gcTime: 0,
    retry: false,
  });
  const profile = profileQuery.isSuccess ? profileQuery.data : undefined;

  useEffect(() => {
    if (!savedServer) return;
    form.setFieldsValue({
      baseUrl: savedBaseUrl,
      userId: savedServer.userId,
      token: '',
    });
  }, [savedServer, savedBaseUrl, form]);

  const saveMutation = useMutation({
    mutationFn: async (values: WishopServerFormValues) => {
      setFormError(null);
      const baseUrl = await ensureHostPermission(values.baseUrl);
      return extensionApi.settings.update({
        wishopServer: { baseUrl, userId: values.userId.trim(), token: values.token.trim() },
      });
    },
    onSuccess: updated => {
      queryClient.setQueryData(queryKeys.appSettings.item, updated);
      void queryClient.invalidateQueries({ queryKey: ['wishopServer'] });
      void queryClient.invalidateQueries({ queryKey: ['productCatalog'] });
      form.setFieldsValue({
        baseUrl: updated.wishopServer.baseUrl,
        userId: updated.wishopServer.userId,
        token: '',
      });
      setTestResult(null);
      message.success('店小七服务端配置已保存');
    },
    onError: error => {
      const text = error instanceof Error ? error.message : '保存店小七服务端配置失败';
      setFormError(text);
    },
  });

  const testMutation = useMutation({
    mutationFn: async () => {
      setFormError(null);
      setTestResult(null);
      const values = await form.validateFields();
      const baseUrl = await ensureHostPermission(values.baseUrl);
      return extensionApi.settings.testWishopServer({
        baseUrl,
        userId: values.userId.trim(),
        token: values.token.trim(),
      });
    },
    onSuccess: result => {
      setTestResult(result);
    },
    onError: error => {
      if (error && typeof error === 'object' && 'errorFields' in error) return;
      const text = error instanceof Error ? error.message : '店小七服务端连接测试失败';
      setFormError(text);
    },
  });

  const clearCredentialsMutation = useMutation({
    mutationFn: () => extensionApi.settings.update({
      wishopServer: { baseUrl: savedBaseUrl, userId: '', token: '' },
    }),
    onSuccess: updated => {
      queryClient.setQueryData(queryKeys.appSettings.item, updated);
      void queryClient.invalidateQueries({ queryKey: ['wishopServer'] });
      void queryClient.invalidateQueries({ queryKey: ['productCatalog'] });
      form.setFieldsValue({ userId: '', token: '' });
      setTestResult(null);
      message.success('已清空服务端凭据');
    },
  });

  return (
    <Card
      title="店小七服务端"
      extra={hasAccount ? <Tag color="green">已配置账号</Tag> : <Tag>未配置账号</Tag>}
    >
      <Space orientation="vertical" style={{ width: '100%' }}>
        <Typography.Text type="secondary">
          用于集中处理微信类目匹配、商品必填属性补齐等服务端能力。默认连接公网店小七服务端（{WISHOP_SERVER_ORIGIN}）；如需切换其他环境（如本机开发服务 http://127.0.0.1:3430），请填写对应的用户 ID 和访问令牌。
        </Typography.Text>

        {hasAccount && profileQuery.isPending && <Typography.Text type="secondary">正在读取账号资料</Typography.Text>}
        {hasAccount && profileQuery.error && <Alert type="warning" title={profileQuery.error.message}
          action={<Button size="small" onClick={() => void profileQuery.refetch()}>重新读取</Button>} />}
        {hasAccount && profile && (
          <Descriptions bordered size="small" column={{ xs: 1, sm: 2 }} title="当前账号" items={[
            { key: 'name', label: '账号名称', children: profile.user.name },
            { key: 'id', label: '用户 ID', children: <Typography.Text copyable>{profile.user.id}</Typography.Text> },
            { key: 'tier', label: '用户档位', children: profile.access.tier === 'paid' ? '付费用户' : '普通用户' },
            { key: 'enabled', label: '上货插件', children: profile.access.enabled ? '已开通' : '未开通' },
            { key: 'model', label: '今日大模型调用', children: profile.model.limit === null
              ? `已用 ${profile.model.used} 次 · 无限次`
              : `已用 ${profile.model.used} / ${profile.model.limit} 次 · 剩余 ${profile.model.remaining} 次` },
            { key: 'catalogRead', label: '云端商品读取', children: profile.access.enabled && profile.access.catalogRead ? '已开通' : '未开通' },
            { key: 'createdAt', label: '账号创建时间', children: new Date(profile.user.createdAt).toLocaleString('zh-CN') },
            { key: 'tokenUpdatedAt', label: '令牌签发时间', children: new Date(profile.user.tokenUpdatedAt).toLocaleString('zh-CN') },
          ]} />
        )}

        {settingsQuery.error && <Alert type="error" title={settingsQuery.error.message} />}
        {formError && <Alert type="error" title={formError} />}
        {testResult && (
          <Alert
            type={testResult.ready.db && testResult.ready.catalog && testResult.ready.llm ? 'success' : 'warning'}
            title={`连接成功（用户：${testResult.user.name}，ID：${testResult.user.id}）`}
            description={`数据库：${testResult.ready.db ? '正常' : '异常'} ｜ 类目表：${testResult.ready.catalog ? '已加载' : '未加载'} ｜ 模型配置：${testResult.ready.llm ? '已就绪' : '未配置（服务端缺少模型密钥）'}`}
          />
        )}

        <Form<WishopServerFormValues>
          form={form}
          layout="vertical"
          initialValues={{ baseUrl: WISHOP_SERVER_ORIGIN, userId: '', token: '' }}
          onValuesChange={() => { setTestResult(null); setFormError(null); }}
          onFinish={values => saveMutation.mutate(values)}
          style={{ maxWidth: 480 }}
        >
          <Form.Item
            name="baseUrl"
            label="服务端地址"
            rules={[
              { required: true, whitespace: true, message: '请输入店小七服务端地址' },
              {
                validator: async (_, value: string) => {
                  if (!value?.trim()) return;
                  normalizeWishopServerBaseUrl(value);
                },
              },
            ]}
          >
            <Input placeholder={`例如：${WISHOP_SERVER_ORIGIN} 或 http://127.0.0.1:3430`} />
          </Form.Item>

          <Form.Item name="userId" label="用户 ID"
            rules={[{ required: true, whitespace: true, message: '请输入管理员提供的用户 ID' }]}>
            <Input autoComplete="off" placeholder="输入用户 ID" />
          </Form.Item>

          <Form.Item name="token" label="访问令牌（Bearer Token）"
            rules={[{ required: true, whitespace: true, message: '请输入管理员签发的访问令牌' }]}>
            <Input.Password autoComplete="off" placeholder="输入访问令牌以验证并保存" />
          </Form.Item>

          <Space wrap>
            <Button
              type="primary"
              htmlType="submit"
              loading={saveMutation.isPending}
              disabled={testMutation.isPending || clearCredentialsMutation.isPending}
            >
              保存服务端配置
            </Button>
            <Button
              loading={testMutation.isPending}
              disabled={saveMutation.isPending || clearCredentialsMutation.isPending}
              onClick={() => testMutation.mutate()}
            >
              测试连接
            </Button>
            {hasAccount && (
              <Button
                danger
                loading={clearCredentialsMutation.isPending}
                disabled={saveMutation.isPending || testMutation.isPending}
                onClick={() => clearCredentialsMutation.mutate()}
              >
                清空凭据
              </Button>
            )}
          </Space>
        </Form>
      </Space>
    </Card>
  );
}
