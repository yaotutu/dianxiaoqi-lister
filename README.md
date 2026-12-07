# Dianxiaoqi Lister（店小七上货插件）

店小七上货 Chrome Manifest V3 插件，聚焦淘宝/天猫商品采集、智能类目与属性补齐、批量上架微信小店，基于 WXT、React、TypeScript 和 Ant Design。

## Environment

项目统一使用 Node.js 22 和 npm 10。使用 nvm 时可直接执行：

```bash
nvm use
npm ci
```

`package-lock.json` 是依赖安装的唯一事实来源。日常开发和 CI 都应使用 `npm ci`，避免因为宽松版本范围产生不可复现的构建结果。

## Development

```bash
npm test
npm run compile
npm run build
```

提交或发布前可以运行完整验证：

```bash
npm run verify
```

日常联调的热重载和正式构建的加载方式见 [扩展加载与更新](docs/ai_guides/extension-reload.md)。真实 Chrome 主流程验收步骤见 [Chrome 回归清单](docs/chrome-regression-checklist.md)。

## 核心工作流

1. **商品采集**：通过共享工作标签页采集淘宝/天猫单品、批量链接或整店商品。
2. **本地商品**：集中管理已采集商品，支持多选批量上架、批量删除、跳过已上草稿（`force`）与强制刷新服务端缓存（`forceRefreshCache`）。
3. **上架记录**：追踪微信小店草稿箱记录、服务端类目转换流水，并执行手动提审与上架状态确认。
4. **草稿箱**：按店铺和状态筛选微信草稿，手动批量删除失效草稿。
5. **商品提审**：选择店铺后点击提审，后台提交符合条件的微信草稿，执行记录逐条展示提交结果和查审入口。
6. **店铺管理**：绑定多个微信小店账号（AppID / AppSecret）与店铺运费模板。
7. **设置**：配置 `dianxiaoqi-server` 服务地址、用户 ID 与 Bearer Token，管理全局多套上架模板。

## 服务端配置（`dianxiaoqi-server`）

- **默认公网服务端地址**：`http://47.94.52.234:12331`（公网端口 `12331` 转发至服务端本机 `3430` 端口）。
- **强制鉴权**：所有环境统一使用 Bearer Token 鉴权；安装扩展后，需在「设置 → 店小七服务端」填写管理员提供的用户 ID 和访问令牌。保存时会校验配对，日常请求只发送 Bearer Token。
- **本机开发联调**：如需连接本地启动的 `dianxiaoqi-server`，可在设置页将服务端地址临时切换为 `http://127.0.0.1:3430`。

## Release

现在已配置 **推送 `main` 即自动升版并发布**：

1. 日常改动直接提交并推送到 `main`（推送前先执行 `git pull --rebase` 同步上一次 CI 自动回写的版本号提交）。
2. GitHub Actions（[.github/workflows/build.yml](.github/workflows/build.yml)）会自动运行 `npm run compile` 与 `npm test`，通过后自动执行 patch 版本号 `+1`、重新打包 `output/chrome-mv3` 与 `.zip`、回写版本提交并创建 `v<version>` tag，最后自动发布到 GitHub Releases。
