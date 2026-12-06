import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Modal, Select, Space, Typography } from 'antd';
import { queryKeys } from '../../query/query-keys';
import { extensionApi } from '../../shared/extension-api';
import type { Account } from '../../shared/types';

/** 绑定时只列出当前微信小店的运费模板。 */
export default function StoreFreightTemplateDialog({ store, onClose }: {
  store: Pick<Account, 'id' | 'name'>;
  onClose: () => void;
}) {
  const client = useQueryClient();
  const [templateId, setTemplateId] = useState<string>();
  const settings = useQuery({
    queryKey: queryKeys.productCopy.defaultSettings(store.id),
    queryFn: () => extensionApi.productCopy.getDefaultSettings(store.id),
  });
  const freight = useQuery({
    queryKey: ['productCopy', 'publishingFreightTemplates', store.id],
    queryFn: () => extensionApi.productCopy.listPublishingFreightTemplates(store.id),
  });
  const save = useMutation({
    mutationFn: (id: string) => extensionApi.productCopy.bindPublishingFreightTemplate(store.id, id),
    onSuccess: updated => {
      client.setQueryData(queryKeys.productCopy.defaultSettings(store.id), updated);
      onClose();
    },
  });
  const selected = templateId ?? settings.data?.expressTemplateId;
  const options = freight.data?.map(item => ({ label: item.name || '未命名模板', value: item.templateId })) ?? [];
  const valid = options.some(option => option.value === selected);
  return (
    <Modal open title={`绑定运费模板 · ${store.name}`} onCancel={onClose} closable={!save.isPending}
      cancelButtonProps={{ disabled: save.isPending }} keyboard={!save.isPending} mask={{ closable: !save.isPending }}
      okText="保存绑定" confirmLoading={save.isPending} okButtonProps={{ disabled: !valid }}
      onOk={() => { if (selected && valid) save.mutate(selected); }}>
      <Space orientation="vertical" style={{ width: '100%' }}>
        <Typography.Text type="secondary">上传草稿箱时使用这家店绑定的微信运费模板。</Typography.Text>
        <Select aria-label="选择微信运费模板" value={valid ? selected : undefined}
          placeholder="请选择微信运费模板" options={options} loading={freight.isFetching}
          onChange={setTemplateId} style={{ width: '100%' }} />
        {freight.isSuccess && !options.length && <Alert type="warning" title="该店铺没有运费模板，请先在微信小店后台添加" />}
        {settings.data?.expressTemplateId && !valid && freight.isSuccess && <Alert type="warning" title="原绑定已失效，请重新选择" />}
        {(settings.error || freight.error || save.error) &&
          <Alert type="error" title={(settings.error || freight.error || save.error)?.message} />}
      </Space>
    </Modal>
  );
}
