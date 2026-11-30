# 小白 BLE 原生桥与 iOS 适配

当前分支包含小白的 Web 界面、应用层协议和 Android 原生蓝牙插件。iOS 端需新增 Capacitor 容器、Swift/CoreBluetooth 插件和平台接入。本页描述现有桥接接口及 iOS 开发验收项。

## 接入位置

- 复用 [`index.html`](../index.html) 的加载顺序、[`xiaobai-device-entry.js`](../xiaobai-device-entry.js) 的初始化和 [`android-bluetooth.js`](../android-bluetooth.js) 的设备选择、连接管理和固件核对。当前蓝牙工厂只在 `CardPlatform.isAndroid` 下进入原生分支，iOS 会走网页预览。建议新增明确的原生 BLE 能力判断，两端共用 JS 连接管理。
- [`platform.js`](../platform.js) 中的自动保存和后台收尾可共用；Android 返回键、最小化和 UI 类名保留为 Android 专用行为。iOS 适配页面顶部安全区和应用内返回。挂起收尾应保持幂等，覆盖页面切换、系统中断和退后台。
- Swift 插件向 JS 暴露 `SparkBle`，保持现有 `Capacitor.registerPlugin('SparkBle')` 调用兼容。参考 [Android 插件](../android/app/src/main/java/com/cardprogramming/app/SparkBlePlugin.java) 的可观察行为。iOS 注册方式见 [Capacitor v8 原生代码指南](https://capacitorjs.com/docs/ios/custom-code)。
- WebKit 容器内验证 `crypto.randomUUID()`、`crypto.subtle`、内置 JSON/OTA 文件的 `fetch`、二进制与 Base64 往返。调试注入的 mock 和权限模拟只用于测试。

## JS 与原生接口

请求参数和事件名沿用现有契约。除扫描和适配器状态外，连接相关操作都携带 JS 生成的 `connectionId`。二进制字段 `data` 为 Base64。

| 方法 | 参数与行为 |
| --- | --- |
| `getState()` / `requestAccess()` | 返回 `available`、`permissionsGranted`、`permissionState`、`bluetoothEnabled`、`requiresLocation`、`locationEnabled`、`scanning`、`connected`、`connectionId`、`deviceId`、`otaTransportVersion`、`otaActive` 与 `disconnecting`。iOS BLE 将 `requiresLocation` 设为 `false`，权限拒绝状态用 `denied`。 |
| `openSettings({target})` | iOS 通过公开的应用设置入口处理权限；蓝牙关闭时引导用户手动打开系统蓝牙。处理 `app`、`bluetooth`、`location` 三种现有调用，定位入口在 iOS 隐藏。 |
| `startScan({scanId, includeUnnamed?})` / `stopScan()` | 扫描结果带 `scanId`、`deviceId`、`rssi` 和名称字段。取消或超时发 `scanStopped`。保留 OTA 的无名设备发现。 |
| `connect({deviceId, connectionId, profile, boundDevice?, probeOnly?})` | `profile` 为 `xiaobai`。完成服务和特征发现才返回两个 ID、`probeOnly`、`otaTransportVersion` 及 `properties`。能力字段为 `notify`、`indicate`、`write`、`writeWithoutResponse`、`fallbackWrite`、`writeCharacteristic`。 |
| `subscribe({connectionId})` | iOS 使用 `setNotifyValue`，等通知订阅结果确认后才允许写入。 |
| `write({connectionId, data})` | 执行 C1/C2/C4 校验、串行发送及必要分片。写入 Promise 成功表示本地传输阶段完成；硬件结果由协议反馈判定。 |
| `useFallbackWrite({connectionId})` | 仅在可用时切换到 FFF1 写入。JS 在初始状态探测失败时调用；OTA 期间禁止切换。 |
| `disconnect({connectionId})` | 回收指定连接。Android 返回 `{localReleased: true, remoteDisconnectionConfirmed: false}`。旧 ID 的清理不能关闭当前连接，也不能视为设备已物理停止。 |
| `beginOta({connectionId})` / `writeOta({connectionId, data})` / `endOta({connectionId})` | 独占升级传输并隔离普通写入。Android 开启时返回 `chunkBytes`、`chunkIntervalMs`、`rxQuietMs`、`otaTransportVersion`；退出关闭该连接，回到普通控制需新连接。 |

事件为 `adapterState`（状态字段）、`scanResult`（扫描行）、`scanStopped`（`{scanId, reason}`）、`notification` / `otaNotification`（`{connectionId, data}`）和 `disconnected`（`{connectionId, reason}`）。自然结束扫描用 `reason: 'finished'`。名称字段可包含 `name`、`advertisedName`、`cachedName`、`nameSource`、`nameObservedAt`、`nameObservation`。名称来源用广播名优先、系统缓存名其次、未命名最后的规则，运行时以相同设备 ID 合并。详见 [JS 适配器](../android-bluetooth.js) 和 [设备名称偏好](../xiaobai-device-preferences.js)。

## CoreBluetooth 实施

1. 使用 `CBCentralManager` 的授权和可用状态驱动扫描。为 `Info.plist` 提供清楚的 `NSBluetoothAlwaysUsageDescription`，例如「用于连接小白机器人，运行积木程序和遥控」。处理蓝牙关闭、拒绝与受限制的状态。应用设置使用公开入口。 [Apple 权限说明](https://developer.apple.com/documentation/bundleresources/information-property-list/nsbluetoothalwaysusagedescription) · [设置入口](https://developer.apple.com/documentation/uikit/uiapplication/opensettingsurlstring)
2. 发现服务 FFF0，订阅 FFF1 的 Notify 或 Indicate，优先 FFF2 写入，必要时使用支持写入的 FFF1。兼容设备可能未在广播中列出服务 UUID，扫描阶段保留发现该类设备的能力。普通连接在订阅后完成 C2 状态探测再视为可用。 [设备连接顺序](../android-bluetooth.js) · [CBPeripheral 指南](https://developer.apple.com/documentation/corebluetooth/cbperipheral)
3. iOS 用 `CBPeripheral.identifier.uuidString` 作本机连接标识。对已绑定的目标可用 `retrievePeripherals(withIdentifiers:)`，查询不到时重新扫描。跨平台、App/Boot 切换和重新发现时，以实际读到的 UID 和固件证明绑定硬件，设备名称及缓存只用于辅助查找。 [CoreBluetooth 连接标识](https://developer.apple.com/documentation/corebluetooth/cbpeer/identifier) · [按标识取回外设](https://developer.apple.com/documentation/corebluetooth/cbcentralmanager/retrieveperipherals%28withidentifiers%3A%29)
4. 在同一队列串行维护扫描、发现、订阅、写入和断开。新连接使用新 `connectionId`，回调同时核对对应外设、连接阶段和操作代次。测试同一外设快速重连，确保迟到的发现、写入、通知及断开回调不会完成新请求。连接未就绪、蓝牙关闭或退后台时取消旧任务并结束设备会话。
5. 用 `maximumWriteValueLength(for:)` 取得对应写类型的写入字节上限。优先 `.withResponse`，按写完成回调推进。兼容 `.withoutResponse` 时用 `canSendWriteWithoutResponse` 与 `peripheralIsReady(toSendWriteWithoutResponse:)` 处理背压，同时保留协议节拍。普通控制和 C4 可分片项的规格可从 Android 校验器及向量测试移植，Android MTU 假设不直接用于 iOS。 [写入长度](https://developer.apple.com/documentation/corebluetooth/cbperipheral/maximumwritevaluelength%28for%3A%29) · [写入背压](https://developer.apple.com/documentation/corebluetooth/cbperipheral/cansendwritewithoutresponse)
6. 维持原有停机链路：退出编程停止 JS 执行与心跳，结束遥控尝试发送 C1 全释放帧；后台或断开后清理连接。保持发送中的 C4 分片和 OTA 在失去连接时立即终止。后台可能来不及完成最后一次写入，真机测试还需核对主控自身的失联停止行为。

## 程序与升级边界

- [`xiaobai-protocol.js`](../xiaobai-protocol.js) 维护普通帧收发、写入队列和编程心跳；[`remote-control.js`](../remote-control.js) 构造 C1 遥控帧；[`xiaobai-multi-protocol.js`](../xiaobai-multi-protocol.js) 与 [`xiaobai-multi-runner.js`](../xiaobai-multi-runner.js) 保留多组执行协议和命令关联。移植桥时可沿用 [`RemoteFrame.java`](../android/app/src/main/java/com/cardprogramming/app/RemoteFrame.java)、[`ProgramFrame.java`](../android/app/src/main/java/com/cardprogramming/app/ProgramFrame.java) 和 [`MultiProgramFrame.java`](../android/app/src/main/java/com/cardprogramming/app/MultiProgramFrame.java) 的长度、校验和分片约束。
- `probeOnly` 是本次连接的固定权限。普通探测只放行 C2 `0x04`、`0x56`、`0x60` 读请求；探测 Boot 时只放行 XBOT `INFO` 和 `GET_UID`。探测完毕关闭旧连接，再建立新的连接开展允许的操作。原生也需校验，不能仅依赖 JS 页面限制。 [只读校验](../android/app/src/main/java/com/cardprogramming/app/OtaProbeGate.java) · [OTA 传输实现](../android/app/src/main/java/com/cardprogramming/app/OtaTransport.java)
- OTA 端保留现有 20 字节分片、40 毫秒发送间隔及 40 毫秒接收静默限制，且单次写入不能超过对应写类型的上限。原生负责有界重组、CRC 校验及请求编号和指令匹配，只有匹配的完整帧才通过 `otaNotification` 回报。独占期间普通命令、心跳和遥控释放帧都不得进入 Boot。
- [`xiaobai-firmware.js`](../xiaobai-firmware.js)、[`xiaobai-ota.js`](../xiaobai-ota.js) 与 [`xiaobai-ota-protocol.js`](../xiaobai-ota-protocol.js) 负责固件状态、用户确认、签名包验证和升级后启动确认。恢复使用同一主机身份及固定签名包，已写入但未确认时只检查启动状态。iOS 完成 OTA 真机测试前保持升级能力未启用，保留固件核对门控。 [固件说明](XIAOBAI_PY32_OTA.md)

## 交接验收

| 阶段 | 验收 |
| --- | --- |
| iPhone / iPad 容器 | 冷启动、离线打开工程、编辑和恢复作品、图册和使用指南、横竖屏和安全区。 |
| BLE 连接与错误 | 首次授权、拒绝后恢复、关闭蓝牙、无广播服务 UUID、重名设备、FFF1 可写回退、订阅/连接超时、重复连接、后台及前台恢复。 |
| 遥控与编程 | C1 按下/保持/松开，编程模式切换、C2 顺序和取消、C4 多组分片及设备反馈，快速断开重连后旧帧被丢弃。 |
| OTA | 先验证只读探测和错误目标隔离，再在约定测试主机验证签名包、升级独占、断连/退后台取消、原设备恢复及升级后确认。 |

可复用 [Android 蓝牙桥 mock](../tests/mock-android.cjs) 和 [浏览器连接测试](../tests/android-bluetooth.spec.cjs) 的事件契约，按 [C2 帧](../tests/xiaobai-native-frames.spec.cjs)、[C4 分片](../tests/xiaobai-multi-native.spec.cjs)、[原生连接回收](../tests/android-gatt-recovery.spec.cjs)、[OTA 只读探测](../tests/xiaobai-ota-probe-native.spec.cjs) 和 [OTA 会话](../tests/xiaobai-ota-session.spec.cjs) 的用例补 Swift 测试。现有测试的通过结果只覆盖相应网页和 Android 路径，iOS 蓝牙需连接真实小白验收。
