const {execFileSync} = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {encodeFrame} = require('../xiaobai-ota-protocol.js');

function frame(op, id, payload = []) {
  return '[' + Array.from(encodeFrame(op, id, payload)).join(',') + ']';
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ios-ota-'));
try {
  const main = path.join(dir, 'main.swift');
  fs.writeFileSync(main, `
import Foundation
let info: [UInt8] = ${frame(0x60, 17)}
let uid: [UInt8] = ${frame(0x65, 18)}
let reply = Data(${frame(0xe0, 17, [0,1,2])})
let probe = SparkOtaTransport(readOnly: true, lastRx: 0)
let page: [UInt8] = ${frame(0x63, 20, Array(132).fill(0))}
let manifest: [UInt8] = ${frame(0x62, 19, Array(128).fill(0))}
let finish: [UInt8] = ${frame(0x64, 21)}
for packet in [manifest, page, finish] {
    precondition(!probe.prepare(packet))
    precondition(SparkOtaTransport(readOnly: false, lastRx: 0).prepare(packet))
}
precondition(probe.prepare(info) && !probe.prepare(uid))
precondition(probe.receive(reply, at: 1) == nil)
probe.markSubmitted()
precondition(probe.receive(Data(${frame(0xe0, 18, [0])}), at: 2) == nil)
precondition(probe.receive(Data(${frame(0xe5, 17, [0])}), at: 2) == nil)
var corrupt = reply
corrupt[12] ^= 1
precondition(probe.receive(corrupt, at: 2) == nil)
precondition(probe.receive(reply.prefix(6), at: 2) == nil)
precondition(probe.receive(reply.dropFirst(6), at: 4) == nil)
precondition(probe.prepare(info))
precondition(probe.receive(Data([0,1,2]) + reply.prefix(7), at: 4) == nil)
precondition(probe.receive(reply.dropFirst(7), at: 4.01) == reply)
precondition(probe.receive(reply, at: 4.02) == nil && probe.prepare(uid))
precondition(probe.delay(at: 4.03) > 0)
probe.markWritten(at: 5)
precondition(probe.delay(at: 5.01) > 0 && probe.delay(at: 5.05) == 0)
precondition(!SparkOtaTransport(readOnly: false, lastRx: 0).prepare(${frame(0x63, 1, [1,0,0,0,5])}))
precondition(!SparkOtaTransport(readOnly: false, lastRx: 0).prepare(${frame(0x60, 0)}))
`);
  const binary = path.join(dir, 'check');
  execFileSync('swiftc', ['-module-cache-path', path.join(dir, 'modules'),
    path.resolve(__dirname, '../ios/App/App/SparkOtaTransport.swift'), main, '-o', binary]);
  execFileSync(binary);
  console.log('PASS iOS XBOT request validation, read-only isolation, split responses, CRC, timing and retry matching');
} finally {
  fs.rmSync(dir, {recursive:true, force:true});
}
