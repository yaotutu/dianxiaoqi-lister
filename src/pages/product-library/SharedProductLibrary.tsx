import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Drawer, Table, message } from 'antd';
import { queryKeys } from '../../query/query-keys';
import { extensionApi } from '../../shared/extension-api';

interface Props {
  localIds: string[];
  onClose: () => void;
}

/** 共享库仅在主动打开时读取，导入后走同一套本地商品上架流程。 */
export default function SharedProductLibrary({ localIds, onClose }: Props) {
  const client = useQueryClient();
  const shared = useInfiniteQuery({
    queryKey: ['productCatalog', 'list'],
    initialPageParam: '',
    queryFn: ({ pageParam }) => extensionApi.productCatalog.list(pageParam),
    getNextPageParam: page => page.nextCursor ?? undefined,
  });
  const importItem = useMutation({
    mutationFn: extensionApi.productCatalog.import,
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: queryKeys.productCopy.list });
      message.success('已加入本地商品');
    },
    onError: error => message.error(error.message),
  });
  const entries = shared.data?.pages.flatMap(page => page.items) ?? [];
  const local = new Set(localIds);
  return (
    <Drawer open title="共享商品" size="large" onClose={onClose}>
      {shared.error && <Alert type="error" showIcon title={shared.error.message} />}
      <Table
        rowKey="id"
        size="small"
        loading={shared.isPending}
        pagination={false}
        dataSource={entries}
        columns={[
          { title: '商品', dataIndex: 'title' },
          { title: '来源商品 ID', dataIndex: 'id', width: 165 },
          {
            title: '操作', width: 120,
            render: (_, item) => (
              <Button size="small" disabled={local.has(item.id) || importItem.isPending}
                loading={importItem.isPending && importItem.variables === item.id}
                onClick={() => importItem.mutate(item.id)}>
                {local.has(item.id) ? '已在本地' : '加入本地'}
              </Button>
            ),
          },
        ]}
      />
      {shared.hasNextPage && (
        <Button loading={shared.isFetchingNextPage} onClick={() => void shared.fetchNextPage()}>加载更多</Button>
      )}
    </Drawer>
  );
}
