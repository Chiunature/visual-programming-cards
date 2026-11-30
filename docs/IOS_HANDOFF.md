# Drluck CodeLab iOS 开发交接

基线日期为 2026-11-30。应用目前只提供「小白」产品。仓库包含可独立构建的离线网页和 Android 工程，iOS 工程、原生桥接、签名和真机验收由接手者完成。

| 任务 | 对应文档 |
| --- | --- |
| 构建网页、复用编辑器、保存和验收 | [编辑器与 WebView](EDITOR_IOS.md) |
| 蓝牙连接、控制帧、设备状态和 OTA | [iOS 蓝牙桥接](BLE_IOS.md) |
| 复现现有手机端和对照原生实现 | [Android 构建](../ANDROID.md) · [小白设备与数据](DEVICE_MODELS.md) |
| 维护内置搭建内容 | [搭建图册](BUILDINGS.md) · [使用指南](USAGE_GUIDES.md) |

## 拉取与验证

用 Node.js 22 或以上版本和 Python 3。在 macOS 或 Windows 克隆交接所在分支后，从仓库根目录运行这些命令。

```sh
git clone --branch feature/wedo-stream-v2 https://github.com/bans48528-cyber/visual-programming-cards.git
cd visual-programming-cards
npm ci
npm test
npm run build:web
python3 -m http.server 4173 --bind 127.0.0.1
```

Windows 如使用 `python` 安装入口，可用它替换 `python3`。在浏览器打开 [打包后的主页](http://127.0.0.1:4173/dist/#home) 或 [编辑器](http://127.0.0.1:4173/dist/#editor)。根目录服务也满足使用 `/` 和 `/dist/` 的两类现有浏览器测试。真实 BLE 在现有 Android App 中验证，网页可离线演示编辑器和图册。

## iOS 起步顺序

1. 从交接分支创建 iOS 开发分支。在 Mac 上用 Xcode 启动一个 Capacitor iOS 工程，`webDir` 沿用 `dist`。先复用应用主页、编辑器、作品存储和图册，确认首次安装后断网启动可用。
2. 接入小白原生蓝牙桥。当前 JS 入口按平台分流，iOS 目前会使用网页预览适配器。将原生能力分流、应用前后台状态和 Core Bluetooth 接入放在平台适配层，沿用 JS 编程执行、遥控、固件校验及帧编解码。
3. 在实体 iPhone/iPad 上测试扫描、授权、连接、断开、恢复，随后验证遥控和程序运行。测试松手、停止、切后台、蓝牙关闭和连接丢失时的动作释放。
4. 统一开发团队、Bundle Identifier、签名、设备型号和最低系统版本。完成原生桥与真机合格项后，再推进 OTA 和发布。初次激活权限、已拒绝权限、断电恢复和旧作品保存需要分别验收。

当前依赖锁定 Capacitor Core、CLI、Android 为 `8.5.2`，App 插件为 `8.1.1`。接手时将 iOS 平台包与 Core 对齐，执行 `npx cap add ios`，更新网页后执行 `npx cap sync ios`，然后通过 `npx cap open ios` 用 Xcode 打开。Capacitor 8 官方文档列出 Xcode 26 或以上及 iOS 15 或以上作为工具链与平台基线。产品发布面向的最低系统版本需由项目方确认。 [Capacitor iOS 文档](https://capacitorjs.com/docs/ios) · [Swift 本地插件](https://capacitorjs.com/docs/ios/custom-code)

## 固件与发布边界

当前 Android 固定发布映射为 `com.xiaobai.remote`、`1.3.4`、`versionCode 42`，内置签名固件为小白 PY32 `2.3.0`、布局 2。网页构建复用该发布校验和公开签名包，签名包、发布映射及历史记录都是构建输入。做 iOS 原型时沿用现有固件快照。正式接入 OTA 前，需定义 iOS 平台的发布身份与固件绑定，再用实机验收升级和恢复路径。

现有绑定入口为 [固件发布计划](../firmware-release-plan.json)、[实际内置映射](../assets/firmware/release.json) 和 [校验脚本](../scripts/check-firmware-release.cjs)。Android 发布身份从 Gradle 和 Capacitor 配置读取。iOS 如果采用不同 Bundle Identifier，注意共享配置中的 `appId` 与 Android 发布校验之间的约束。

仓库交付源码、依赖锁和运行所需的公开资源。安装包、生成的网页、回归截图、原始设备日志和个人签名材料使用各自的本地或团队发布渠道。Apple Developer 团队权限、测试硬件与固件来源由交接双方确认。

## 验收记录

- 网页构建和 JS 核心测试的复现命令见上方；iOS 环境、Xcode 签名、Core Bluetooth 行为和实体设备均需接手后验证。
- 部分早期 Android 浏览器用例仍沿用旧编辑器选择器或固件模拟，失败时需按当前开始积木和设备快照定位。单元测试、浏览器预览和 Android 源码编译各自覆盖不同层次。
- iOS 工作完成前应保留 Android 基线并运行小白单产品回归。验收至少覆盖建作品与重开、触屏拖放与后台保存、图册离线打开、蓝牙授权与重连、遥控清零、程序运行和停止。
