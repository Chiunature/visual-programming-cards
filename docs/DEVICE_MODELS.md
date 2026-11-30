# 小白设备接入

应用启动时固定使用小白。蓝牙页用于搜索和连接具体的小白主机，默认连接目标和本地设备名称按硬件标识保存。

- `xiaobai-model.js` 定义小白的积木、参数、功能入口与执行配置。
- `device-context.js` 初始化固定的小白会话和旧数据迁移。
- `xiaobai-device-entry.js` 初始化蓝牙适配器，供编程、遥控与固件升级共用。
- `android-bluetooth.js` 通过 Capacitor 的 `SparkBle` 桥接名称连接原生 BLE 插件。小白现有的蓝牙广播、身份校验、C1/C2/C4 命令和 OTA 保持兼容。

## 本地数据

小白的作品、编辑中的作品和默认蓝牙设备分别保存在 `cardModel:xiaobai:projects:v1`、`cardModel:xiaobai:active:v1` 和 `cardModel:xiaobai:bluetooth:v1`。应用保留旧小白数据的迁移能力。此前其他型号的本地作品键仍保存在原位置。

运行 `npm run test:models` 验证固定入口、作品恢复与旧数据迁移，运行 `npm run test:android-ble` 验证小白原生蓝牙流程。
