/**
 * 店铺管理页面：绑定/解绑微信小店账号，并为每家店铺绑定微信运费模板。
 */
import React, { useState } from 'react';
import { Button, Card, Empty, Form, Input, Modal, Popconfirm, Space, Table, Tag, Typography, message } from 'antd';
import { DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import type { Account, Config } from '../../shared/types';
import { useQueries, useMutation, useQueryClient } from '@tanstack/react-query';
import { queryKeys } from '../../query/query-keys';
import { extensionApi } from '../../shared/extension-api';
import StoreFreightTemplateDialog from './StoreFreightTemplateDialog';

interface StoreManagementPageProps {
  accounts: Account[];
  addAccount: (name: string, config: Config) => Promise<Account>;
  removeAccount: (id: string) => Promise<void>;
}

interface BindFormValues {
  name: string;
  appId: string;
  appSecret: string;
}

const StoreManagementPage: React.FC<StoreManagementPageProps> = ({
  accounts, addAccount, removeAccount,
}) => {
  const queryClient = useQueryClient();
  const backup = useMutation({
    mutationFn: extensionApi.accounts.backup,
    onSuccess: count => message.success(`已将 ${count} 家店铺加入后台备份队列`),
    onError: error => message.error(error.message),
  });
  const restore = useMutation({
    mutationFn: extensionApi.accounts.restore,
    onSuccess: count => message.success(count ? `已恢复 ${count} 家店铺` : '当前没有可恢复的店铺'),
    onError: error => message.error(error.message),
    onSettled: () => Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.accounts.list }),
      queryClient.invalidateQueries({ queryKey: queryKeys.accounts.active }),
    ]),
  });
  const [bindOpen, setBindOpen] = useState(false);
  const [freightStore, setFreightStore] = useState<Pick<Account, 'id' | 'name'>>();
  const templates = useQueries({
    queries: accounts.map(account => ({
      queryKey: queryKeys.productCopy.defaultSettings(account.id),
      queryFn: () => extensionApi.productCopy.getDefaultSettings(account.id),
    })),
  });
  const templateByStore = new Map(accounts.map((account, index) => [account.id, templates[index]]));
  const freightNames = useQueries({
    queries: accounts.map(account => {
      const saved = templateByStore.get(account.id)?.data;
      return {
        queryKey: ['productCopy', 'publishingFreightTemplates', account.id],
        queryFn: () => extensionApi.productCopy.listPublishingFreightTemplates(account.id),
        enabled: Boolean(saved?.expressTemplateId && !saved.expressTemplateName),
      };
    }),
  });
  const freightByStore = new Map(accounts.map((account, index) => [account.id, freightNames[index]]));
  const [binding, setBinding] = useState(false);
  const [form] = Form.useForm<BindFormValues>();

  const handleBind = async () => {
    try {
      const values = await form.validateFields();
      setBinding(true);
      const account = await addAccount(values.name, {
        appId: values.appId.trim(),
        appSecret: values.appSecret.trim(),
      });
      message.success(`已绑定「${account.name}」`);
      form.resetFields();
      setBindOpen(false);
    } catch (error) {
      if (error instanceof Error) message.error(error.message);
    } finally {
      setBinding(false);
    }
  };

  return (
    <div className="workspace-page">
      <header className="workspace-page-heading">
        <div>
          <Typography.Title level={2}>店铺管理</Typography.Title>
          <Typography.Text type="secondary">绑定微信小店并配置各店铺的微信运费模板，上传草稿时可直接按需选择店铺。</Typography.Text>
        </div>
        <Space wrap>
          <Button loading={backup.isPending} disabled={!accounts.length || restore.isPending} onClick={() => backup.mutate()}>
            备份到云端
          </Button>
          <Button loading={restore.isPending} disabled={backup.isPending} onClick={() => restore.mutate()}>
            从云端恢复
          </Button>
          <Button type="primary" icon={<PlusOutlined />} onClick={() => setBindOpen(true)}>
            绑定新店铺
          </Button>
        </Space>
      </header>
      <Card title={<h2>已绑定店铺（{accounts.length}）</h2>}>
        {accounts.length === 0 ? (
          <Empty
            description="还没有绑定任何店铺。点击右上角「绑定新店铺」开始。"
            className="workspace-empty"
          />
        ) : (
          <Table<Account>
            rowKey="id"
            dataSource={accounts}
            pagination={false}
            size="middle"
            scroll={{ x: 780 }}
            columns={[
              {
                title: '店铺名',
                dataIndex: 'name',
              },
              {
                title: 'AppID',
                dataIndex: ['config', 'appId'],
                render: (appId: string) => <code style={{ fontSize: 12 }}>{appId || '—'}</code>,
              },
              {
                title: '微信运费模板',
                render: (_, record) => {
                  const template = templateByStore.get(record.id);
                  const id = template?.data?.expressTemplateId;
                  const freight = freightByStore.get(record.id);
                  const name = template?.data?.expressTemplateName
                    || freight?.data?.find(option => option.templateId === id)?.name;
                  const label = id
                    ? name || (freight?.isFetching ? '正在读取名称' : '已绑定，名称暂不可用')
                    : template?.isPending ? '读取中' : '未绑定';
                  return (
                    <Space>
                      <Tag color={id ? 'success' : 'warning'}>{label}</Tag>
                      <Button size="small" onClick={() => setFreightStore(record)}>{id ? '更换' : '绑定运费模板'}</Button>
                    </Space>
                  );
                },
              },
              {
                title: '操作',
                key: 'actions',
                width: 120,
                render: (_: unknown, record: Account) => (
                  <Popconfirm
                    title="确定解绑该店铺？"
                    description="解绑后不能再选择该店铺上货。已有云端备份也会在后台删除。"
                    okText="解绑"
                    cancelText="取消"
                    onConfirm={async () => {
                      await removeAccount(record.id);
                      message.success('已解绑');
                    }}
                  >
                    <Button size="small" danger icon={<DeleteOutlined />}>
                      解绑
                    </Button>
                  </Popconfirm>
                ),
              },
            ]}
          />
        )}
      </Card>

      {freightStore && <StoreFreightTemplateDialog store={freightStore} onClose={() => setFreightStore(undefined)} />}
      <Modal
        title="绑定新店铺"
        open={bindOpen}
        onCancel={() => { if (!binding) { setBindOpen(false); form.resetFields(); } }}
        onOk={handleBind}
        confirmLoading={binding}
        okText="绑定"
        cancelText="取消"
        destroyOnClose
      >
        <Form form={form} layout="vertical" preserve={false}>
          <Form.Item
            name="name"
            label="店铺名（自己起，方便区分）"
            rules={[{ required: true, message: '请填店铺名' }]}
          >
            <Input placeholder="例如：主店" maxLength={50} />
          </Form.Item>
          <Form.Item
            name="appId"
            label="AppID"
            rules={[{ required: true, message: '请填 AppID' }]}
          >
            <Input placeholder="微信公众平台 → 开发管理 → 开发者ID" />
          </Form.Item>
          <Form.Item
            name="appSecret"
            label="AppSecret"
            rules={[{ required: true, message: '请填 AppSecret' }]}
          >
            <Input.Password placeholder="仅本机存储，不会上传" />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
};

export default StoreManagementPage;
