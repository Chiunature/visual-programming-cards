# 科乐奇（KLQ2）编程接入

依据 `KLQ2_Host_APP_Codex_Handoff_V1.0_20261105.zip` 的 APP0.17/BOOT0.6 编程合同实现，未使用 main 分支的主控演示协议。

- 设备 ID 为 `keleqi`，显示名称“科乐奇”；作品与默认蓝牙设备按型号独立保存。
- 共享自由画布、开始头、拼接、循环、参数编辑、作品保存和执行按钮。25 个普通积木加开始头对应交接资料 26 项；本机只运行所选的一组程序，不增加硬件多线程假设。
- 表情枚举按固件 0～9；自定义点阵为 7 行 × 13 列，按列编码成26位十六进制字符串（bit0为顶部），默认全空。电机端口为 P1～P3；移动固定 P1+P2；两套功率独立且每次 RUN 从中档开始。
- 编译器只输出 `import klq`、白名单调用、整数 `range`、`while True`、`pass`；限制 16 KiB、8 层循环，保留源码行到积木 ID/路径映射。未加入语音和未定义的 Python 能力。
- Android 原生新增独立 `keleqi` profile：BLE FFF0 / FFF1通知 / FFF2写入。JS 按20字节、20毫秒发送 KLQ1 帧，CRC32及响应4字节状态码位置与黄金向量一致；不走小白 C2、SPP 或 Spark 上传。
- 连接后订阅通知，再 INFO / DL_ABI=2 / ECHO / 可用时 HOST_STATUS。BOOT模式及未知ABI禁止编程。整次下载预约，READY/UI就绪才 RUN；END或RUN应答不明不会盲重放。只读取真实主机状态判断完成和错误，并定位 PY_LINE。
- STOP等待当前完整帧后抢占；取消禁止继续DATA/END/RUN。半帧写失败将连接标为不可继续并断连。后台、退出编辑器及型号切换请求 STOP；若蓝牙已断或系统拒绝后台写入，不声称主机已停机。完整RAM程序在普通断链后仍可能自主运行，需重新连接或使用实体停止键。

蓝牙页的「固件更新」用于读取并更新科乐奇主机的系统应用固件。主机进入引导模式后通过蓝牙写入，重连后核对启动状态和版本。

`keleqi-firmware.js` 的 `RELEASES` 绑定固件负责人发布的主机固件。记录 `id`、`kind: 'host'`、`version`、`size` 和 `sha256`，原始主机 BIN 存为 `assets/keleqi-firmware/<sha256>.bin`。App 和构建都会核对长度和 SHA-256，升级器另对照硬件布局和设备身份。当前清单为空，实机更新需要取得正式主机 BIN 和版本校验清单。

升级前需确认程序和电机停止。恢复记录绑定原主机蓝牙地址和目标包。主机引导不能识别已提交镜像的哈希，断线后按当前模式区分只读启动检查与完整重传。

科乐奇设备卡当前使用矢量示意图。语音、遥控和搭建资料待接入。

测试：`node --test tests/keleqi-model.spec.cjs tests/keleqi-protocol.spec.cjs tests/keleqi-adapter-lifecycle.spec.cjs`；JDK已配置时 `node tests/keleqi-native.spec.cjs`；网页服务运行后 `node tests/keleqi-ui.spec.cjs`（可设 `KELEQI_UI_BASE`）。浏览器测试只模拟原生 BLE 边界，不能替代 Android 真机及电机/传感器联调。本轮不构建 APK、不安装、不提交 Git。
