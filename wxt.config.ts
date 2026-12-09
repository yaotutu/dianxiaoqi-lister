import { defineConfig } from 'wxt';
import packageJson from './package.json';
import { AI_SERVICE_SETUP_SUGGESTION } from './src/shared/settings';
import { WISHOP_SERVER_ORIGIN } from './src/shared/wishop-server';

const aiServiceUrl = new URL(AI_SERVICE_SETUP_SUGGESTION.baseUrl);
const wishopServerUrl = new URL(WISHOP_SERVER_ORIGIN);

/**
 * 「复制商品」业务域只需要这些 host 权限：
 *  - 微信小店 API：把采集到的淘宝商品生成微信小店草稿。
 *  - 淘宝/Tmall：商品详情页采集。
 *  - 淘宝图片 CDN：把商品图片从源地址代理上传到微信小店。
 *
 * 旧版还需要的订单/发货/退款相关 host 已经全部去掉。
 */
const HOST_PERMISSIONS = [
  'https://api.weixin.qq.com/*',
  'https://*.taobao.com/*',
  'https://*.tmall.com/*',
  'https://*.alicdn.com/*',
  'https://*.taobaocdn.com/*',
  'https://*.tbcdn.cn/*',
  // 默认店小七服务端（公网 47.94.52.234:12331），以及现有 AI 属性补齐服务。
  `${wishopServerUrl.protocol}//${wishopServerUrl.hostname}/*`,
  `${aiServiceUrl.protocol}//${aiServiceUrl.hostname}/*`,
];

const EXTENSION_PERMISSIONS = [
  'storage',
  'unlimitedStorage',
  'tabs',
  'scripting',
  'tabGroups',
  'alarms',
  'pageCapture',
];

function formatBuildTime(date = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

const BUILD_TIME = formatBuildTime();

// 固定 Chrome 解压加载时的扩展 ID。这里只包含公钥，私钥保存在仓库之外。
const CHROME_EXTENSION_PUBLIC_KEY =
  'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAtagyU/xH2CIrPhmDmer3nEiUNnYPKjeN2jzMk3fTjq4a12S2W9PeVVzN3//+E3ytoqLBk0/vy51lGnVUdqQs8JOefx7TkxBISzSft2HWnxliTefRshgD12AxewR9p2BcKXEeKG4Y0U/D9c91HLCjyuTgImzJgkg4IvhxQhgeUG5IOa8ctvH//owPXDsoSw/DjjMckpTt0Sbay6WIxTf5EIPEdD1L1hl2fQGFsUFT1OPakqMg9h7kNMjpA8slqIv/fHZZZKKsyuo50WWDKmj+7nQGWQGN+Ot3FwTLsNpxdRRoXIYCxtcTMM+VDaonf3MoNfpRjkSNDhttgNmdWRomXQIDAQAB';

// See https://wxt.dev/api/config.html
export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  outDir: 'output',
  vite: ({ command }) => ({
    // 扩展管理页从本地 Vite 服务加载 ES modules，普通网页不需要跨域访问。
    ...(command === 'serve' ? {
      server: { cors: { origin: /^chrome-extension:\/\/[a-p]{32}$/u } },
    } : {}),
    define: {
      __DIANXIAOQI_BUILD_TIME__: JSON.stringify(BUILD_TIME),
    },
    build: {
      sourcemap: false,
      // Ant Design based extension dashboards naturally include a larger UI
      // vendor bundle. Page-level lazy loading controls the real initial load;
      // this limit keeps WXT from warning on expected vendor chunk sizes.
      chunkSizeWarningLimit: 1000,
    },
  }),
  zip: {
    exclude: ['**/*.map'],
  },
  // 浏览器由用户自己打开；WXT 不接管窗口或浏览器资料目录。
  webExt: { disabled: true },
  dev: {
    // 监听地址和扩展连接地址保持一致，避免 localhost 解析到其他进程的 IPv6 端口。
    server: { host: '127.0.0.1', port: 19340, origin: 'http://127.0.0.1:19340', strictPort: true },
  },
  manifest: ({ browser }) => ({
    ...(browser === 'chrome' ? { key: CHROME_EXTENSION_PUBLIC_KEY } : {}),
    name: '店小七上货',
    description: '店小七上货：把淘宝/天猫商品采集并批量上架到微信小店',
    version: packageJson.version,
    permissions: EXTENSION_PERMISSIONS,
    host_permissions: HOST_PERMISSIONS,
    optional_host_permissions: ['http://*/*', 'https://*/*'],
    action: {
      default_title: '打开店小七上货',
      default_icon: { 16: 'icon/16.png', 32: 'icon/32.png' },
    },
  }),
});
