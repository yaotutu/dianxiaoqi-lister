import UserModelSettingsCard from './UserModelSettingsCard';
import PublishingTemplatesCard from './PublishingTemplatesCard';
import WishopServerSettingsCard from './WishopServerSettingsCard';

/** 系统设置页：集中管理全局共用的上架模板以及团队自建的店小七服务端连接配置。 */
export default function SettingsPage() {
  return (
    <div className="workspace-page">
      <PublishingTemplatesCard />
      <WishopServerSettingsCard />
      <UserModelSettingsCard />
    </div>
  );
}
