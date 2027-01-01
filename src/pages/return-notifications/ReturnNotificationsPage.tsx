import { useQuery } from '@tanstack/react-query';
import { Alert, Flex, Spin } from 'antd';
import { PageHeader } from '../../components/PageHeader';
import { queryKeys } from '../../query/query-keys';
import { extensionApi } from '../../shared/extension-api';
import { ReturnNotificationFeature } from './ReturnNotificationFeature';

/** 退货通知页只负责账号状态门禁，具体配置与运行监控由功能组件维护。 */
export default function ReturnNotificationsPage() {
  const settings = useQuery({ queryKey: queryKeys.appSettings.item, queryFn: extensionApi.settings.get });
  const account = settings.data?.wishopServer;
  const scope = account?.userId && account.token
    ? { baseUrl: account.baseUrl, userId: account.userId }
    : undefined;

  if (settings.isPending) return <Flex justify="center" style={{ paddingBlock: 48 }}><Spin /></Flex>;
  if (settings.error) {
    return (
      <div className="workspace-page">
        <PageHeader title="退货通知" />
        <Alert type="error" showIcon title={settings.error.message} />
      </div>
    );
  }
  if (!scope) {
    return (
      <div className="workspace-page">
        <PageHeader title="退货通知" />
        <Alert type="info" showIcon title="配置店小七账号并绑定微信小店后，即可使用退货通知" />
      </div>
    );
  }
  return (
    <div className="workspace-page">
      <ReturnNotificationFeature scope={scope} />
    </div>
  );
}
