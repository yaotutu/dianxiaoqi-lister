import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Card, Form, Input, Space, Tag, Typography, message } from 'antd';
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

/** 团队自建 Wishop 服务端配置卡片：支持设置服务地址、访问 Token 与在线连通性测试。 */
export default function WishopServerSettingsCard() {
  const [form] = Form.useForm<WishopServerFormValues>();
  const queryClient = useQueryClient();
  const [testResult, setTestResult] = useState<WishopServerConnectionTestResult | null>(null);
  const [permissionError, setPermissionError] = useState<string | null>(null);

  const settingsQuery = useQuery({
    queryKey: queryKeys.appSettings.item,
    queryFn: () => extensionApi.settings.get(),
  });

  const savedServer = settingsQuery.data?.wishopServer;
  const savedBaseUrl = savedServer?.baseUrl || WISHOP_SERVER_ORIGIN;
  const hasSavedToken = Boolean(savedServer?.token);
  const watchedBaseUrl = Form.useWatch('baseUrl', form);
  const normalizedWatchedUrl = (() => {
    try {
      return normalizeWishopServerBaseUrl(watchedBaseUrl);
    } catch {
      return watchedBaseUrl?.trim() ?? '';
    }
  })();
  const isSameAsSavedUrl = normalizedWatchedUrl === savedBaseUrl;
  const canReuseToken = hasSavedToken && isSameAsSavedUrl;

  useEffect(() => {
    if (!savedServer) return;
    form.setFieldsValue({
      baseUrl: savedServer.baseUrl || WISHOP_SERVER_ORIGIN,
      token: '',
    });
  }, [savedServer, form]);

  const saveMutation = useMutation({
    mutationFn: async (values: WishopServerFormValues) => {
      setPermissionError(null);
      const baseUrl = await ensureHostPermission(values.baseUrl);
      const inputToken = values.token?.trim() ?? '';
      // 地址未变且未填新 Token 时保留原 Token；更换地址且未填新 Token 时清空，避免把旧服务令牌发给新地址。
      const nextToken = inputToken || (baseUrl === savedBaseUrl ? savedServer?.token ?? '' : '');
      return extensionApi.settings.update({
        wishopServer: { baseUrl, token: nextToken },
      });
    },
    onSuccess: updated => {
      queryClient.setQueryData(queryKeys.appSettings.item, updated);
      void queryClient.invalidateQueries({ queryKey: ['wishopServer', 'ping'] });
      form.setFieldsValue({
        baseUrl: updated.wishopServer.baseUrl,
        token: '',
      });
      setTestResult(null);
      message.success('Wishop 服务端配置已保存');
    },
    onError: error => {
      const text = error instanceof Error ? error.message : '保存 Wishop 服务端配置失败';
      setPermissionError(text);
    },
  });

  const testMutation = useMutation({
    mutationFn: async () => {
      setPermissionError(null);
      setTestResult(null);
      const values = await form.validateFields();
      const baseUrl = await ensureHostPermission(values.baseUrl);
      return extensionApi.settings.testWishopServer({
        baseUrl,
        token: values.token?.trim() || undefined,
      });
    },
    onSuccess: result => {
      setTestResult(result);
    },
    onError: error => {
      if (error && typeof error === 'object' && 'errorFields' in error) return;
      const text = error instanceof Error ? error.message : 'Wishop 服务端连接测试失败';
      setPermissionError(text);
    },
  });

  const clearTokenMutation = useMutation({
    mutationFn: () => extensionApi.settings.update({
      wishopServer: { baseUrl: savedBaseUrl, token: '' },
    }),
    onSuccess: updated => {
      queryClient.setQueryData(queryKeys.appSettings.item, updated);
      void queryClient.invalidateQueries({ queryKey: ['wishopServer', 'ping'] });
      form.setFieldValue('token', '');
      setTestResult(null);
      message.success('已清空访问令牌');
    },
  });

  return (
    <Card
      title="Wishop 服务端"
      extra={hasSavedToken ? <Tag color="green">已配置令牌</Tag> : <Tag>未配置令牌</Tag>}
    >
      <Space orientation="vertical" style={{ width: '100%' }}>
        <Typography.Text type="secondary">
          用于集中处理微信类目匹配、商品必填属性补齐等服务端能力。默认连接公网 Wishop 服务端（{WISHOP_SERVER_ORIGIN}）；如需切换其他环境（如本机开发服务 http://127.0.0.1:3430），可直接修改地址并填写对应访问令牌。
        </Typography.Text>

        {settingsQuery.error && <Alert type="error" title={settingsQuery.error.message} />}
        {permissionError && <Alert type="error" title={permissionError} />}
        {testResult && (
          <Alert
            type={testResult.ready.db && testResult.ready.catalog && testResult.ready.llm ? 'success' : 'warning'}
            title={testResult.user
              ? `连接成功（用户：${testResult.user.name}，ID：${testResult.user.id}）`
              : `连接成功（身份：${testResult.client}）`}
            description={`数据库：${testResult.ready.db ? '正常' : '异常'} ｜ 类目表：${testResult.ready.catalog ? '已加载' : '未加载'} ｜ 模型配置：${testResult.ready.llm ? '已就绪' : '未配置（服务端缺少模型密钥）'}`}
          />
        )}

        <Form<WishopServerFormValues>
          form={form}
          layout="vertical"
          initialValues={{ baseUrl: WISHOP_SERVER_ORIGIN, token: '' }}
          onFinish={values => saveMutation.mutate(values)}
          style={{ maxWidth: 480 }}
        >
          <Form.Item
            name="baseUrl"
            label="服务端地址"
            rules={[
              { required: true, whitespace: true, message: '请输入 Wishop 服务端地址' },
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

          <Form.Item
            name="token"
            label="访问令牌（Bearer Token）"
            extra={canReuseToken ? '当前地址已保存令牌，留空将保留现有令牌；若需更换请直接输入新令牌。' : '所有服务端均强制鉴权，请填写管理员签发的访问令牌。'}
          >
            <Input.Password
              autoComplete="off"
              placeholder={canReuseToken ? '留空保留现有令牌' : '输入服务分配的 Bearer Token'}
            />
          </Form.Item>

          <Space wrap>
            <Button
              type="primary"
              htmlType="submit"
              loading={saveMutation.isPending}
              disabled={testMutation.isPending}
            >
              保存服务端配置
            </Button>
            <Button
              loading={testMutation.isPending}
              disabled={saveMutation.isPending}
              onClick={() => testMutation.mutate()}
            >
              测试连接
            </Button>
            {hasSavedToken && (
              <Button
                danger
                loading={clearTokenMutation.isPending}
                disabled={saveMutation.isPending || testMutation.isPending}
                onClick={() => clearTokenMutation.mutate()}
              >
                清空令牌
              </Button>
            )}
          </Space>
        </Form>
      </Space>
    </Card>
  );
}
