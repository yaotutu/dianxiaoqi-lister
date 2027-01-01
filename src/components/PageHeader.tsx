import React from 'react';

interface PageHeaderProps {
  /** 页面主标题 */
  title: React.ReactNode;
  /** 标题旁附带的元信息（如数量标签或分段切换器） */
  meta?: React.ReactNode;
  /** 一句话说明当前页面职责或操作指引 */
  description?: React.ReactNode;
  /** 右侧主操作与关键控制区 */
  extra?: React.ReactNode;
}

/**
 * 统一工作台页面头部骨架。
 * 让每个页面都拥有一致的标题层级、定位说明与右侧动作区，避免不同页面标题写法割裂。
 */
export const PageHeader: React.FC<PageHeaderProps> = ({ title, meta, description, extra }) => {
  return (
    <header className="workspace-page-header">
      <div className="workspace-page-header__main">
        <div className="workspace-page-header__title-row">
          <h1 className="workspace-page-header__title">{title}</h1>
          {meta}
        </div>
        {description && <p className="workspace-page-header__desc">{description}</p>}
      </div>
      {extra && <div className="workspace-page-header__extra">{extra}</div>}
    </header>
  );
};
