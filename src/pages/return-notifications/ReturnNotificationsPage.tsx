import { useQuery } from '@tanstack/react-query';
import { Alert, Flex, Spin } from 'antd';
import { queryKeys } from '../../query/query-keys';
import { extensionApi } from '../../shared/extension-api';
import { ReturnNotificationFeature } from './ReturnNotificationFeature';

/** 退货通知页只负责账号状态，具体配置由功能组件维护；页面内不再显示标题或切换器。 */
export default function ReturnNotificationsPage() {
  const settings = useQuery({ queryKey: queryKeys.appSettings.item, queryFn: extensionApi.settings.get });
  const account = settings.data?.wishopServer;
  const scope = account?.userId && account.token
    ? { baseUrl: account.baseUrl, userId: account.userId }
    : undefined;

  if (settings.isPending) return <Flex justify="center" style={{ paddingBlock: 48 }}><Spin /></Flex>;
  if (settings.error) return <Alert type="error" showIcon title={settings.error.message} />;
  if (!scope) return <Alert type="info" showIcon title="配置店小七账号并绑定微信小店后，即可使用退货通知" />;
  return <div className="workspace-page">
    <ReturnNotificationFeature scope={scope} />
  </div>;
}
