import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

const root = resolve(import.meta.dirname, '..');
const source = (path: string) => readFileSync(resolve(root, path), 'utf8');

test('advanced features are a first-level navigation group whose children are standalone pages', () => {
  const navigation = source('src/components/workspace-navigation.tsx');
  const layout = source('src/components/Layout.tsx');
  const store = source('src/stores/dashboard-ui-preferences-store.ts');

  assert.match(navigation, /key: 'advancedFeatures',\s*label: '高级功能'/);
  assert.match(navigation, /key: 'returnNotifications', label: '退货通知'/);
  assert.doesNotMatch(navigation, /key: 'advancedFeatures', label: '高级功能', icon/);
  assert.match(layout, /activeModule === 'returnNotifications' && <ReturnNotificationsPage/);
  assert.match(store, /'returnNotifications'/);
  assert.doesNotMatch(store, /'advancedFeatures'/);
  assert.equal(existsSync(resolve(root, 'src/pages/advanced-features')), false);
});

test('return notifications page uses Layout 1 with instant master switch, per-channel cards, dirty save bar, and monitoring table', () => {
  const page = source('src/pages/return-notifications/ReturnNotificationsPage.tsx');
  const feature = source('src/pages/return-notifications/ReturnNotificationFeature.tsx');
  const css = source('src/index.css');

  assert.match(page, /<ReturnNotificationFeature scope=\{scope\}/);
  assert.doesNotMatch(page, /registry|switcher/);
  assert.match(feature, /export function ReturnNotificationFeature/);
  assert.doesNotMatch(feature, /registry|AdvancedFeatureContext|useReturnNotificationStatus/);
  assert.match(feature, /<PageHeader/);
  assert.match(feature, /label: '通知配置'/);
  assert.match(feature, /label: '运行监控'/);
  assert.match(feature, /aria-label="接收售后通知"/);
  assert.match(feature, /workspace-channel-card/);
  assert.match(feature, /workspace-choice-tile/);
  assert.match(feature, /workspace-save-bar/);
  assert.match(feature, /isDirty &&/);
  assert.match(feature, /<Card title="通知规则">/);
  assert.match(feature, /<Table<ReturnNotificationShop>/);
  assert.match(feature, /<Empty image=\{Empty\.PRESENTED_IMAGE_SIMPLE\}/);
  assert.doesNotMatch(feature, /<List|<Alert[^>]*message=/);
  assert.doesNotMatch(feature, /className="rn-/);
  assert.doesNotMatch(css, /advanced-feature/);
  assert.doesNotMatch(css, /\.rn-/);
  assert.match(
    source('src/pages/return-notifications/QQNotificationBinding.tsx'),
    /export function QQNotificationBinding/,
  );
});
