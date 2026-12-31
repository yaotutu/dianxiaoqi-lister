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

test('return notifications page renders content only, without titles or in-page feature switching', () => {
  const page = source('src/pages/return-notifications/ReturnNotificationsPage.tsx');
  const feature = source('src/pages/return-notifications/ReturnNotificationFeature.tsx');
  const css = source('src/index.css');

  assert.match(page, /<ReturnNotificationFeature scope=\{scope\}/);
  assert.doesNotMatch(page, /Typography\.Title|registry|switcher/);
  assert.match(feature, /export function ReturnNotificationFeature/);
  assert.doesNotMatch(feature, /registry|AdvancedFeatureContext|useReturnNotificationStatus/);
  assert.match(feature, /<Form<NotificationFormValues>/);
  assert.match(feature, /componentDisabled=\{fieldsDisabled\}/);
  assert.match(feature, /通知已关闭，以下配置暂不生效/);
  assert.match(feature, /<Row gutter=\{\[16, 16\]\}>/);
  assert.match(feature, /<Col xs=\{24\} xl=\{16\}>/);
  assert.match(feature, /<Col xs=\{24\} xl=\{8\}>/);
  assert.match(feature, /<Card size="small" title="通知类型"/);
  assert.match(feature, /<Card size="small" title="监控店铺"/);
  assert.match(feature, /<Card size="small" title="推送渠道"/);
  assert.match(feature, /<Checkbox\.Group options=/);
  assert.match(feature, /<Badge status=\{enabled \? 'success' : 'default'\} \/>/);
  assert.match(feature, /保存设置后停止查询和推送/);
  assert.match(feature, /disabled=\{!enabled \|\| needsQQBinding\}/);
  assert.match(feature, /disabled=\{enabled && needsQQBinding\}/);
  assert.match(feature, /separator=\{<Divider style=\{\{ margin: 0 \}\} \/>\}/);
  assert.match(feature, /<Empty image=\{Empty\.PRESENTED_IMAGE_SIMPLE\}/);
  assert.doesNotMatch(feature, /<List|<Alert[^>]*message=/);
  assert.match(feature, /function OptionLabel/);
  assert.match(feature, /运行状态/);
  assert.match(feature, /function ShopStatusItem/);
  assert.match(feature, /<Tag color=\{color\}>/);
  assert.doesNotMatch(feature, /className="rn-/);
  assert.doesNotMatch(css, /advanced-feature/);
  assert.doesNotMatch(css, /\.rn-/);
  assert.match(
    source('src/pages/return-notifications/QQNotificationBinding.tsx'),
    /export function QQNotificationBinding/,
  );
});
