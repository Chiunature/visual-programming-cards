# iOS 编辑器与 WebView 交接

## 直接复用的部分

当前应用仅面向小白。界面由原生 JavaScript、HTML 和 CSS 实现，Android 通过 Capacitor 加载同一套网页。当前依赖见 [package.json](../package.json) 和 [锁文件](../package-lock.json)。仓库现有 `android/` 工程，iOS 宿主及真机验证由接手方完成。

| 入口 | 职责 |
| --- | --- |
| [index.html](../index.html)、[home.js](../home.js)、[page-transitions.js](../page-transitions.js) | 脚本装载顺序、`#home`、`#editor`、`#bluetooth` 路由、作品、页面过渡与返回路径 |
| [xiaobai-model.js](../xiaobai-model.js)、[device-context.js](../device-context.js) | 小白积木目录、参数、图标、执行方式，以及固定的小白会话 |
| [canvas-workspace.js](../canvas-workspace.js) | 可序列化的画布文档、校验、旧暂存组恢复、插入、脱离和移动等纯数据操作 |
| [block-layout.js](../block-layout.js)、[free-canvas.js](../free-canvas.js)、[app.js](../app.js) | 积木尺寸和接口几何、触摸和布局、参数与撤销重做、生成运行快照 |
| [usage-guide.js](../usage-guide.js)、[companion-programs.json](../companion-programs.json)、[buildings.js](../buildings.js) | 图册、内置模型、配套程序和图文视频指南 |
| [platform.js](../platform.js)、[xiaobai-device-entry.js](../xiaobai-device-entry.js)、[android-bluetooth.js](../android-bluetooth.js) | 平台检测、生命周期和蓝牙入口。当前 iOS 会落入网页预览分支，接手时需要接入宿主适配 |

运行快照由 `CardEditor.getRunSnapshot()` 从画布生成。快照 `schemaVersion: 1` 包含执行组、启动顺序和积木参数，供执行模块使用。作品保存使用独立的画布文档格式。

## 构建与离线文件

在仓库根目录使用 Node.js 22+：

```sh
npm ci
npm run build:web
python3 -m http.server 4173 --bind 127.0.0.1 --directory dist
```

