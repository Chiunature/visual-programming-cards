import Capacitor
import CoreBluetooth
import UIKit

@objc(SparkBlePlugin)

public class SparkBlePlugin: CAPPlugin, CAPBridgedPlugin, CBCentralManagerDelegate, CBPeripheralDelegate {
    public let identifier = "SparkBlePlugin"
    public let jsName = "SparkBle"

    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "ping", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name:"getAuthorization",returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "requestAccess", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "startScan", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "checkService", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "connect", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "subscribe", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getState", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stopScan", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openSettings", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "write", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "useFallbackWrite", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "beginOta", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "writeOta", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "endOta", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "disconnect", returnType: CAPPluginReturnPromise)

    ]

    @objc func ping(_ call: CAPPluginCall) {
        call.resolve(["message": "iPhone 的 Swift 插件已响应"])
    }
    @objc func getAuthorization(_ call: CAPPluginCall) {
        call.resolve(["permission": permission])
    }

    private var permission: String {
        switch CBManager.authorization {
        case .notDetermined: return "notDetermined"
        case .allowedAlways: return "granted"
        case .denied: return "denied"
        case .restricted: return "restricted"
        @unknown default: return "unknown"
        }
    }

    // Release builds stay gated until the signed update and recovery paths pass hardware acceptance.
    #if DEBUG
    private let otaVersion = 1
    #else
    private let otaVersion = 0
    #endif
    private var ota: SparkOtaTransport?
    private var lastNotificationTime = -Double.infinity
    private var adapterState: [String: Any] {
        ["permission": permission, "permissionState": permission,
         "permissionsGranted": permission == "granted", "available": central?.state != .unsupported,
         "bluetoothEnabled": central?.state == .poweredOn, "requiresLocation": false,
         "locationEnabled": true, "scanning": activeScanID != nil,
         "connected": receiveCharacteristic != nil && !closing, "connectionId": connectionID ?? "",
         "deviceId": currentDevice?.identifier.uuidString ?? "", "disconnecting": closing,
         "otaTransportVersion": otaVersion, "otaActive": ota != nil]
    }

    @objc func getState(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            if self.central == nil && CBManager.authorization == .allowedAlways {
                self.central = CBCentralManager(delegate: self, queue: .main)
            }
            call.resolve(self.adapterState)
        }
    }

    @objc func openSettings(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            UIApplication.shared.open(URL(string: UIApplication.openSettingsURLString)!) { opened in
                if opened { call.resolve() } else { call.reject("无法打开设置") }
            }
        }
    }

    private var central: CBCentralManager?
    private var pendingAccess: CAPPluginCall?
    private var pendingScan: CAPPluginCall?
    private var activeScanID:String?
    private var observedNames: [UUID: [String: Any]] = [:]
    private var queuedConnection: (call: CAPPluginCall, id: String, device: CBPeripheral)?
    private var discoveredDevices: [UUID: CBPeripheral] = [:]

    @objc func requestAccess(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            if self.permission == "denied" || self.permission == "restricted" {
                call.resolve(self.adapterState)
                return
            }

            guard self.pendingAccess == nil else {
                call.reject("正在等待蓝牙授权")
                return
            }

            self.pendingAccess = call

            if let central = self.central {
                self.centralManagerDidUpdateState(central)
            } else {
                self.central = CBCentralManager(delegate: self, queue: .main)
            }
        }
    }

    public func centralManagerDidUpdateState(_ central: CBCentralManager) {

        if central.state != .poweredOn, let device = currentDevice {
            releaseProbe(device, message: "蓝牙状态已改变，请重新扫描")
        }

        notifyListeners("adapterState", data: adapterState)
        beginScanIfReady(central)

        guard let call = pendingAccess else { return }

        if [.unknown, .resetting].contains(central.state) { return }
        if CBManager.authorization != .notDetermined {
            pendingAccess = nil
            call.resolve(adapterState)
        } else if central.state == .unsupported || central.state == .poweredOff {
            pendingAccess = nil
            call.reject("蓝牙不可用，请在 iPad 设置中确认蓝牙已开启")
        }
    }

    @objc func startScan(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard CBManager.authorization == .allowedAlways else {
                call.reject("请先允许蓝牙权限")
                return
            }

            guard self.pendingScan == nil, self.central?.isScanning != true else {
                call.reject("正在扫描，请稍后再试")
                return
            }

            self.pendingScan = call

            if let central = self.central {
                self.beginScanIfReady(central)
            } else {
                self.central = CBCentralManager(delegate: self, queue: .main)
            }
        }
    }

    private func beginScanIfReady(_ central: CBCentralManager) {
        guard let call = pendingScan else { return }

        switch central.state {
        case .unknown, .resetting:
            return  // 等系统通过代理方法通知我们，再来检查

        case .poweredOn:
            pendingScan = nil

            let scanID = call.getString("scanId") ?? UUID().uuidString
            activeScanID = scanID

            discoveredDevices.removeAll()
            observedNames.removeAll()

            central.scanForPeripherals(withServices: nil)
            call.resolve(["scanning": true, "scanId": scanID])

            if call.getBool("managedScan") == true { return }
            DispatchQueue.main.asyncAfter(deadline: .now() + 8) {
                guard self.activeScanID == scanID else { return }

                let wasScanning = central.isScanning
                if wasScanning {
                    central.stopScan()
                }

                self.activeScanID = nil
                self.notifyListeners("scanStopped", data: [
                    "scanId": scanID,
                    "reason": wasScanning ? "finished" : "interrupted"
                ])
            }

        default:
            pendingScan = nil
            call.reject("蓝牙当前不可用，请检查 iPad 的蓝牙开关和 App 权限")
        }
    }

    @objc func stopScan(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.pendingScan?.reject("扫描已取消")
            self.pendingScan = nil
            if let id = self.activeScanID {
                self.central?.stopScan()
                self.activeScanID = nil
                self.notifyListeners("scanStopped", data: ["scanId": id, "reason": "stopped"])
            }
            call.resolve()
        }
    }

    public func centralManager(
        _ central: CBCentralManager,
        didDiscover peripheral: CBPeripheral,
        advertisementData: [String: Any],
        rssi RSSI: NSNumber
    ) {
        guard let scanID = activeScanID else { return }
        let id = peripheral.identifier
        let advertised = advertisementData[CBAdvertisementDataLocalNameKey] as? String
        let cached = peripheral.name ?? ""
        func clean(_ value: String) -> String {
            let prefix = value.prefix { $0 != "\0" }
            return String(prefix).components(separatedBy: .controlCharacters).joined()
                .trimmingCharacters(in: .whitespacesAndNewlines)
        }
        let raw = advertised ?? (observedNames[id]?["advertisedName"] as? String) ?? ""
        let broadcast = clean(raw), systemName = clean(cached)
        let source = !broadcast.isEmpty ? "advertisement" : systemName.isEmpty ? "unnamed" : "system-cache"
        let name = broadcast.isEmpty ? systemName : broadcast
        let metadata: [String: Any] = [
            "name": name, "advertisedName": raw, "cachedName": cached, "nameSource": source,
            "nameObservedAt": Date().timeIntervalSince1970 * 1000, "nameObservation": "scan"
        ]
        observedNames[id] = metadata
        discoveredDevices[id] = peripheral
        var row = metadata
        row["scanId"] = scanID
        row["deviceId"] = id.uuidString
        row["rssi"] = RSSI.intValue
        notifyListeners("scanResult", data: row)
    }

    private let robotService = CBUUID(string: "FFF0")
    private var currentDevice: CBPeripheral?
    private var pendingDiscovery: CAPPluginCall?

    private var connectionID: String?
    private var receiveCharacteristic: CBCharacteristic?
    private var writeCharacteristic: CBCharacteristic?
    private var pendingSubscription: CAPPluginCall?
    private var disconnectCalls: [CAPPluginCall] = []
    private var closing = false
    private var probeOnly = false
    private var pendingWrite: CAPPluginCall?
    private var writeData = Data()
    private var lastReleasedID: String?
    private var writeOffset = 0

    @objc func checkService(_ call: CAPPluginCall) {
        discover(call, connectionID: nil)
    }

    @objc func connect(_ call: CAPPluginCall) {
        guard let id = call.getString("connectionId"), !id.isEmpty,
              call.getString("profile") == "xiaobai" else {
            call.reject("请提供 connectionId 和 xiaobai profile")
            return
        }
        discover(call, connectionID: id)
    }

    private func discover(_ call: CAPPluginCall, connectionID: String?) {
        DispatchQueue.main.async {
            guard let central = self.central, central.state == .poweredOn else {
                call.reject("请开启蓝牙并重新扫描")
                return
            }
            guard let text = call.getString("deviceId"), let id = UUID(uuidString: text) else {
                call.reject("设备标识无效")
                return
            }
            var candidate = self.discoveredDevices[id]
            if candidate == nil && call.getBool("boundDevice") == true {
                candidate = central.retrievePeripherals(withIdentifiers: [id]).first
            }
            guard let device = candidate else { call.reject("找不到这台设备，请重新扫描"); return }
            if self.currentDevice != nil {
                guard let nextID = connectionID, self.ota == nil, self.queuedConnection == nil,
                      self.connectionID != nextID else {
                    call.reject("当前连接暂时不能切换")
                    return
                }
                self.queuedConnection = (call, nextID, device)
                self.closeCurrentConnection()
                DispatchQueue.main.asyncAfter(deadline: .now() + 5) {
                    if self.queuedConnection?.call === call { self.cancelQueued("等待旧设备断开超时") }
                }
                return
            }
            self.startConnection(call, connectionID: connectionID, device: device, central: central)
        }
    }

    private func cancelQueued(_ message: String) {
        queuedConnection?.call.reject(message)
        queuedConnection = nil
    }

    private func startConnection(_ call: CAPPluginCall, connectionID: String?, device: CBPeripheral, central: CBCentralManager) {
        self.probeOnly = call.getBool("probeOnly") ?? false
        self.connectionID = connectionID
        self.currentDevice = device
        self.pendingDiscovery = call
        device.delegate = self
        central.connect(device)

        DispatchQueue.main.asyncAfter(deadline: .now() + 10) {
            guard self.pendingDiscovery === call else { return }
            self.finishProbe(error: "连接或查找 FFF0 超时")
        }
    }

    // 系统确认已经连接，这时才开始向设备查询 FFF0。
    public func centralManager(_ central: CBCentralManager, didConnect device: CBPeripheral) {
        guard currentDevice === device, pendingDiscovery != nil else { return }
        device.discoverServices([robotService])
    }

    // 设备返回服务列表，把检查结果传回网页。
    public func peripheral(_ device: CBPeripheral, didDiscoverServices error: Error?) {
        guard currentDevice === device, pendingDiscovery != nil else { return }

        if let error = error {
            finishProbe(error: error.localizedDescription)
        } else if let service = device.services?.first(where: { $0.uuid == robotService }) {
            let ids = [CBUUID(string: "FFF1"), CBUUID(string: "FFF2")]
            device.discoverCharacteristics(ids, for: service)
        } else {
            finishProbe(error: "设备未提供 FFF0 服务")
        }
    }

    public func peripheral(
        _ device: CBPeripheral,
        didDiscoverCharacteristicsFor service: CBService,
        error: Error?
    ) {
        guard currentDevice === device, pendingDiscovery != nil, service.uuid == robotService else { return }

        if let error = error {
            finishProbe(error: error.localizedDescription)
            return
        }

        let characteristics = service.characteristics ?? []
        for item in characteristics {
            let p = item.properties
            print("[小白 BLE] \(item.uuid.uuidString) notify=\(p.contains(.notify)) indicate=\(p.contains(.indicate)) write=\(p.contains(.write)) writeWithoutResponse=\(p.contains(.writeWithoutResponse))")
        }

        let fff1 = characteristics.first { $0.uuid == CBUUID(string: "FFF1") }
        let fff2 = characteristics.first { $0.uuid == CBUUID(string: "FFF2") }

        guard let rx = fff1, rx.properties.contains(.notify) || rx.properties.contains(.indicate) else {
            finishProbe(error: "FFF1 缺失或不支持通知")
            return
        }

        func canWrite(_ item: CBCharacteristic?) -> Bool {
            guard let p = item?.properties else { return false }
            return p.contains(.write) || p.contains(.writeWithoutResponse)
        }

        guard canWrite(fff2) || canWrite(fff1) else {
            finishProbe(error: "FFF2 和 FFF1 都不支持写入")
            return
        }

        print("[小白 BLE] 特征检查通过，接收用 FFF1，写入用 \(canWrite(fff2) ? "FFF2" : "FFF1")")
        guard let id = connectionID, let call = pendingDiscovery else {
            finishProbe(error: nil)
            return
        }
        let tx = canWrite(fff2) ? fff2! : rx
        receiveCharacteristic = rx
        writeCharacteristic = tx
        pendingDiscovery = nil
        let properties: [String: Any] = [
            "notify": rx.properties.contains(.notify),
            "indicate": rx.properties.contains(.indicate),
            "write": tx.properties.contains(.write),
            "writeWithoutResponse": tx.properties.contains(.writeWithoutResponse),
            "fallbackWrite": tx !== rx && canWrite(rx),
            "writeCharacteristic": tx.uuid.uuidString
        ]
        var result: [String: Any] = ["deviceId": device.identifier.uuidString, "connectionId": id,
                      "properties": properties, "probeOnly": call.getBool("probeOnly") ?? false,
                      "otaTransportVersion": otaVersion]
        if let names = observedNames[device.identifier] {
            result.merge(names) { _, latest in latest }
            result["nameObservation"] = "last-scan"
        } else if let cached = device.name {
            result["name"] = cached
            result["cachedName"] = cached
            result["nameSource"] = "system-cache"
        }
        call.resolve(result)
    }

    @objc func subscribe(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard !self.closing, let id = self.connectionID, call.getString("connectionId") == id,
                  let device = self.currentDevice, let rx = self.receiveCharacteristic else {
                call.reject("连接不可用")
                return
            }
            guard self.pendingSubscription == nil else {
                call.reject("正在订阅")
                return
            }
            if rx.isNotifying {
                call.resolve(["subscribed": true])
                return
            }
            self.pendingSubscription = call
            device.setNotifyValue(true, for: rx)
            DispatchQueue.main.asyncAfter(deadline: .now() + 5) {
                guard self.pendingSubscription === call else { return }
                self.pendingSubscription = nil
                self.closing = true
                self.central?.cancelPeripheralConnection(device)
                call.reject("等待 FFF1 订阅确认超时")
            }
        }
    }

    public func peripheral(_ device: CBPeripheral, didUpdateNotificationStateFor item: CBCharacteristic,
                           error: Error?) {
        guard device === currentDevice, item === receiveCharacteristic, let call = pendingSubscription else { return }
        pendingSubscription = nil
        if !closing && error == nil && item.isNotifying {
            call.resolve(["subscribed": true])
        } else {
            call.reject(error?.localizedDescription ?? "通知订阅未开启")
        }
    }

    public func peripheral(_ device: CBPeripheral, didUpdateValueFor item: CBCharacteristic, error: Error?) {
        guard device === currentDevice, item === receiveCharacteristic, !closing,
              let id = connectionID, error == nil, let data = item.value else { return }
        lastNotificationTime = ProcessInfo.processInfo.systemUptime
        if let ota = ota {
            if let frame = ota.receive(data, at: lastNotificationTime) {
                notifyListeners("otaNotification", data: ["connectionId": id, "data": frame.base64EncodedString()])
            }
            return
        }
        notifyListeners("notification", data: ["connectionId": id, "data": data.base64EncodedString()])
    }

    @objc func beginOta(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard self.otaVersion == 1, let id = self.connectionID, call.getString("connectionId") == id,
                  !self.closing, self.receiveCharacteristic?.isNotifying == true,
                  self.pendingWrite == nil, self.ota == nil else {
                call.reject("当前连接无法开启升级通道")
                return
            }
            self.remoteUsed = false
            self.ota = SparkOtaTransport(readOnly: self.probeOnly, lastRx: self.lastNotificationTime)
            call.resolve(["chunkBytes": 20, "chunkIntervalMs": 40, "rxQuietMs": 40, "otaTransportVersion": self.otaVersion])
        }
    }

    @objc func endOta(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let id = self.connectionID, call.getString("connectionId") == id, self.ota != nil else {
                call.resolve()
                return
            }
            self.disconnect(call)
        }
    }

    @objc func useFallbackWrite(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let id = self.connectionID, call.getString("connectionId") == id,
                  !self.closing, self.ota == nil, self.pendingWrite == nil, let rx = self.receiveCharacteristic,
                  rx.properties.contains(.write) || rx.properties.contains(.writeWithoutResponse) else {
                call.reject("备用写入特征不可用")
                return
            }
            self.writeCharacteristic = rx
            call.resolve()
        }
    }

    @objc func write(_ call: CAPPluginCall) { enqueueWrite(call, isOta: false) }
    @objc func writeOta(_ call: CAPPluginCall) { enqueueWrite(call, isOta: true) }

    private func enqueueWrite(_ call: CAPPluginCall, isOta: Bool) {
        DispatchQueue.main.async {
            guard let id = self.connectionID, call.getString("connectionId") == id,
                  !self.closing, self.receiveCharacteristic?.isNotifying == true,
                  self.writeCharacteristic != nil else {
                call.reject("连接已关闭或尚未订阅")
                return
            }
            guard self.pendingWrite == nil else { call.reject("上一帧仍在写入"); return }
            guard isOta == (self.ota != nil) else { call.reject("当前连接的写入通道不匹配"); return }
            guard let encoded = call.getString("data"), encoded.utf8.count <= (isOta ? 236 : 64),
                  let bytes = Data(base64Encoded: encoded), (isOta ? self.ota?.prepare(Array(bytes)) == true : SparkBleFrame.valid(Array(bytes), probeOnly: self.probeOnly)),
                  isOta || bytes[4] != 0xc2 || bytes[6] != 0x61 || self.otaVersion == 1 else {
                call.reject("无效的小白协议帧")
                return
            }
            self.pendingWrite = call
            self.writeData = bytes
            self.writeOffset = 0
            self.writeChunk()
            DispatchQueue.main.asyncAfter(deadline: .now() + 2) {
                if self.pendingWrite === call { self.failWrite("蓝牙写入超时") }
            }
        }
    }

    private var remoteUsed = false
    private var releasePending = false
    private var releaseSubmitted = false
    private var waitingForCapacity = false
    private func writeChunk() {
        guard !closing, pendingWrite != nil, let device = currentDevice, let tx = writeCharacteristic else { return }
        let type: CBCharacteristicWriteType = tx.properties.contains(.write) ? .withResponse : .withoutResponse
        if type == .withoutResponse && !device.canSendWriteWithoutResponse {
            waitingForCapacity = true
            return
        }
        waitingForCapacity = false
        // Keep each robot UART fragment within a single short ATT write.
        if let ota = ota, let call = pendingWrite {
            let delay = ota.delay(at: ProcessInfo.processInfo.systemUptime)
            if delay > 0 {
                DispatchQueue.main.asyncAfter(deadline: .now() + delay) {
                    if self.pendingWrite === call { self.writeChunk() }
                }
                return
            }
        }
        let limit = min(20, device.maximumWriteValueLength(for: type))
        guard limit > 0 else { failWrite("无法取得蓝牙写入长度"); return }
        let end = min(writeOffset + limit, writeData.count)
        let chunk = writeData.subdata(in: writeOffset..<end)
        writeOffset = end
        if writeData[4] == 0xc1 { remoteUsed = true }
        if writeData[4] == 0xc2 && writeData[6] == 1 { remoteUsed = false }
        if end == writeData.count { ota?.markSubmitted() }
        device.writeValue(chunk, for: tx, type: type)
        if type == .withoutResponse { didSendChunk() }
    }

    private func didSendChunk() {
        guard !closing, let call = pendingWrite else { return }
        ota?.markWritten(at: ProcessInfo.processInfo.systemUptime)
        if writeOffset == writeData.count {
            pendingWrite = nil
            call.resolve()
        } else {
            DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(40)) {
                if self.pendingWrite === call { self.writeChunk() }
            }
        }
    }

    private func failWrite(_ message: String) {
        guard let device = currentDevice else { return }
        closing = true
        pendingWrite?.reject(message)
        pendingWrite = nil
        central?.cancelPeripheralConnection(device)
    }

    public func peripheral(_ device: CBPeripheral, didWriteValueFor item: CBCharacteristic, error: Error?) {
        guard device === currentDevice, item === writeCharacteristic else { return }
        if closing {
            if releaseSubmitted || error != nil { central?.cancelPeripheralConnection(device) }
            else if releasePending { releaseRemoteOrClose(device) }
            return
        }
        guard pendingWrite != nil else { return }
        if let error = error as NSError? {
            let detail = String(format: "帧=%02X 指令=%02X", writeData[4], writeData[6])
            let message = "写入失败 \(item.uuid) \(detail) 进度=\(writeOffset)/\(writeData.count) \(error.domain)(\(error.code)) \(error.localizedDescription)"
            print("[小白 BLE] \(message)")
            failWrite(message)
        }
        else { didSendChunk() }
    }

    public func peripheralIsReady(toSendWriteWithoutResponse device: CBPeripheral) {
        guard device === currentDevice else { return }
        if closing && releasePending && !releaseSubmitted { releaseRemoteOrClose(device) }
        else if waitingForCapacity { writeChunk() }
    }

    func interruptRemote() {
        if remoteUsed { suspendConnection() }
    }

    func suspendConnection() {
        cancelQueued("设备切换已取消")
        closeCurrentConnection()
    }

    private func closeCurrentConnection() {
        guard let device = currentDevice, !closing else { return }
        closing = true
        pendingDiscovery?.reject("连接已取消")
        pendingDiscovery = nil
        // Drain the outstanding acknowledgement before sending the release frame.
        let waitForWrite = pendingWrite != nil && writeOffset > 0
            && writeCharacteristic?.properties.contains(.write) == true
        let partialProgram = pendingWrite != nil && writeData[4] == 0xc4
        pendingWrite?.reject("连接正在断开")
        pendingWrite = nil
        guard remoteUsed, !partialProgram, !probeOnly, receiveCharacteristic?.isNotifying == true,
              let id = connectionID else {
            central?.cancelPeripheralConnection(device)
            return
        }
        releasePending = true
        DispatchQueue.main.asyncAfter(deadline: .now() + 1) {
            if self.connectionID == id && self.currentDevice === device && self.closing {
                self.central?.cancelPeripheralConnection(device)
            }
        }
        if !waitForWrite { releaseRemoteOrClose(device) }
    }

    private func releaseRemoteOrClose(_ device: CBPeripheral) {
        guard !releaseSubmitted, let tx = writeCharacteristic else { return }
        let type: CBCharacteristicWriteType = tx.properties.contains(.write) ? .withResponse : .withoutResponse
        if type == .withoutResponse && !device.canSendWriteWithoutResponse { return }
        releaseSubmitted = true
        device.writeValue(Data(SparkBleFrame.remoteRelease), for: tx, type: type)
        if type == .withoutResponse {
            let id = connectionID
            DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(40)) {
                if self.connectionID == id && self.releaseSubmitted { self.central?.cancelPeripheralConnection(device) }
            }
        }
    }

    @objc func disconnect(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            if let queued = self.queuedConnection, call.getString("connectionId") == queued.id {
                self.cancelQueued("设备切换已取消")
                call.resolve(["localReleased": true, "remoteDisconnectionConfirmed": false])
                return
            }
            if let requested = call.getString("connectionId"), requested == self.lastReleasedID,
               requested != self.connectionID {
                call.resolve(["localReleased": true, "remoteDisconnectionConfirmed": false])
                return
            }
            guard let id = self.connectionID, call.getString("connectionId") == id,
                  self.currentDevice != nil else {
                call.reject("找不到指定连接")
                return
            }
            self.disconnectCalls.append(call)
            self.closeCurrentConnection()
            DispatchQueue.main.asyncAfter(deadline: .now() + 5) {
                guard let index = self.disconnectCalls.firstIndex(where: { $0 === call }) else { return }
                self.disconnectCalls.remove(at: index)
                call.reject("仍在等待系统确认蓝牙已断开")
            }
        }
    }

    private func finishProbe(error: String?) {
        guard let call = pendingDiscovery, let device = currentDevice else { return }
        pendingDiscovery = nil
        closing = true
        central?.cancelPeripheralConnection(device)

        if let error = error {
            call.reject(error)
        } else {
            call.resolve(["deviceId": device.identifier.uuidString, "service": "FFF0"])
        }
    }

    private func releaseProbe(_ device: CBPeripheral, message: String) {
        guard currentDevice === device else { return }
        if let id = connectionID {
            lastReleasedID = id
            notifyListeners("disconnected", data: ["connectionId": id, "reason": message])
        }
        pendingWrite?.reject(message)
        pendingWrite = nil
        remoteUsed = false
        releasePending = false
        releaseSubmitted = false
        waitingForCapacity = false
        ota = nil
        lastNotificationTime = -Double.infinity
        writeData = Data()
        for call in disconnectCalls {
            call.resolve(["localReleased": true, "remoteDisconnectionConfirmed": false])
        }
        disconnectCalls.removeAll()
        connectionID = nil
        receiveCharacteristic = nil
        writeCharacteristic = nil
        pendingSubscription?.reject(message)
        pendingSubscription = nil
        closing = false
        device.delegate = nil
        currentDevice = nil
        pendingDiscovery?.reject(message)
        pendingDiscovery = nil
        if let next = queuedConnection {
            queuedConnection = nil
            if let central = central, central.state == .poweredOn {
                startConnection(next.call, connectionID: next.id, device: next.device, central: central)
            } else {
                next.call.reject("蓝牙不可用，设备切换已取消")
            }
        }
    }

    public func centralManager(
        _ central: CBCentralManager, didFailToConnect device: CBPeripheral, error: Error?
    ) {
        releaseProbe(device, message: error?.localizedDescription ?? "连接失败")
    }

    public func centralManager(
        _ central: CBCentralManager, didDisconnectPeripheral device: CBPeripheral, error: Error?
    ) {
        releaseProbe(device, message: error?.localizedDescription ?? "设备已断开")
    }
}
