import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Spin } from 'antd';
import type { ComponentProps } from 'react';
import { extensionApi } from '../../shared/extension-api';
import ProductLibraryPage from './ProductLibraryPage';

type Props = Omit<ComponentProps<typeof ProductLibraryPage>, 'source'>;

/** 每次进入时先确认当前业务账号权限，只有获准后才挂载商品查询和操作。 */
export default function CloudProductLibraryPage(props: Props) {
  const access = useQuery({
    queryKey: ['productCatalog', 'access'],
    queryFn: extensionApi.productCatalog.access,
    refetchOnMount: 'always',
    refetchInterval: 30000,
    gcTime: 0,
    retry: false,
  });

  if (access.isPending || (access.isFetching && !access.isFetchedAfterMount)) return <Spin />;
  if (access.isError || access.data !== true) return (
    <div className="workspace-page">
      <Alert showIcon type={access.isError ? 'error' : 'warning'}
        title={access.error?.message ?? '当前账号未开通云端商品权限'}
        action={<Button size="small" onClick={() => void access.refetch()}>重新校验</Button>}
      />
    </div>
  );

  return <ProductLibraryPage {...props} source="cloud" />;
}
