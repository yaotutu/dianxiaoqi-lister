import { useQuery } from '@tanstack/react-query';
import { Segmented } from 'antd';
import { useEffect, useState, type ComponentProps } from 'react';
import { extensionApi } from '../../shared/extension-api';
import ProductLibraryPage from './ProductLibraryPage';

type Props = Omit<ComponentProps<typeof ProductLibraryPage>, 'source' | 'sourceSwitcher'>;

/**
 * 商品库共享工作区入口。
 * 取消外层 Tabs 套 Card 的双层嵌套，改为把本地/云端切换器直接融入页面顶部，
 * 两个来源各自保持独立挂载状态以保留筛选、分页和勾选。
 */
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

  const currentTab = canReadCloud ? activeTab : 'local';
  const sourceItems = [
    { key: 'local', label: '本地商品' },
    ...(canReadCloud ? [{ key: 'cloud', label: '云端商品' }] : []),
  ];

  const sourceSwitcher = canReadCloud ? (
    <Segmented
      aria-label="商品库来源"
      value={currentTab}
      onChange={value => setActiveTab(String(value))}
      options={sourceItems.map(item => ({ value: item.key, label: item.label }))}
    />
  ) : undefined;

  return (
    <>
      <div hidden={currentTab !== 'local'}>
        <ProductLibraryPage {...props} sourceSwitcher={sourceSwitcher} />
      </div>
      {canReadCloud && (
        <div hidden={currentTab !== 'cloud'}>
          <ProductLibraryPage {...props} source="cloud" sourceSwitcher={sourceSwitcher} />
        </div>
      )}
    </>
  );
}
