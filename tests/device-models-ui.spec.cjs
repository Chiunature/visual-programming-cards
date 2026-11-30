const assert = require('node:assert/strict');
const {readFile} = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const {chromium} = require('playwright');

const projectKey = 'cardModel:xiaobai:projects:v1';
const activeKey = 'cardModel:xiaobai:active:v1';
const defaultKey = 'cardDefaultModelV1';

async function serveApp() {
  if (process.env.CODELAB_TEST_URL) {
    return {url: process.env.CODELAB_TEST_URL, close() {}};
  }
  const root = path.resolve(__dirname, '..');
  const types = {
    '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8', '.json': 'application/json',
    '.svg': 'image/svg+xml', '.webp': 'image/webp', '.png': 'image/png'
  };
  const server = http.createServer(async (request, response) => {
    try {
      const {pathname} = new URL(request.url, 'http://localhost');
      const file = path.resolve(root, '.' + decodeURIComponent(pathname === '/' ? '/index.html' : pathname));
      if (!file.startsWith(root + path.sep)) throw new Error('Path outside app');
      const contents = await readFile(file);
      response.setHeader('Content-Type', types[path.extname(file)] || 'application/octet-stream');
      response.end(contents);
    } catch {
      response.writeHead(404).end();
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return {
    url: `http://127.0.0.1:${server.address().port}/`,
    close: () => new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
  };
}

async function assertHome(page) {
  await page.getByRole('region', {name: '小白编程主页'}).waitFor();
  assert.equal(await page.locator('.home-product').innerText(), '小白');
  await page.waitForFunction(() => document.querySelector('.home-product img')?.naturalWidth > 0);
  assert.equal(await page.getByRole('button', {name: /切换设备/}).count(), 0);
  assert.equal(await page.locator('.model-picker, .model-card').count(), 0);
  assert.deepEqual(await page.evaluate(() => ({
    active: CardModelSession.current.id,
    available: CardModels.list().map(model => model.id),
    bluetoothReady: Boolean(window.CardBluetooth)
  })), {active: 'xiaobai', available: ['xiaobai'], bluetoothReady: true});
}

const idle = page => page.waitForFunction(() => !CardPageTransition.busy);

async function firstLaunch(page) {
  assert.equal(await page.evaluate(key => localStorage.getItem(key), defaultKey), null);
  assert.equal(await page.locator('#resumeProject').isVisible(), false);
  const navigation = await page.locator('.home-nav').evaluateAll(nodes => nodes.map(node => {
    const {top, bottom, height} = node.getBoundingClientRect();
    return {top, bottom, height};
  }));
  assert.equal(navigation.length, 3);
  assert.ok(navigation.every(({top, bottom, height}) => top >= 0 && bottom <= 390 && height >= 44));
  await page.locator('#newProject').click();
  await idle(page);
  await page.locator('#palette [data-card-id=motor-forward]').click();
  await page.locator('#homeBtn').click();
  await idle(page);
  await page.reload();
  await assertHome(page);
  await page.locator('#resumeProject').click();
  await idle(page);
  assert.equal(await page.locator('#chain .program-block[data-card-id=motor-forward]').count(), 1);
  await page.locator('#bluetoothBtn').click();
  await page.locator('.bluetooth-page').waitFor();
  await page.locator('.bt-back').click();
  await page.waitForURL('**/#editor');
  assert.equal(await page.locator('#chain .program-block[data-card-id=motor-forward]').count(), 1);
}

const oldSparkKey = 'cardModel:spark-ai:projects:v1';
const legacyXiaobaiKey = 'xiaobaiProjectsV1';
const ownedProject = {
  id: 'xiaobai-project', name: '已有小白作品', updated: 2,
  state: {
    schemaVersion: 2, kind: 'free-canvas', selectedGroupId: 'group-one',
    groups: [{id: 'group-one', x: 80, y: 160, startId: 'started', items: [
      {uid: 'wait-block', id: 'wait-time', params: {duration: 2}}
    ]}]
  }
};

async function restoredProjects(page) {
  assert.equal(await page.getByRole('button', {name: '打开：已有小白作品', exact: true}).count(), 1);
  assert.equal(await page.getByRole('button', {name: '打开：其他型号作品', exact: true}).count(), 0);
  assert.equal(await page.evaluate(() => XiaobaiDevicePreferences.create(localStorage).getDefault()), 'OLD-BLE');
  assert.equal(await page.evaluate(() => XiaobaiDevicePreferences.create(localStorage).customName('OLD-BLE')), '教室小白');
  await page.locator('#resumeProject').click();
  await idle(page);
  assert.equal(await page.locator('#chain [data-node-uid="wait-block"]').count(), 1);
  await page.locator('#homeBtn').click();
  await idle(page);
  assert.deepEqual(await page.evaluate(keys => Object.fromEntries(keys.map(key => [key, localStorage.getItem(key)])), Object.keys(restoredStorage)), restoredStorage);
  assert.equal(await page.evaluate(key => localStorage.getItem(key), activeKey), ownedProject.id);
}

const restoredStorage = {
  [defaultKey]: 'spark-ai',
  [oldSparkKey]: JSON.stringify([{...ownedProject, id: 'other', name: '其他型号作品', modelId: 'spark-ai'}]),
  cardProjectsV1: '{旧型号读取失败',
  [legacyXiaobaiKey]: JSON.stringify([ownedProject]),
  xiaobaiActiveProjectV1: ownedProject.id,
  xiaobaiDefaultDeviceV1: 'OLD-BLE',
  xiaobaiDeviceNamesV1: JSON.stringify({'OLD-BLE': '教室小白'})
};

async function brokenLegacyProjects(page) {
  assert.match(await page.locator('.home-error').innerText(), /旧版小白作品迁移未完成/);
  await page.locator('#newProject').click();
  await idle(page);
  await page.locator('#palette [data-card-id=motor-forward]').click();
  await page.locator('#homeBtn').click();
  await idle(page);
  assert.deepEqual(await page.evaluate(([projects, legacy]) => ({
    rows: JSON.parse(localStorage.getItem(projects)).map(row => row.modelId),
    legacy: localStorage.getItem(legacy)
  }), [projectKey, legacyXiaobaiKey]), {rows: ['xiaobai'], legacy: 'malformed legacy'});
}

async function run() {
  const app = await serveApp();
  let browser;
  try {
    browser = await chromium.launch({channel: 'msedge', headless: true});
    for (const [check, storage] of [
      [firstLaunch, {}], [restoredProjects, restoredStorage],
      [brokenLegacyProjects, {[legacyXiaobaiKey]: 'malformed legacy'}]
    ]) {
      const page = await browser.newPage({viewport: {width: 844, height: 390}, hasTouch: true});
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.addInitScript(entries => {
        if (sessionStorage.getItem('testStorageSeeded')) return;
        sessionStorage.setItem('testStorageSeeded', '1');
        for (const [key, value] of Object.entries(entries)) localStorage.setItem(key, value);
      }, storage);
      await page.goto(app.url);
      await assertHome(page);
      await check(page);
      assert.deepEqual(errors, []);
      await page.close();
    }
    console.log('PASS Xiaobai startup, saved editor resume, Bluetooth navigation, and legacy storage preservation.');
  } finally {
    await browser?.close();
    await app.close();
  }
}

run().catch(error => {console.error(error); process.exitCode = 1;});
