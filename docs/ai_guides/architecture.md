# 架构指南

> 改 `src/background/`、`src/shared/`、前端页面或任何 runtime IPC 时必读。

后台代码按以下层次组织：

1. `src/background/handlers.ts`：只负责 runtime 消息监听。
2. `src/background/router/`：负责 channel 注册、参数入口与分发。
3. `src/background/runtime-handlers/`：负责 IPC 参数适配和功能级入口。
4. `src/background/services/`：负责核心业务流程，例如淘宝/天猫商品采集、`dianxiaoqi-server` 远端类目与属性补齐、微信小店草稿创建、逐 SKU 对账与手动提审。
5. `src/background/store/`、`src/background/db/`、`src/background/wxshop/` 和 `src/background/activity-logs/`：负责持久化仓储与基础设施。

不要在 `handlers.ts` 中新增 switch 分支。新增功能时，应先在 `src/shared/runtime-channels.ts` 添加带类型的 channel，通过 `src/shared/extension-api.ts` 暴露，再在 `src/background/router/create-background-router.ts` 注册 runtime handler。

Runtime IPC 必须保持类型化。每个新增 channel 都必须添加到 `RuntimeChannels`，并显式声明 `args` 和 `result` 类型。前端代码应通过 `extensionApi` 调用 IPC，不要直接调用原始 `chrome.runtime.sendMessage`，已经由共享辅助方法封装的底层事件监听除外。

前端必须保持为意图表达层和结果渲染层。涉及业务数据的筛选、排序、聚合、派生状态、分页、权限判断、持久化写入和跨模块一致性规则时，应先抽象为共享类型和查询/命令参数，再由 background 的 router、runtime handler、service、domain 或 store 层统一执行。前端组件可以维护控件输入、弹窗开关、当前选中项等轻量 UI 状态，但不得在组件里对业务数据做权威重排、二次过滤、静默改写或维护另一套业务事实来源。页面拿到什么结构化数据就渲染什么；需要改变数据呈现时，应改变查询模型或后端领域模型，而不是在 UI 中临时补逻辑。

## 工作台导航

左侧导航的单一事实来源是 `src/components/workspace-navigation.tsx`。一级节点是可折叠分组，二级及更深层节点才是实际页面入口；`Layout.tsx` 只把树形配置转换为 Ant Design Menu，不承载业务页面。

「高级功能」是一个一级分组，退货通知等具体功能都是它的二级页面。功能之间只在左侧切换，右侧不出现功能标题或页内切换器。

右侧 `workspace-content` 只渲染当前模块，不再放置页面标题栏、导航按钮或全局状态标签。服务端与淘宝登录状态固定在侧边栏底部。新增页面时只追加导航节点和对应的渲染分支，不要把页面内容塞进导航配置。

## 存储与前端缓存

存储使用 `chrome.storage.local`，并通过版本化 migration 管理。持久化数据迁移放在 `src/background/store/migrations.ts`，变更持久化 schema 时同步提升 `src/background/store/core.ts` 中的 `CURRENT_STORAGE_VERSION`。不要在 UI 组件或无关 service 中静默改写已持久化的账号数据结构。

前端异步业务数据应使用 TanStack Query。Query key 放在 `src/query/` 下，页面 hook 在 mutation 后应通过失效或更新 query data 来刷新数据，不要在组件 state 中维护重复的业务数据副本。持久化业务状态仍以后端 background repository 为准；Query 只是前端缓存。

后台异步写入前端会缓存的数据后，必须通知前端刷新。前端 TanStack Query 缓存只有两条失效来源：前端主动 mutation 的 `invalidateQueries` 回调，以及后台 runtime event 驱动的 `refetch`。只要数据写入不经过前端 mutation（例如商品采集任务进度、内容脚本回填、批量上架异步状态更新），就必须通过 `chrome.runtime.sendMessage({ type: 'event', event, payload })` 发一个明确事件，并在 `extensionApi` 暴露对应的 `onXxx` 监听器，让消费该数据的页面 hook 失效或 refetch 对应 query。新增任何后台写入路径时，要确认这条写入在 UI 上能看到结果；如果 UI 看不到，说明缓存闭环没走完。不要只在存储层落库就认为任务完成。

Zustand 只用于轻量 UI 状态和用户偏好，例如选中的 tab、视图折叠状态或界面交互偏好。不要把店铺凭证、已采集商品或其它持久化业务数据放入 Zustand。

`wxt.config.ts` 中的 host permissions 应继续集中在 `HOST_PERMISSIONS`（微信小店 API、淘宝/天猫、淘宝图片 CDN 与默认 `dianxiaoqi-server` 入口），并用注释说明每个域名权限对应的用户功能；自定义团队服务端地址通过 `optional_host_permissions` 按需在设置页申请。
