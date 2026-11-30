// Explicit allowlist: never ship compiler services, desktop binaries or source evidence.
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
(async()=>{
await require('./check-firmware-release.cjs').checkRelease({repo:root});
const out = path.join(root, 'dist');
fs.rmSync(out, {recursive: true, force: true});
fs.mkdirSync(out, {recursive: true});
const files = [
  'canvas-workspace.js', 'free-canvas.js', 'free-canvas.css', 'xiaobai-firmware.js', 'xiaobai-firmware-bundle.js',
  'xiaobai-ota-protocol.js', 'xiaobai-ota.js', 'xiaobai-ota-ui.js', 'xiaobai-ota.css', 'companion-programs.js',
  'companion-programs.json', 'usage-guide.js', 'usage-guide.css', 'xiaobai-learned-commands.js', 'xiaobai-learned-ui.js',
  'xiaobai-learned.css', 'bluetooth-page.js', 'page-transitions.js', 'page-transitions.css', 'buildings.js',
  'buildings.css', 'building-catalog.json', 'building-books.js', 'building-books-touch.js', 'building-books.css',
  'building-books.json', 'device-context.js', 'device-models.js', 'xiaobai-model.js', 'device-models.css',
  'xiaobai-device-entry.js', 'device-preview.js', 'index.html', 'styles.css', 'blocks.css',
  'home.css', 'bluetooth.css', 'toolbar.css', 'block-layout.js', 'app.js',
  'home.js', 'xiaobai-protocol.js', 'xiaobai-device-preferences.js', 'platform.js', 'unsupported.html',
  'android-bluetooth.js', 'android-bluetooth.css', 'xiaobai-runner.js', 'xiaobai-control-flow.js', 'xiaobai-condition-protocol.js',
  'xiaobai-multi-protocol.js', 'xiaobai-multi-runner.js', 'xiaobai-ui.js', 'remote-control.js', 'remote-ui.js',
  'remote.css', 'xiaobai-remote-skin.js', 'xiaobai-remote-skin.css',
];
for (const file of files) fs.copyFileSync(path.join(root, file), path.join(out, file));
fs.cpSync(path.join(root, 'assets'), path.join(out, 'assets'), {recursive: true});
// The injected native bridge does not include core's registerPlugin implementation.
// Load the official runtime only in the APK build, before platform.js uses plugins.
fs.copyFileSync(path.join(root, 'node_modules/@capacitor/core/dist/capacitor.js'), path.join(out, 'capacitor-core.js'));
const html = fs.readFileSync(path.join(out, 'index.html'), 'utf8');
fs.writeFileSync(path.join(out, 'index.html'), html.replace(/<script src="platform\.js[^"]*"><\/script>/,
  match => `<script src="capacitor-core.js"></script>\n  ${match}`));
// Finalize iframe entry URLs before hashing their outer-page caller.
require('./build-viewer.cjs');
// Content hashes invalidate cached scripts/styles when the preview is rebuilt.
const indexPath = path.join(out, 'index.html');
const versioned = fs.readFileSync(indexPath, 'utf8').replace(/(src|href)="([^"?]+\.(?:js|css))(?:\?[^"]*)?"/g, (match, attr, file) => {
  const source = path.join(out, file);
  if (!fs.existsSync(source)) return match;
  const hash = require('node:crypto').createHash('sha256').update(fs.readFileSync(source)).digest('hex').slice(0,12);
  return `${attr}="${file}?v=${hash}"`;
});
fs.writeFileSync(indexPath, versioned);
console.log(`Built shared web UI: ${files.length} files + assets -> dist`);

})().catch(error=>{console.error('Web build rejected: '+error.message);process.exitCode=1;});
