import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

const root = resolve(import.meta.dirname, '..');

function source(path) {
  return readFileSync(resolve(root, path), 'utf8');
}

test('Taobao content entrypoint is named for shared Taobao workflows', () => {
  assert.equal(existsSync(resolve(root, 'entrypoints/taobao.content.tsx')), true);
  assert.equal(existsSync(resolve(root, 'entrypoints/taobao-shipping.content.tsx')), false);
  assert.match(source('entrypoints/taobao.content.tsx'), /defineContentScript\(/);
});

test('product collection, library, publishing records, and settings form a single clean pipeline', () => {
  const layout = source('src/components/Layout.tsx');
  const navigation = source('src/components/workspace-navigation.tsx');
  const preferences = source('src/stores/dashboard-ui-preferences-store.ts');
  const collectionPage = source('src/pages/product-collection/ProductCollectionPage.tsx');
  const libraryPage = source('src/pages/product-library/ProductLibraryPage.tsx');
  const publishingPage = source('src/pages/product-publishing/ProductPublishingPage.tsx');

  const publishingCenter = source('src/pages/publishing-center/PublishingCenterPage.tsx');

  // 旧版 4 步发品向导已经下线，全部上架统一通过本地商品工作台 + 店小七服务端完成。
  assert.equal(existsSync(resolve(root, 'src/pages/product-copy/ProductCopyPage.tsx')), false);
  assert.doesNotMatch(layout, /ProductCopyPage/);
  assert.match(layout, /<WishopServerIndicator/);
  assert.match(layout, /<TaobaoLoginIndicator \/>/);
  assert.match(layout, /workspace-sidebar-footer/);
  assert.doesNotMatch(layout, /AntLayout\.Header|workspace-header/);
  assert.doesNotMatch(layout, /目标店铺/);
  assert.match(navigation, /label: '核心上货流'/);
  assert.match(navigation, /key: 'productCollection', label: '商品采集'/);
  assert.match(navigation, /key: 'productLibrary', label: '商品库'/);
  assert.match(navigation, /key: 'productPublishing', label: '上货中心'/);
  assert.match(layout, /<ProductCollectionPage/);
  assert.match(layout, /<ProductLibraryWorkspace/);
  assert.match(layout, /<PublishingCenterPage/);
  assert.match(publishingCenter, /<ProductPublishingPage/);
  assert.match(preferences, /activeModule: 'productCollection'/);

  // 采集页同时承接单链接即时采集和批量队列采集；本地商品支持批量上传和删除；上架记录专心看流水与提审。
  assert.match(collectionPage, /单链接即时采集/);
  assert.match(collectionPage, /批量队列采集/);
  assert.match(libraryPage, /批量上传草稿箱/);
  assert.match(libraryPage, /extensionApi\.productCopy\.remove/);
  assert.match(publishingPage, /<ManualPublication/);
  assert.doesNotMatch(publishingPage, /ProductCopyPage/);

  // product-copy-only build 已经删了 commonFunctions / ProductAuditPage。
  assert.equal(existsSync(resolve(root, 'src/pages/common-functions/ProductAuditPage.tsx')), false);
  assert.doesNotMatch(layout, /commonFunctions/);
});

test('product audit task config does not carry account-local failure policy', () => {
  const types = source('src/shared/types.ts');
  const configBlock = types.match(/export interface ProductAuditTaskConfig \{[\s\S]*?\n\}/)?.[0] || '';

  assert.doesNotMatch(configBlock, /defaultFailureAction/);
  assert.match(types, /export interface ProductAuditFailurePolicy/);
});

test('product detail collection adapter is decomposed behind a small public API', () => {
  const adapter = source('src/content/taobao/adapters/product-detail-collection-adapter.ts');

  assert.match(adapter, /export function detectTaobaoProductDetailPage/);
  assert.match(adapter, /export function readTaobaoProductSnapshot/);
  assert.match(adapter, /export function readTaobaoProductSnapshotFromDocument/);
  assert.match(adapter, /export function isTaobaoProductSnapshotUseful/);
  assert.match(adapter, /function readProductTitle/);
  assert.match(adapter, /function readPriceRangeText/);
  assert.match(adapter, /function readProductImages/);
  assert.match(adapter, /function readSkuGroups/);
  assert.match(adapter, /function readSkuMatrix/);
  assert.match(adapter, /export function readSkuMatrixFromText/);
});

test('Taobao task services cannot navigate tabs outside the shared work-page queue', () => {
  for (const file of [
    'src/background/services/product-copy-session-service.ts',
    'src/background/services/product-copy-batch-service.ts',
    'src/background/services/shop-collection-service.ts',
    'src/background/taobao-login/taobao-login-service.ts',
  ]) {
    assert.doesNotMatch(source(file), /chrome\.tabs\.(?:create|update)\s*\(/u,
      `shared-taobao-work-page: ${file} must delegate navigation to work-tab-service.ts`);
  }
});
