import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

const layoutSource = readFileSync(resolve(import.meta.dirname, '../src/components/Layout.tsx'), 'utf8');
const navigationSource = readFileSync(resolve(import.meta.dirname, '../src/components/workspace-navigation.tsx'), 'utf8');
const collectionSource = readFileSync(resolve(import.meta.dirname, '../src/pages/product-collection/ProductCollectionPage.tsx'), 'utf8');
const librarySource = readFileSync(resolve(import.meta.dirname, '../src/pages/product-library/ProductLibraryPage.tsx'), 'utf8');
const uploadDialogSource = readFileSync(resolve(import.meta.dirname, '../src/pages/product-library/StoreDraftUploadDialog.tsx'), 'utf8');
const publishingSource = readFileSync(resolve(import.meta.dirname, '../src/pages/product-publishing/ProductPublishingPage.tsx'), 'utf8');
const settingsSource = readFileSync(resolve(import.meta.dirname, '../src/pages/settings/SettingsPage.tsx'), 'utf8');
const parameterOptionsSource = readFileSync(resolve(import.meta.dirname, '../src/background/services/product-copy-parameter-options-service.ts'), 'utf8');
const listingClientSource = readFileSync(resolve(import.meta.dirname, '../src/background/wxshop/listing/api.ts'), 'utf8');

const publishingCenterSource = readFileSync(resolve(import.meta.dirname, '../src/pages/publishing-center/PublishingCenterPage.tsx'), 'utf8');

test('dashboard exposes collection, publishing, and manual audit workflow without legacy modules or global target shop selector', () => {
  assert.match(navigationSource, /label: '核心上货流'/);
  assert.match(navigationSource, /label: '店铺与设置'/);
  assert.match(navigationSource, /key: 'productCollection', label: '商品采集'/);
  assert.match(navigationSource, /key: 'productLibrary', label: '商品库'/);
  assert.match(navigationSource, /key: 'productPublishing', label: '上货中心'/);
  assert.match(publishingCenterSource, /label: '上架记录'/);
  assert.match(publishingCenterSource, /label: '草稿箱'/);
  assert.match(publishingCenterSource, /label: '商品提审'/);
  assert.match(navigationSource, /key: 'storeManagement', label: '店铺管理'/);
  assert.match(navigationSource, /label: '高级功能'[\s\S]*key: 'returnNotifications', label: '退货通知'/);
  assert.match(navigationSource, /key: 'diagnostics', label: '诊断日志'/);
  assert.match(navigationSource, /key: 'settings', label: '系统设置'/);
  assert.doesNotMatch(navigationSource, /key: 'orders'/);
  assert.doesNotMatch(navigationSource, /key: 'commonFunctions'/);
  assert.doesNotMatch(navigationSource, /key: 'scheduledJobs'/);
  assert.doesNotMatch(navigationSource, /key: 'violation'/);
  assert.doesNotMatch(layoutSource, /AntLayout\.Header|workspace-header/);
  assert.doesNotMatch(layoutSource, /ActivityLogDrawer|NotificationCenter|目标店铺/);
});

test('collection, library, upload dialog, publishing records, and settings keep strict single responsibilities', () => {
  assert.match(collectionSource, /extensionApi\.productCopy\.open/);
  assert.match(collectionSource, /extensionApi\.productCopy\.updateBatch/);

  assert.match(librarySource, /rowSelection/);
  assert.match(librarySource, /上架状态/);
  assert.match(librarySource, /extensionApi\.productCopy\.remove/);
  assert.doesNotMatch(librarySource, /手动配置/);

  assert.match(uploadDialogSource, /products: UploadProduct\[\]/);
  assert.match(uploadDialogSource, /globalTemplates\.map/);
  assert.match(uploadDialogSource, /已有创建记录时强制重新创建草稿/);
  assert.match(uploadDialogSource, /强制重新匹配类目和属性（不走服务端缓存）/);
  assert.match(uploadDialogSource, /extensionApi\.productCopy\.uploadToStore/);
  assert.doesNotMatch(uploadDialogSource, /listing:\s*1/);

  assert.match(publishingSource, /<ManualPublication[\s\S]*draft=\{record\.draft\}/);
  assert.match(publishingSource, /类目转换记录/);
  assert.doesNotMatch(publishingSource, /submitPreparedWxDraft\(|extensionApi\.drafts\.delete/);

  assert.match(settingsSource, /<PublishingTemplatesCard \/>/);
  assert.match(settingsSource, /<WishopServerSettingsCard \/>/);
  assert.doesNotMatch(settingsSource, /AiServiceSettingsButton|wxCategoryData/);

  assert.match(parameterOptionsSource, /client\.getFreightTemplates\(\)/);
  assert.match(parameterOptionsSource, /\$\{name\}（ID：\$\{template\.templateId\}）/);
  assert.match(parameterOptionsSource, /模板 ID：\$\{template\.templateId\}/);
  assert.doesNotMatch(parameterOptionsSource, /未命名模[板版]/);
  assert.match(listingClientSource, /fillFreightTemplateName/);
  assert.match(listingClientSource, /requestFreightTemplateDetail/);
});

test('商品提审保留手动启动，执行记录按日期分组并逐条显示结果', () => {
  const auditSource = readFileSync(resolve(import.meta.dirname, '../src/pages/product-audit/ProductAuditPage.tsx'), 'utf8');
  assert.match(auditSource, /const renderExecutionLogs/);
  assert.match(auditSource, /productRows\.map/);
  assert.match(auditSource, /openedDays\[day\] \?\? day === today/);
  assert.match(auditSource, /编辑状态 \{log\.editStatus\}/);
  assert.match(auditSource, /开始提审/);
  assert.match(auditSource, /productRows\.map[\s\S]*>查审<\/Button>/);
  assert.doesNotMatch(auditSource, /rowSelection|查询审核状态|提审前类目诊断|微信草稿箱/);
});

test('the shared product library only exposes the cloud tab after checking access', () => {
  const cloudPage = readFileSync(new URL('../src/pages/product-library/ProductLibraryWorkspace.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(navigationSource, /key: 'cloudProducts'/);
  assert.match(cloudPage, /key: 'local', label: '本地商品'/);
  assert.match(cloudPage, /extensionApi\.productCatalog\.access/);
  assert.match(cloudPage, /access\.data === true[\s\S]*canReadCloud[\s\S]*source="cloud"/);
  assert.match(uploadDialogSource, /forceRefreshCache, source/);
});
