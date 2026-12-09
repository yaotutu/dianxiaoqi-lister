import { useQuery } from '@tanstack/react-query';
import { Tabs } from 'antd';
import { useEffect, useState, type ComponentProps } from 'react';
import { extensionApi } from '../../shared/extension-api';
import ProductLibraryPage from './ProductLibraryPage';

type Props = Omit<ComponentProps<typeof ProductLibraryPage>, 'source'>;

/** 商品库共享一个入口，两个来源各自保留查询和勾选状态。 */
export default function ProductLibraryWorkspace(props: Props) {
  const [activeTab, setActiveTab] = useState('local');
  const access = useQuery({
    queryKey: ['productCatalog', 'access'],
    queryFn: extensionApi.productCatalog.access,
    refetchOnMount: 'always',
    refetchInterval: 30000,
    gcTime: 0,
    retry: false,
  });

  // 使用进入页面后的权限结果，权限撤销时卸载云端列表并回到本地。
  const canReadCloud = access.isFetchedAfterMount && !access.isError && access.data === true;
  useEffect(() => {
    if (!canReadCloud) setActiveTab('local');
  }, [canReadCloud]);

  return <Tabs
    activeKey={canReadCloud ? activeTab : 'local'}
    onChange={setActiveTab}
    items={[
      { key: 'local', label: '本地商品', children: <ProductLibraryPage {...props} /> },
      ...(canReadCloud
        ? [{ key: 'cloud', label: '云端商品', children: <ProductLibraryPage {...props} source="cloud" /> }]
        : []),
    ]}
  />;
}
