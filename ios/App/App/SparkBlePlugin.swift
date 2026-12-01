import Capacitor
import CoreBluetooth

@objc(SparkBlePlugin)

public class SparkBlePlugin:CAPPlugin,CAPBridgedPlugin,CBCentralManagerDelegate{
    public let identifier = "SparkBlePlugin"
    public let jsName = "SparkBle"
    
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "ping", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name:"getAuthorization",returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "requestAccess", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "startScan", returnType: CAPPluginReturnPromise)
        
    ]

    @objc func ping(_ call: CAPPluginCall) {
        call.resolve(["message": "iPhone 的 Swift 插件已响应"])
    }
    @objc func getAuthorization(_ call: CAPPluginCall) {
        let permission: String

        switch CBManager.authorization {
        case .notDetermined:
            permission = "notDetermined"
        case .allowedAlways:
            permission = "granted"
        case .denied:
            permission = "denied"
        case .restricted:
            permission = "restricted"
        @unknown default:
            permission = "unknown"
        }

        call.resolve(["permission": permission])
    }
    
    private var central: CBCentralManager?
    private var pendingAccess: CAPPluginCall?
    private var pendingScan: CAPPluginCall?
    private var activeScanID:String?

    @objc func requestAccess(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            if CBManager.authorization != .notDetermined {
                self.getAuthorization(call)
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
        
        beginScanIfReady(central)
        
        guard let call = pendingAccess else { return }

        if CBManager.authorization != .notDetermined {
            pendingAccess = nil
            getAuthorization(call)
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

            central.scanForPeripherals(withServices: nil)
            call.resolve(["scanning": true, "scanId": scanID])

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

    public func centralManager(
        _ central: CBCentralManager,
        didDiscover peripheral: CBPeripheral,
        advertisementData: [String: Any],
        rssi RSSI: NSNumber
    ) {
        let advertisedName = advertisementData[CBAdvertisementDataLocalNameKey] as? String
        let name = advertisedName ?? peripheral.name ?? "未命名设备"
        print("[小白 BLE] 发现 \(name) | 信号 \(RSSI) | ID \(peripheral.identifier)")

        guard let scanID = activeScanID else { return }

        notifyListeners("scanResult", data: [
            "scanId": scanID,
            "deviceId": peripheral.identifier.uuidString,
            "name": advertisedName ?? peripheral.name ?? "",
            "rssi": RSSI.intValue
        ])
    }
}