预览入口为 [主页](http://127.0.0.1:4173/#home) 和 [编辑器](http://127.0.0.1:4173/#editor)。Windows 可用 `python` 替换 `python3`。iOS 宿主应内置 `dist/`，它也是 [Capacitor 配置](../capacitor.config.json) 的 `webDir`。

- [build-web.cjs](../scripts/build-web.cjs) 先校验仓库固定的 App 与已签名固件映射，再重建 `dist/`，按清单复制共享页面、脚本、样式及 `assets/`，插入 Capacitor 核心运行库并给入口资源增加内容版本。更新代码应改源文件和相应构建清单，随后重新构建。
- [build-viewer.cjs](../scripts/build-viewer.cjs) 将 `viewer-source/` 组装成 `dist/viewer/`，调整子目录引用并给查看器资源加版本。[prepare-buildings.mjs](../scripts/prepare-buildings.mjs) 为内置模型生成含依赖的离线资源包。宿主需保留生成后的目录结构，搭建图使用同源 iframe，宿主和查看器以 `postMessage` 交换消息并校验来源及当前访问标记。
- `dist/`、`node_modules/`、安装包和测试产物都可重新生成。已有图片、积木、声音、指南、模型、查看器依赖和签名固件属于构建输入，以仓库中的版本为准。详见 [搭建图](BUILDINGS.md)、[使用指南](USAGE_GUIDES.md) 和 [固件升级](XIAOBAI_PY32_OTA.md)。

## 作品格式与恢复

- `cardModel:xiaobai:projects:v1` 是 JSON 作品列表，记录包含 `id`、`modelId`、`name`、`updated` 和 `state`。`cardModel:xiaobai:active:v1` 保存活动作品 ID。当前使用 WebView 的 `localStorage`。iOS 应保持固定的本地 origin 和持久化数据存储，升级或修改启动配置前应验证原作品仍可读取。浏览器、Android 与 iOS 不共享这份数据。
- `state` 的新格式为 `schemaVersion: 2`、`kind: "free-canvas"`。`groups[]` 保存组 ID、画布坐标 `x/y`、可为空的 `startId`、`items` 和可选的消息触发 `trigger: {type: "message", message: 1…6}`。每块积木保存 `uid`、积木目录 `id` 与 `params`，循环使用嵌套 `children`。`viewport: {x, y, scale}` 与 `selectedGroupId` 保存视图位置和选择。拖动或迁移时保留稳定 ID，执行期按 ID 定位高亮和错误块。
- [device-models.js](../device-models.js) 处理旧小白键和损坏数据。旧 `stagedGroups` 随自由画布文档读取恢复为普通分组。旧的非自由画布作品仍保存原始记录，主页会提示使用新版画布。内置配套程序先进入临时会话，只有用户另存时写入作品列表。
- iOS 若增加文件导入导出或云同步，可沿用 `state`，在生产导入和格式迁移前先以独立测试副本验证保存、清空、撤销重做和异常恢复。Android 作品跨端迁移需要单独设计导出和导入入口。

## WKWebView 接入检查

1. 使用有持久化数据存储的应用内 WKWebView 加载本地构建。检查相对 URL、脚本和模块、`dialog.showModal()`、Pointer Events 和指针捕获、`crypto.randomUUID()`、`crypto.subtle`、IndexedDB、WebGL、离线音效和视频在实际发布配置中可用。签名校验要在同一宿主配置上实测。保持查看器同源，外部页面在应用外打开。
2. 保留现有手势与命中计算。画布通过 Pointer Events 区分拖动、单指平移和双指缩放，按动画帧更新拖影与吸附。重算布局时确认安全区、横屏边缘、缩放后积木接口、参数定位及画布边缘自动平移。验证系统交互触发 `pointercancel` 时，拖影消失且原程序恢复。手机横屏与 iPad 尺寸分别测试，以真机表现确定状态栏、底部指示条和键盘的留白策略。
3. 为 iOS 接上原生生命周期和共享清理流程。[platform.js](../platform.js) 当前的保存、取消拖动、提交参数笔画和终止执行逻辑在 Android 分支内。进入后台或失活时，联动取消连接和执行相关任务，释放遥控，处理 OTA 状态，并保存已完成的画布编辑。保持多次回调安全，验证快速切回、来电和锁屏期间不会由旧回调恢复程序或覆盖作品。
4. 测量首次打开、长时间编程及图册反复进出。当前查看器按需创建，预加载只准备首个模型数据，退出后释放 iframe。检查 WebGL 内存和上下文释放、指南视频暂停、切页释放资源，以及后台返回后安全恢复界面。避免由宿主原生滚动与缩放手势接管画布内部输入。

## 回归与验收

从干净工作树安装依赖并构建后运行：

```sh
npm test
npm run test:canvas
node tests/device-models-ui.spec.cjs
node tests/editor-start-palette.spec.cjs
node tests/message-block-ui.spec.cjs
```

浏览器用例按各脚本选择运行浏览器，以上三个独立用例默认用 Microsoft Edge，并各自建立测试服务。部分图册、指南和页面过渡脚本使用 `http://127.0.0.1:4173/dist/`，运行这些脚本时可在仓库根目录运行 `python3 -m http.server 4173 --bind 127.0.0.1`，使 `/dist/` 指向生成目录。查看器用例还需要浏览器可用的 WebGL。存储专项使用 `node tests/free-canvas-storage.spec.cjs --ui` 可追加浏览器检查。

本次核对中，画布文档与运行控制的 25 项 Node 测试，以及作品保存、旧字段恢复和小白积木参数往返用例通过。浏览器检查适合验证共享引擎，iOS 还需用 iPhone 和 iPad 真机完成以下检查：

- 首次离线启动，只出现小白。新建作品，放置多个独立程序组，组装循环和消息积木，检查拖放、吸附和撤销重做。强制退出后重新打开，检查组坐标、缩放、参数和选中组。
- 在手机横屏和 iPad 操作积木栏横向滑动、双指缩放、长程序拖动，测试画布边缘、旋转或尺寸变化、后台打断拖放和参数弹窗。检查快速切换时不会误放置积木。
- 进入搭建图，翻页、拖动进度条、查看 3D 模型和步骤，退出后恢复到原图册。打开有配套程序的模型，暂时切到蓝牙页再返回，验证指南恢复和另存副本。
- 独立验证 BLE 权限、连接和断连、前后台与真机固件协同。桌面浏览器和模拟器用于界面验收，硬件行为以实测为准。
