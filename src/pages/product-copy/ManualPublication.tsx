import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Space } from 'antd';
import { queryKeys } from '../../query/query-keys';
import { extensionApi } from '../../shared/extension-api';
import type { ProductCopyPublication, ProductCopyPublicationAction } from '../../shared/types';

export const publicationLabels: Record<ProductCopyPublication['state'], string> = {
  draft: '草稿待提审', reviewing: '提审已受理或审核中', rejected: '审核未通过',
  approved: '审核已通过，尚未确认线上可售', online: '已确认正式上架', unknown: '未能确认发布状态',
};

/** 只由按钮发起操作；平台审核后的自动流转不会触发第二次写入。 */
export default function ManualPublication({ draft, verified, publication, formalState }: {
  draft: { accountId: string; copyId: string; productId: string };
  verified: boolean;
  publication?: ProductCopyPublication;
  formalState?: 'online' | 'offline';
}) {
  const client = useQueryClient();
  const operation = useMutation({
    mutationFn: (action: ProductCopyPublicationAction) => extensionApi.productCopy.publication(draft.accountId, draft.copyId, draft.productId, action),
    onSuccess: () => Promise.all([
      client.invalidateQueries({ queryKey: ['productCopy', 'publishingRecords'] }),
      client.invalidateQueries({ queryKey: queryKeys.productCopy.createdProducts(draft.accountId) }),
      client.invalidateQueries({ queryKey: queryKeys.productCopy.createdProductsForCopy(draft.copyId) }),
      client.invalidateQueries({ queryKey: queryKeys.productCopy.createdProduct(draft.accountId, draft.copyId) }),
    ]),
  });
  const current = publication ?? operation.data;
  const state = formalState === 'online' ? 'online' : current?.state;
  return (
    <Space orientation="vertical" style={{ width: '100%' }}>
      <Alert
        type={formalState === 'offline' ? 'info' : state === 'online' ? 'success' : state === 'rejected' ? 'error' : 'info'}
        title={formalState === 'offline' ? '已确认下架' : state ? publicationLabels[state] : '草稿已创建，尚未查询审核状态'}
        description={current?.auditRemark ?? '微信审核后，插件会在浏览器运行时回查上线状态，也可手动查询。'}
      />
      {!verified && <Alert type="warning" title="逐 SKU 对账未通过，不能提审" />}
      {operation.error && <Alert type="error" title={operation.error.message} />}
      <Space wrap>
        <Button type="primary" disabled={!verified || Boolean(formalState) || operation.isPending || (state !== undefined && state !== 'draft')}
          onClick={() => operation.mutate('submit')}>提交审核</Button>
        <Button disabled={operation.isPending} onClick={() => operation.mutate('check')}>查询审核状态</Button>
        <Button disabled={operation.isPending || (state !== 'approved' && state !== 'online')}
          onClick={() => operation.mutate('check')}>确认正式上架</Button>
      </Space>
    </Space>
  );
}
