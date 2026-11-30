# Drluck CodeLab Android

Android 应用通过 Capacitor 复用网页编辑器，当前产品为小白。应用 ID 为 `com.xiaobai.remote`，最低 Android 版本为 7.0（API 24）。

## 构建

准备 Node.js 22+、JDK 21、Android SDK Platform 36、Build Tools 35.0.0 和 Platform Tools。Gradle 由项目 wrapper 管理。

```powershell
npm ci
npm run android:build
```

已有本机工具链时，也可运行 `powershell -ExecutionPolicy Bypass -File scripts/android.ps1`。构建先验证固定的签名小白固件，生成 `dist/`，再同步到 Android 并编译。APK 与校验值输出到 `artifacts/`。网页预览只需运行 `npm run build:web`。

## 安装与验证

在 Android 文件管理器打开 APK 并完成系统安装。覆盖安装需沿用应用 ID 和签名，作品保存在应用的 WebView 数据中。

- `npm run test:android-ble` 覆盖帧校验、连接、程序运行及停止。浏览器中的原生桥测试使用模拟蓝牙。
- `npm run test:ota` 验证小白 OTA。
- 实机验收请使用支持当前小白协议的主控，检查 BLE 权限、连接、编程、遥控及断连处理。

[小白接入与本地数据](docs/DEVICE_MODELS.md) · [固件升级](docs/XIAOBAI_PY32_OTA.md)
