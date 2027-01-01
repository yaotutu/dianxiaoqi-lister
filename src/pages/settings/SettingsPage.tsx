import { useState } from 'react';
import { Segmented } from 'antd';
import { PageHeader } from '../../components/PageHeader';
import UserModelSettingsCard from './UserModelSettingsCard';
import PublishingTemplatesCard from './PublishingTemplatesCard';
import WishopServerSettingsCard from './WishopServerSettingsCard';

type SettingsSection = 'templates' | 'server' | 'model';

/** 系统设置页：通过顶部 Segmented 分区切换，每屏只聚焦单一设置域。 */
export default function SettingsPage() {
  const [section, setSection] = useState<SettingsSection>('templates');

  return (
    <div className="workspace-page">
      <PageHeader
        title="系统设置"
        description="统一配置全局上架价格模板、店小七服务端鉴权与自有大模型接口。"
        meta={(
          <Segmented<SettingsSection>
            aria-label="系统设置分区"
            value={section}
            onChange={setSection}
            options={[
              { value: 'templates', label: '上架模板' },
              { value: 'server', label: '店小七服务端' },
              { value: 'model', label: '大模型配置' },
            ]}
          />
        )}
      />
      {section === 'templates' && <PublishingTemplatesCard />}
      {section === 'server' && <WishopServerSettingsCard />}
      {section === 'model' && <UserModelSettingsCard />}
    </div>
  );
}
