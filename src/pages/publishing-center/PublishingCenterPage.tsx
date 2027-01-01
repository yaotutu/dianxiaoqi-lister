import { Segmented } from 'antd';
import { PageHeader } from '../../components/PageHeader';
import type { Account } from '../../shared/types';
import type { DashboardModuleType } from '../../stores/dashboard-ui-preferences-store';
import DraftBoxPage from '../draft-box/DraftBoxPage';
import ProductAuditPage from '../product-audit/ProductAuditPage';
import ProductPublishingPage from '../product-publishing/ProductPublishingPage';

type PublishingTab = 'productPublishing' | 'draftBox' | 'productAudit';

interface PublishingCenterPageProps {
  accounts: Account[];
  activeTab: PublishingTab;
  onTabChange: (tab: DashboardModuleType) => void;
  selectedAccount?: string;
  onShopChange: (id: string) => void;
}

/**
 * 上货中心：把「上架记录」「草稿箱」「商品提审」收敛到同一工作流视图，
 * 共享当前选择的店铺上下文，减少跨菜单跳转与记忆负担。
 */
export default function PublishingCenterPage({
  accounts,
  activeTab,
  onTabChange,
  selectedAccount,
  onShopChange,
}: PublishingCenterPageProps) {
  return (
    <div className="workspace-page">
      <PageHeader
        title="上货中心"
        description="统一查看上传草稿流水、清理失效草稿并批量提交微信小店审核。"
        meta={(
          <Segmented<PublishingTab>
            aria-label="上货中心阶段切换"
            value={activeTab}
            onChange={value => onTabChange(value)}
            options={[
              { value: 'productPublishing', label: '上架记录' },
              { value: 'draftBox', label: '草稿箱' },
              { value: 'productAudit', label: '商品提审' },
            ]}
          />
        )}
      />

      {activeTab === 'productPublishing' && (
        <ProductPublishingPage
          embedded
          accounts={accounts}
          selectedAccount={selectedAccount}
          onShopChange={onShopChange}
        />
      )}
      {activeTab === 'draftBox' && (
        <DraftBoxPage
          embedded
          accounts={accounts}
          selectedAccount={selectedAccount}
          onShopChange={onShopChange}
        />
      )}
      {activeTab === 'productAudit' && (
        <ProductAuditPage
          embedded
          accounts={accounts}
          selectedAccount={selectedAccount}
          onShopChange={onShopChange}
        />
      )}
    </div>
  );
}
