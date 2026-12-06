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

## Wishop 服务端配置

- **默认公网服务端地址**：`http://47.94.52.234:12331`（公网端口 `12331` 转发至服务端本机 `3430` 端口）。
- **强制鉴权**：所有环境统一使用 Bearer Token 鉴权；安装扩展后，需在「设置 → Wishop 服务端」填写管理员签发的访问令牌并测试连接。
- **本机开发联调**：如需连接本地启动的 `dianxiaoqi-server`，可在设置页将服务端地址临时切换为 `http://127.0.0.1:3430`。

## Release

```bash
npm run push
```

This validates and builds the extension locally, bumps the patch version with `npm version patch`, pushes the version commit and tag, then lets GitHub Actions build the zip package and publish a GitHub Release from the `v*` tag.
