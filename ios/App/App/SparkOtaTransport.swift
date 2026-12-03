import Foundation

// XBOT v1 wire contract shared with the Android transport and the host bootloader.
final class SparkOtaTransport {
    static let maxFrame = 176
    static let chunkInterval: TimeInterval = 0.040
    private static let magic = Array("XBOT".utf8)
    private var buffer: [UInt8] = []
    private var pending: [UInt8]?
    private var submitted = false
    private let readOnly: Bool
    private var lastRx: TimeInterval
    private var lastTx = -Double.infinity

    init(readOnly: Bool, lastRx: TimeInterval) {
        self.readOnly = readOnly
        self.lastRx = lastRx
    }

    private static func u32(_ b: [UInt8], _ i: Int) -> UInt32 {
        (0..<4).reduce(UInt32(0)) { $0 | UInt32(b[i + $1]) << ($1 * 8) }
    }

    private static func valid(_ b: [UInt8]) -> Bool {
        guard (16...maxFrame).contains(b.count), b.starts(with: magic), b[4] == 1,
              b.count == 16 + Int(b[6]) + (Int(b[7]) << 8) else { return false }
        var crc = UInt32.max
        for i in b.indices where !(12..<16).contains(i) {
            crc ^= UInt32(b[i])
            for _ in 0..<8 { crc = (crc >> 1) ^ ((crc & 1) == 0 ? 0 : 0xedb88320) }
        }
        return ~crc == u32(b, 12)
    }

    // Keep the outstanding request across identical retries until a matching reply arrives.
    func prepare(_ b: [UInt8]) -> Bool {
        guard Self.valid(b), Self.u32(b, 8) != 0, pending == nil || pending == b else { return false }
        let n = b.count - 16
        switch b[5] {
        case 0x60, 0x65: guard n == 0 else { return false }
        case 0x62: guard !readOnly, n == 128 else { return false }
        case 0x63:
            guard !readOnly, (5...132).contains(n) else { return false }
            let offset = Self.u32(b, 16)
            guard offset % 128 == 0, offset <= UInt32(0xcf00 - (n - 4)) else { return false }
        case 0x64: guard !readOnly, n == 0 else { return false }
        default: return false
        }
        if pending == nil { pending = b; submitted = false }
        return true
    }

    func delay(at now: TimeInterval) -> TimeInterval {
        max(0, max(lastRx, lastTx) + Self.chunkInterval - now)
    }

    func markSubmitted() { submitted = true }
    func markWritten(at now: TimeInterval) { lastTx = now }

    func receive(_ bytes: Data, at now: TimeInterval) -> Data? {
        if now - lastRx >= 1 { buffer.removeAll(keepingCapacity: true) }
        lastRx = now
        var response: Data?
        for byte in bytes {
            buffer.append(byte)
            while buffer.count >= 4 {
                guard buffer.starts(with: Self.magic) else { buffer.removeFirst(); continue }
                guard buffer.count >= 16 else { break }
                let size = 16 + Int(buffer[6]) + (Int(buffer[7]) << 8)
                guard buffer[4] == 1, size <= Self.maxFrame else { buffer.removeFirst(); continue }
                guard buffer.count >= size else { break }
                let frame = Array(buffer.prefix(size))
                guard Self.valid(frame) else { buffer.removeFirst(); continue }
                buffer.removeFirst(size)
                if let request = pending, submitted, size > 16,
                   frame[5] == (request[5] | 0x80), Self.u32(frame, 8) == Self.u32(request, 8) {
                    response = Data(frame)
                    pending = nil
                    submitted = false
                }
            }
        }
        return response
    }
}
