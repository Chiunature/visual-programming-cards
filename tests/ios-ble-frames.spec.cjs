// Run on a machine with the Swift toolchain. Use the same encoder as the editor.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const {command} = require('../xiaobai-protocol.js');
const {encode, KIND} = require('../xiaobai-multi-protocol.js');

const query = command(0, 4);
const enter = command(0, 1, [1, 2, 3, 4]);
const packet = {version:2, sessionLo:3, sessionHi:7, group:0, opcode:0, task:0};
const start = encode({...packet, kind:KIND.START, args:[1]});
const display = encode({...packet, group:1, opcode:0x41, task:2, kind:KIND.ACTION, args:[7]});
const stop = encode({...packet, kind:KIND.STOP, args:[]});
const corrupted = Uint8Array.from(display);
corrupted[corrupted.length - 2] ^= 1;
const vectors = [
  [query, true, true], [enter, false, true], [enter, true, false],
  [command(1, 0x60, [2]), true, true], [command(1, 0x61), false, true], [command(1, 0x61), true, false],
  [start, false, true], [display, false, true], [stop, false, true],
  [start, true, false], [corrupted, false, false], [display.slice(0, -1), false, false]
];
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ios-ble-frames-'));
try {
  const main = path.join(dir, 'main.swift');
  fs.writeFileSync(main, vectors.map(([bytes, readOnly]) =>
    'print(SparkBleFrame.valid([' + Array.from(bytes).join(',') + '], probeOnly: ' + readOnly + '))'
  ).join('\n'));
  const binary = path.join(dir, 'check');
  execFileSync('swiftc', ['-module-cache-path', path.join(dir, 'modules'),
    path.resolve(__dirname, '../ios/App/App/SparkBleFrame.swift'), main, '-o', binary]);
  const results = execFileSync(binary, {encoding:'utf8'}).trim().split('\n');
  assert.deepEqual(results, vectors.map(([, , expected]) => String(expected)));
  console.log('PASS iOS Swift validates editor C2 and C4 frames, checksum and read-only sessions');
} finally {
  fs.rmSync(dir, {recursive:true, force:true});
}
