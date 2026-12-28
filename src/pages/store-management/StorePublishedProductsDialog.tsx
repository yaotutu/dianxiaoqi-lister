import { useEffect } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Descriptions, Modal, Space, Typography } from 'antd';
import { queryKeys } from '../../query/query-keys';
import { extensionApi } from '../../shared/extension-api';

/** 后台按页执行，关闭弹窗后也能继续，重新打开可查看上次进度。 */
export default function StorePublishedProductsDialog({ store, onClose }: {
  store: { id: string; name: string };
  onClose: () => void;
}) {
  const client = useQueryClient();
  const key = queryKeys.publishedProducts.backfill(store.id);
  const status = useQuery({
    queryKey: key,
    queryFn: () => extensionApi.publishedProducts.backfillStatus(store.id),
  });
  const start = useMutation({
    mutationFn: () => extensionApi.publishedProducts.startBackfill(store.id),
    onSuccess: () => client.invalidateQueries({ queryKey: key }),
  });
  useEffect(() => extensionApi.publishedProducts.onChanged(() => {
    void client.invalidateQueries({ queryKey: queryKeys.publishedProducts.backfill(store.id) });
  }), [client, store.id]);
  const progress = status.data;
  const error = start.error ?? status.error;
  return <Modal open title={`补同步历史商品 · ${store.name}`} onCancel={onClose} footer={[
    <Button key="close" onClick={onClose}>关闭</Button>,
    <Button key="start" type="primary" loading={start.isPending || status.isPending}
      disabled={Boolean(progress?.scanning && !progress.issue)} onClick={() => start.mutate()}>
      {progress?.scanning ? '立即重试' : progress ? '重新补同步' : '开始补同步'}
    </Button>,
  ]}>
    <Space orientation="vertical" style={{ width: '100%' }}>
      <Typography.Text>核对这家店铺已上架和已下架的商品，按微信商品 ID 匹配已有货源。</Typography.Text>
      {error && <Alert type="error" title={error.message} />}
      {progress && <>
        {progress.scanning && <Alert type={progress.issue ? 'warning' : 'info'}
          title={progress.issue ?? '正在读取微信商品，关闭窗口后仍会继续'} />}
        <Descriptions size="small" column={2} items={[
          { key: 'checked', label: '已发现', children: progress.checked },
          { key: 'synced', label: '已同步货源', children: progress.synced },
          { key: 'missing', label: '已同步商品，缺货源', children: progress.missingSource },
          { key: 'pending', label: '待确认或待同步', children: progress.pending },
          { key: 'failed', label: '需重试或处理', children: progress.failed },
          { key: 'unpublished', label: '复核时未正式上架', children: progress.unpublished },
        ]} />
      </>}
    </Space>
  </Modal>;
}
