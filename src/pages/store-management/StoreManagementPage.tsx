/**
 * 店铺管理页面：绑定/解绑微信小店账号，并为每家店铺绑定微信运费模板。
 */
import React, { useEffect, useState } from 'react';
import { Alert, Button, Card, Empty, Form, Input, Modal, Popconfirm, Space, Table, Tag, Typography, message } from 'antd';
import { DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import { CompactTime } from '../../components/CompactTime';
import { PageHeader } from '../../components/PageHeader';
import type { Account, Config } from '../../shared/types';
import { useQueries, useMutation, useQuery } from '@tanstack/react-query';
import { queryKeys } from '../../query/query-keys';
import { extensionApi } from '../../shared/extension-api';
import { compareTableText } from '../../shared/table-sort';
import StoreFreightTemplateDialog from './StoreFreightTemplateDialog';
import StorePublishedProductsDialog from './StorePublishedProductsDialog';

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
  const [pendingImport, setPendingImport] = useState<Awaited<ReturnType<typeof extensionApi.accounts.localShops>>>();
  const [editing, setEditing] = useState<Account>();
  const sync = useQuery({ queryKey: ['accounts', 'syncStatus'], queryFn: extensionApi.accounts.syncStatus });
  const { refetch } = sync;
  useEffect(() => extensionApi.accounts.onChanged(() => { void refetch(); }), [refetch]);
  const localShops = useMutation({
    mutationFn: extensionApi.accounts.localShops,
    onSuccess: data => {
      if (data.shops.length) setPendingImport(data);
      else message.info('本机没有待绑定的旧店铺');
    },
    onError: error => message.error(error.message),
  });
  const importShops = useMutation({
    mutationFn: ({ scope, shops }: NonNullable<typeof pendingImport>) =>
      extensionApi.accounts.importLocal(scope, shops.map(shop => shop.id)),
    onSuccess: result => {
      setPendingImport(undefined);
      message.success(`已绑定 ${result.imported} 家，保留云端已有店铺 ${result.existing} 家`);
      if (result.failures.length) Modal.error({
        title: '部分店铺绑定失败',
        content: <ul>{result.failures.map(({ name, reason }, index) => <li key={index}>{name}：{reason}</li>)}</ul>,
      });
    },
    onError: error => message.error(error.message),
  });
  const [bindOpen, setBindOpen] = useState(false);
  const [freightStore, setFreightStore] = useState<Pick<Account, 'id' | 'name'>>();
  const [publishStore, setPublishStore] = useState<Pick<Account, 'id' | 'name'>>();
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
      const config = {
        appId: values.appId.trim(),
        appSecret: values.appSecret?.trim() ?? '',
      };
      if (editing) {
        await extensionApi.accounts.update(editing.id, {
          name: values.name,
          config: { appId: editing.config.appId, appSecret: config.appSecret },
        });
        message.success('已保存店铺');
      } else {
        const account = await addAccount(values.name, config);
        message.success(`已绑定「${account.name}」`);
      }
      setEditing(undefined);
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
      <PageHeader
        title="店铺管理"
        meta={(
          <Space size={10} wrap>
            <span className="workspace-meta-badge">{accounts.length} 家</span>
            {sync.data?.syncedAt && (
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                最近同步：<CompactTime value={sync.data.syncedAt} />
              </Typography.Text>
            )}
          </Space>
        )}
        description="绑定微信小店并配置各店铺的微信运费模板，上传草稿时可直接按需选择店铺。"
        extra={(
          <Space wrap>
            <Button loading={localShops.isPending} onClick={() => localShops.mutate()}>
              手动绑定本机店铺
            </Button>
            <Button type="primary" icon={<PlusOutlined />} onClick={() => setBindOpen(true)}>
              绑定新店铺
            </Button>
          </Space>
        )}
      />

      {sync.data && !sync.data.userId && <Alert showIcon type="info" title="请先在系统设置中绑定店小七服务端账号" />}
      {sync.data?.error && <Alert type="warning" showIcon title={sync.data.error} />}

      <Card>
        {accounts.length === 0 ? (
          <Empty
            description="还没有绑定任何店铺，点击右上角「绑定新店铺」开始。"
            className="workspace-empty"
          />
        ) : (
          <Table<Account>
            rowKey="id"
            dataSource={accounts}
            pagination={false}
            size="small"
            scroll={{ x: 780 }}
            columns={[
              {
                title: '店铺名',
                dataIndex: 'name',
                sorter: (a, b) => compareTableText(a.name, b.name),
                ellipsis: true,
                render: (name: string) => <span style={{ fontWeight: 500 }}>{name}</span>,
              },
              {
                title: 'AppID',
                key: 'appId',
                width: 235,
                sorter: (a, b) => compareTableText(a.config.appId, b.config.appId),
                render: (_, store) => store.config.appId
                  ? <Typography.Text className="tabular-nums" copyable>{store.config.appId}</Typography.Text>
                  : '—',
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
                    <Space size={6}>
                      <Tag color={id ? 'success' : 'warning'}>{label}</Tag>
                      <Button size="small" onClick={() => setFreightStore(record)}>{id ? '更换' : '绑定运费模板'}</Button>
                    </Space>
                  );
                },
              },
              {
                title: '操作',
                key: 'actions',
                width: 240,
                render: (_: unknown, record: Account) => (
                  <Space size={6}>
                    <Button size="small" onClick={() => {
                      setEditing(record);
                      setBindOpen(true);
                    }}>修改</Button>
                    <Button size="small" onClick={() => setPublishStore(record)}>补同步历史商品</Button>
                    <Popconfirm
                      title="确定解绑该店铺？"
                      description="解绑后不能再选择该店铺上货。解绑会同步到同账号的其他设备。"
                      okText="解绑"
                      cancelText="取消"
                      onConfirm={async () => {
                        try {
                          await removeAccount(record.id);
                          message.success('已解绑');
                        } catch (error) {
                          if (error instanceof Error) message.error(error.message);
                        }
                      }}
                    >
                      <Button size="small" danger icon={<DeleteOutlined />}>
                        解绑
                      </Button>
                    </Popconfirm>
                  </Space>
                ),
              },
            ]}
          />
        )}
      </Card>

      {freightStore && <StoreFreightTemplateDialog store={freightStore} onClose={() => setFreightStore(undefined)} />}
      {publishStore && <StorePublishedProductsDialog store={publishStore} onClose={() => setPublishStore(undefined)} />}
      <Modal
        title="手动绑定本机店铺"
        open={Boolean(pendingImport)}
        confirmLoading={importShops.isPending}
        onCancel={() => { if (!importShops.isPending) setPendingImport(undefined); }}
        onOk={() => { if (pendingImport) importShops.mutate(pendingImport); }}
        okText="确认绑定"
      >
        <p>以下店铺将绑定到云账号 {pendingImport?.userId}。同 AppID 的云端配置会保留。</p>
        <ul>{pendingImport?.shops.map(shop => <li key={shop.id}>{shop.name}（{shop.appId}）</li>)}</ul>
      </Modal>
      <Modal
        title={editing ? '修改店铺' : '绑定新店铺'}
        open={bindOpen}
        onCancel={() => { if (!binding) { setBindOpen(false); setEditing(undefined); form.resetFields(); } }}
        onOk={handleBind}
        confirmLoading={binding}
        okText={editing ? '保存' : '绑定'}
        cancelText="取消"
        destroyOnHidden
      >
        <Form form={form} layout="vertical" preserve={false} initialValues={editing && { name: editing.name, appId: editing.config.appId }}>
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
            <Input disabled={Boolean(editing)} placeholder="微信公众平台 → 开发管理 → 开发者 ID" />
          </Form.Item>
          <Form.Item
            name="appSecret"
            label="AppSecret"
            rules={[{ required: !editing, message: '请填 AppSecret' }]}
          >
            <Input.Password placeholder={editing ? '留空则保留当前 AppSecret' : '加密保存到当前云账号'} />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
};

export default StoreManagementPage;
