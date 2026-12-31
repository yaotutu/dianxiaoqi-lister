# 项目结构与模块组织

> 适用范围：改任何目录布局、新增入口、调整模块归属、决定一段数据存哪时必读。本文是 `AGENTS.md` 的项目结构展开说明。

本项目是一个基于 WXT、React、TypeScript 和 Ant Design 构建的 Chrome Manifest V3 插件（`dianxiaoqi-lister`），专注于淘宝/天猫商品采集并批量上架微信小店。

## 入口与页面

- `entrypoints/background.ts` 注册插件后台入口（Service Worker）。
- `entrypoints/dashboard/` 包含后台管理页面的 HTML 和 React 启动代码。
- `entrypoints/taobao.content.tsx` 注册淘宝/天猫页面的通用 content script，承载商品详情、店铺链接采集及安全验证识别。
- `entrypoints/taobao-product-collector-main-world.content.ts` 是运行在 main world 的商品详情采集脚本，只负责读取商品公开字段并过滤掉地址、手机号等隐私信号；它通过自定义事件与 content script 通信，**不直接调用后台 IPC**。
- `src/App.tsx`、`src/main.tsx` 和 `src/index.css` 提供应用外壳和全局样式。
- `src/components/` 放置通用 UI，例如全局布局 `Layout.tsx`、树形导航配置 `workspace-navigation.tsx` 与侧边栏服务端状态指示器 `WishopServerIndicator.tsx`。
- `src/pages/` 按业务域组织功能页面：
  - `product-collection/`：商品采集工作台（单品、批量链接）。
  - `shop-collection/`：整店商品链接采集（嵌入采集工作流）。
  - `product-library/`：本地商品库（含多选批量操作、批量删除与 `StoreDraftUploadDialog.tsx` 批量上架弹窗）。
  - `product-publishing/`：上架记录与服务端类目转换明细查看。
  - `draft-box/`：微信草稿筛选及失效草稿清理。
  - `product-audit/`：店铺级手动提审和执行记录。
  - `product-copy/`：手动提审与上架状态确认组件（`ManualPublication.tsx`）。
  - `store-management/`：多微信小店绑定与运费模板配置（`StoreFreightTemplateDialog.tsx`）。
  - `settings/`：服务端配置（`WishopServerSettingsCard.tsx`）与全局多套上架模板管理（`PublishingTemplatesCard.tsx`）。
  - `return-notifications/`：退货通知（「高级功能」分组下的二级页面）。

## 后台（background）

- `src/background/handlers.ts` 应保持为**很薄的 runtime 消息传输层**。新增 IPC 行为应通过 `src/background/router/`、`src/background/runtime-handlers/` 和 `src/background/services/` 实现。
- `src/background/services/` 放置核心业务编排（如 `wishop-category-client.ts` 对接独立后端 `dianxiaoqi-server`、商品采集、批量草稿生成、图片上传与逐 SKU 对账）。
- `src/background/wxshop/` 封装微信小店 API 调用与 access token 生命周期。
- `src/background/taobao-workspace/` 与 `src/background/taobao-login/` 负责共享淘宝工作标签页任务队列与登录状态检测。
- `src/background/ai/`、`src/background/logging/`、`src/background/errors/`、`src/background/activity-logs/` 负责基础设施与错误/诊断封装。

## Content Scripts

- `src/content/taobao/` 包含淘宝/天猫页面读取、自动化适配器、content runtime 和状态 UI。页面读取能力应按 `dom/`、`adapters/`、`runtime/` 和 UI 组件分层组织。

## 共享与状态

- `src/hooks/`、`src/contexts/` 和 `src/shared/` 放置可复用 hook、Provider、共享类型、错误、服务端地址规范（`wishop-server.ts`）和 IPC 辅助方法。
- `src/query/` 放置 TanStack Query 的 query client 和 query key 定义。
- `src/stores/` 放置 Zustand 轻量 UI 状态和用户偏好（例如当前选中的 tab、界面折叠状态）。
- `src/shared/runtime-channels.ts` 是 runtime IPC channel 参数和返回值类型的**唯一事实来源**。

## 静态资源

- `public/` 和 `assets/` 存放插件静态资源、内置类目索引数据和图标。

## 存储仓储（chrome.storage.local）

- `src/background/store/` 包含基于 `chrome.storage.local` 的存储仓储；`src/background/store.ts` 仅保留为兼容导出层，新的后台代码应**直接导入具体仓储**（如 `account-repository.ts`、`settings-repository.ts`、`product-copy-record-repository.ts`），不要走旧的聚合导出。
- 仓储 schema 见 `src/background/store/core.ts` 的 `StoreSchema`，版本号 `CURRENT_STORAGE_VERSION` 在同一文件，升级需同步改 `migrations.ts`。

## 持久化分层（必读）

后台持久化分两层，按数据特征选层，**不要混用**：

| 层 | 位置 | 适合放什么 | 不适合放什么 |
| --- | --- | --- | --- |
| 配置层 | `src/background/store/*.ts`（chrome.storage.local） | 账号配置、access token、`appSettings`（含 `wishopServer` 与全局 `publishingTemplates`）等**量小、整存整取**的配置 | 大批量记录、需要索引/范围查询的数据 |
| 索引层 | `src/background/db/extension-db.ts`（Dexie / IndexedDB） | 已采集商品（`productCopyRecords`）、已创建商品与发布流水（`productCopyCreatedProducts`、`productPublishingAttempts`）、账号默认设置（`productCopyDefaultSettings`）、微信类目规则缓存（`wxCategoryProductRules`）、`accounts` 等 | 频繁整块覆盖的简单偏好设置 |

判断依据：

- **体量较大、需要索引查询或按商品/时间检索**的持久化数据 → 放 `src/background/db/extension-db.ts` 的 Dexie 表里。
- **量小、整存整取**的配置类数据 → 放 `src/background/store/` 的具体仓储里。
- 新增 IndexedDB 表：在 `extension-db.ts` 里加 `Table` 定义和 schema version，不要另起 Dexie 实例。

> 注意：`src/background/store.ts` 已退化为兼容导出层，新代码不要往里加内容，直接用 `src/background/store/` 下的具体仓储。
