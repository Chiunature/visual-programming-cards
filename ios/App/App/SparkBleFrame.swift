enum SparkBleFrame {
    static let remoteRelease: [UInt8] = [0x5a,0x97,0x98,0x0a,0xc1] + Array(repeating: 0, count: 10) + [0x54,0xa5]

    // The bundled 2.3 firmware uses C1 remote, C2 control and C4 v2 stream requests.
    static func valid(_ b: [UInt8], probeOnly: Bool) -> Bool {
        guard (7...47).contains(b.count), b.starts(with: [0x5a, 0x97, 0x98]),
              Int(b[3]) == b.count - 7, b.last == 0xa5,
              b.dropLast(2).reduce(UInt8(0), &+) == b[b.count - 2] else { return false }
        switch b[4] {
        case 0xc1:
            return !probeOnly && b.count == 17 && b[5..<15].allSatisfy { $0 <= 1 }
                && b[5..<9].filter { $0 == 1 }.count <= 1
        case 0xc2:
            guard b.count == 17 else { return false }
            let op = b[6]
            func zero(_ start: Int) -> Bool { b[start..<15].allSatisfy { $0 == 0 } }
            if probeOnly && ![0x04, 0x56, 0x60].contains(op) { return false }
            switch op {
            case 1: return b[5] == 0 && zero(11)
            case 4: return zero(7)
            case 2, 3, 5: return b[5] == 0 && zero(7)
            default: break
            }
            guard b[5] != 0 else { return false }
            let hasID = b[7..<11].contains { $0 != 0 }
            switch op {
            case 0x10: return zero(13)
            case 0x20: return zero(12)
            case 0x11: return zero(9)
            case 0x30: return zero(10)
            case 0x32: return (1...5).contains(b[7]) && zero(8)
            case 0x34: return (1...4).contains(b[7]) && zero(8)
            case 0x12,0x13,0x21,0x23,0x40,0x41,0x50,0x51: return zero(8)
            case 0x22,0x31,0x33,0x42: return zero(7)
            case 0x43: return b[8] <= 2 && (b[8] != 2 || zero(13))
            case 0x52,0x54: return hasID && zero(11)
            case 0x53: return hasID && (1...10).contains(b[11]) && b[12] <= 1 && zero(13)
            case 0x55: return hasID && (1...10).contains(b[11]) && zero(12)
            case 0x56: return b[7] <= 1 && zero(8)
            case 0x57: return hasID && b[11] <= 1 && zero(12)
            case 0x61: return zero(7)
            case 0x60: return b[7] < 12 && zero(8)
            default: return false
            }
        case 0xc4:
            guard !probeOnly, b.count >= 23, b[5] == 2,
                  b[9..<13].contains(where: { $0 != 0 }),
                  b[13..<17].contains(where: { $0 != 0 }) else { return false }
            let args = Array(b[21..<(b.count-2)])
            let op = b[8], script = (1...4).contains(b[7])
            let task = b[17..<21].contains { $0 != 0 }
            let session = b[7] == 0 && op == 0 && !task
            switch b[6] {
            case 5,6,16,17: return script && op == 0 && task && args.isEmpty
            case 7,8,9: return session && args.isEmpty
            case 18: return session && args.count == 1 && args[0] <= 15
            case 10:
                guard args.count == 1, (1...8).contains(args[0]) else { return false }
                return session ? args[0] == 8 : script && task &&
                    [0x10,0x11,0x12,0x13,0x20,0x21,0x22,0x23,0x34,0x40,0x41,0x42,0x43,0x50,0x51,0x55].contains(op)
            case 4:
                guard script && task else { return false }
                func duration(_ start: Int) -> Bool {
                    args[start...].contains { $0 != 0 } && args.last! < 128
                }
                switch op {
                case 0x10: return args.count == 6 && args[0] <= 1 && (1...2).contains(args[1]) && duration(2)
                case 0x11: return args.count == 2 && args[0] <= 1 && (1...2).contains(args[1])
                case 0x12: return args.count == 1 && args[0] <= 1
                case 0x13,0x23: return args.count == 1 && (1...3).contains(args[0])
                case 0x20: return args.count == 5 && (1...4).contains(args[0]) && duration(1)
                case 0x21: return args.count == 1 && (1...4).contains(args[0])
                case 0x22,0x42: return args.isEmpty
                case 0x34: return args.count == 1 && (3...4).contains(args[0])
                case 0x40,0x50,0x51,0x55: return args.count == 1 && (1...10).contains(args[0])
                case 0x41: return args.count == 1 && args[0] <= 100
                case 0x43: return args.count == 16
                default: return false
                }
            default: return false
            }
        default: return false
        }
    }
}
