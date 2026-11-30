# Drluck CodeLab

Drluck CodeLab 是小白机器人的积木编程应用。主页提供我的作品、遥控和搭建图册。编程编辑器支持多个程序组、循环和参数编辑，作品保存在当前浏览器或 Android 应用中。

## iOS 开发交接

[从 iOS 交接指南开始](docs/IOS_HANDOFF.md)。指南链接了共享编辑器、WebView 存储、蓝牙桥接、固件绑定和设备验收。当前仓库包含网页与 Android 基线，iOS 工程从此基线开始开发。

## 本地预览

使用 Node.js 22+ 安装依赖并构建网页。在项目根目录运行：

```powershell
npm ci
npm run build:web
python -m http.server 4173 --bind 127.0.0.1 --directory dist
```

访问 [主页](http://127.0.0.1:4173/) 或 [编辑器](http://127.0.0.1:4173/#editor)。小白的蓝牙控制在 Android 应用中使用。

## Android 和测试

[Android 构建与安装](ANDROID.md) · [小白接入与本地数据](docs/DEVICE_MODELS.md) · [搭建图册](docs/BUILDINGS.md) · [固件升级](docs/XIAOBAI_PY32_OTA.md)

运行 `npm test` 验证协议和执行逻辑。网页回归使用 Playwright 和 Microsoft Edge。回归前按交接文档从仓库根目录启动服务，使 `/` 和 `/dist/` 都可访问。现有回归包括 `npm run test:models`、`npm run test:ui`、`npm run test:transitions` 和 `npm run test:buildings`。`npm run test:android-ble` 验证原生帧和模拟蓝牙流程。
