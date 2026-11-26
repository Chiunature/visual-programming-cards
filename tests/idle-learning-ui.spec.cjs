'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const assert = require('node:assert/strict');
const root = process.env.CARD_APP_ROOT || path.resolve(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'xiaobai-learned-ui.js'), 'utf8');
const Protocol = require(path.join(root, 'xiaobai-protocol.js'));
const {Session: LearnedSession, u32} = require(path.join(root, 'xiaobai-learned-commands.js'));
const flush = () => new Promise(resolve => setImmediate(resolve));

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return {promise, resolve, reject};
}

// Small DOM boundary: exercise the production public editor/dialog controls,
// not injected private functions or a second implementation of learning.
class Element {
  constructor(tag) {
    this.tagName = tag;
    this.children = [];
    this.listeners = new Map();
    this.dataset = {};
    this.attributes = {};
    this.className = '';
    this.open = false;
    this.hidden = false;
    this.disabled = false;
    this.classList = {
      toggle: (name, enabled) => {
        const names = new Set(this.className.split(/\s+/).filter(Boolean));
        if (enabled ?? !names.has(name)) names.add(name); else names.delete(name);
        this.className = [...names].join(' ');
      },
      add: name => this.classList.toggle(name, true),
      remove: name => this.classList.toggle(name, false),
      contains: name => this.className.split(/\s+/).includes(name),
    };
  }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  addEventListener(type, handler) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(handler);
  }
  append(...nodes) { this.children.push(...nodes); }
  appendChild(node) { this.append(node); return node; }
  replaceChildren(...nodes) { this.children = nodes; }
  showModal() { this.open = true; }
  close() {
    this.open = false;
    queueMicrotask(() => this.dispatch('close'));
  }
  dispatch(type, extra = {}) {
    const event = {preventDefault() {}, ...extra};
    return Promise.all((this.listeners.get(type) || []).map(handler => handler(event)));
  }
  click() { return this.disabled ? Promise.resolve() : this.dispatch('click'); }
}

function fixture() {
  const order = [], notices = [], slotChanges = [], gates = [], windowListeners = new Map();
  const snapshot = {
    capability: 'supported', uid: 'bound-device', query: 'ready', busy: false,
    run: null, learning: null,
    slots: Array.from({length: 10}, (_, i) => ({slot: i + 1, state: 'unlearned', memo: '', label: `指令${i + 1}`})),
  };
  const emit = type => Promise.all((windowListeners.get(type) || []).map(handler => handler({})));
  const service = {
    getSnapshot: () => snapshot,
    initialize: async () => snapshot,
    refresh: async () => snapshot,
    dismissLearning() { snapshot.learning = null; },
    getMemo: slot => snapshot.slots[slot - 1].memo,
    setMemo(slot, memo) { order.push('memo'); snapshot.slots[slot - 1].memo = memo; },
    learn(slot, {replace}) {
      order.push({kind: 'learn', slot, replace});
      snapshot.learning = {task: 31, slot, stage: 0, terminal: false};
      return new Promise(() => {});
    },
    async cancelLearning() {
      order.push('cancel-learning');
      if (snapshot.learning) {
        snapshot.learning = {...snapshot.learning, terminal: true, stage: 7};
        await emit('xiaobai-learned-change');
      }
    },
  };
  let currentService = service;
  const body = new Element('body');
  const descendants = node => [node, ...node.children.flatMap(descendants)];
  const document = {
    hidden: false, body,
    createElement: tag => new Element(tag),
    querySelectorAll: selector => selector === '[data-learned-editor]' ? descendants(body).filter(node => 'learnedEditor' in node.dataset) : [],
  };
  const window = {
    CardProgram: {
      running: false,
      async prepareLearning() {
        order.push('stop-request');
        const gate = deferred(); gates.push(gate);
        await gate.promise;
        order.push('stop-confirmed');
      },
    },
    CardBluetooth: {
      firmware: {snapshot: () => ({ready: true}), ensureReady: async () => true},
      remoteConnection: () => currentService ? {learned: currentService} : null,
    },
    showExecutionNotice: message => notices.push(message),
    addEventListener(type, handler) {
      if (!windowListeners.has(type)) windowListeners.set(type, []);
      windowListeners.get(type).push(handler);
    },
  };
  const location = {hash: '#editor'};
  vm.runInNewContext(source, {window, document, location, Promise, Set, WeakMap}, {filename: 'xiaobai-learned-ui.js'});
  function editor(slot = 1) {
    const panel = window.CardLearnedCommands.createEditor({slot, onSlotChange: value => slotChanges.push(value)});
    body.append(panel);
    return {
      panel,
      action: descendants(panel).find(node => node.classList.contains('learned-command-action')),
      memo: descendants(panel).find(node => node.classList.contains('learned-command-memo')),
      next: descendants(panel).find(node => node.attributes['aria-label'] === '下一个指令'),
    };
  }
  const dialog = () => descendants(body).find(node => node.id === 'xiaobaiLearnedDialog');
  const dialogButton = text => descendants(dialog()).find(node => node.tagName === 'button' && node.textContent === text);
  return {
    window, document, location, service, snapshot, order, gates, notices, slotChanges,
    editor, dialog, dialogButton, descendants, emit,
    disconnect() { currentService = null; },
    replaceService() { currentService = {...service}; },
    learns: () => order.filter(item => item?.kind === 'learn'),
  };
}

test('idle learning waits for confirmed physical-session STOP before requesting recording', async () => {
  const f = fixture(), panel = f.editor();
  await panel.action.click();
  assert.deepEqual(f.order, ['stop-request']);
  assert.equal(f.dialog().open, true);
  assert.equal(f.dialog().dataset.view, 'learning');
  f.gates[0].resolve(); await flush();
  assert.deepEqual(f.order.slice(0, 2), ['stop-request', 'stop-confirmed']);
  assert.equal(f.learns().length, 1);
  assert.deepEqual(f.learns()[0], {kind: 'learn', slot: 1, replace: false});
});

test('cancel while STOP is pending closes preparation and cannot send a late LEARN', async () => {
  const f = fixture(); await f.editor().action.click();
  await f.dialogButton('取消学习').click();
  assert.equal(f.dialog().open, false);
  assert(!f.order.includes('cancel-learning'), 'no recording task exists yet');
  f.gates[0].resolve(); await flush();
  assert.equal(f.learns().length, 0);
});

test('native dialog close while preparing cannot request or cancel an unrelated recording', async () => {
  const f = fixture(); await f.editor().action.click();
  f.dialog().close(); await flush();
  assert.equal(f.window.CardLearnedCommands.open, false);
  f.gates[0].resolve(); await flush();
  assert.equal(f.learns().length, 0);
  assert(!f.order.includes('cancel-learning'));
});

test('disconnect and replacement connection during STOP invalidate the pending learning request', async () => {
  for (const invalidate of ['disconnect', 'replaceService']) {
    const f = fixture(); await f.editor().action.click();
    f[invalidate](); f.gates[0].resolve(); await flush();
    assert.equal(f.learns().length, 0, invalidate);
    const error = f.descendants(f.dialog()).find(node => node.classList.contains('learned-dialog-description'));
    assert.match(error.textContent, /连接/);
  }
});

test('STOP failure remains a recoverable preparation error and never starts learning', async () => {
  const f = fixture(); await f.editor().action.click();
  f.gates[0].reject(new Error('未确认设备停止，请重试。')); await flush();
  assert.equal(f.learns().length, 0);
  assert(f.dialogButton('重试'));
  assert(f.descendants(f.dialog()).some(node => /未确认设备停止/.test(node.textContent || '')));
});

test('retry after a failed STOP starts a new preparation and learns only after the new confirmation', async () => {
  const f = fixture(); await f.editor().action.click();
  f.gates[0].reject(new Error('未确认设备停止，请重试。')); await flush();
  await f.dialogButton('重试').click(); await flush();
  assert.equal(f.gates.length, 2);
  assert.equal(f.learns().length, 0);
  assert.equal(f.dialog().open, true);
  assert.equal(f.dialog().dataset.view, 'learning');
  f.gates[1].resolve(); await flush();
  assert.deepEqual(f.learns(), [{kind: 'learn', slot: 1, replace: false}]);
});

test('duplicate clicks share the same preparation and send exactly one learning request', async () => {
  const f = fixture(), panel = f.editor();
  await panel.action.click(); await panel.action.click();
  assert.equal(f.gates.length, 1);
  f.gates[0].resolve(); await flush();
  assert.equal(f.learns().length, 1);
});

test('late rejection from cancelled preparation cannot overwrite a newer learning flow', async () => {
  const f = fixture(); await f.editor().action.click();
  await f.dialogButton('取消学习').click();
  await f.editor(2).action.click();
  assert.equal(f.gates.length, 2);
  f.gates[0].reject(new Error('旧准备失败')); await flush();
  assert.equal(f.learns().length, 0);
  assert(!f.descendants(f.dialog()).some(node => /旧准备失败/.test(node.textContent || '')));
  f.gates[1].resolve(); await flush();
  assert.deepEqual(f.learns(), [{kind: 'learn', slot: 2, replace: false}]);
});

test('running scripts keep learning disabled without requesting STOP', async () => {
  const f = fixture(); f.window.CardProgram.running = true;
  const panel = f.editor();
  assert.equal(panel.action.disabled, true);
  await panel.action.click();
  assert.equal(f.gates.length, 0);
  assert.equal(f.learns().length, 0);
});

test('backgrounding, leaving the editor, firmware mismatch or a new busy task prevents late learning', async () => {
  for (const invalidate of [
    f => { f.document.hidden = true; },
    f => { f.location.hash = '#home'; },
    f => { f.window.CardBluetooth.firmware.snapshot = () => ({ready: false}); },
    f => { f.snapshot.busy = true; },
    f => { f.window.CardProgram.running = true; },
  ]) {
    const f = fixture(); await f.editor().action.click();
    invalidate(f); f.gates[0].resolve(); await flush();
    assert.equal(f.learns().length, 0);
  }
});

test('memo editing and slot selection after idle do not stop physical outputs or learn again', async () => {
  const f = fixture(); f.snapshot.slots[0].state = 'learned';
  const panel = f.editor();
  await panel.memo.click();
  assert.equal(f.dialog().dataset.view, 'memo');
  const input = f.descendants(f.dialog()).find(node => node.id === 'xiaobaiLearnedMemo');
  input.value = '新的文字备忘';
  await f.dialogButton('完成').click(); await flush();
  assert.equal(f.snapshot.slots[0].memo, '新的文字备忘');
  await panel.next.click();
  assert.deepEqual(f.slotChanges, [2]);
  assert.equal(f.gates.length, 0);
  assert.equal(f.learns().length, 0);
});

test('relearning preserves its confirmation and only prepares STOP after the confirm action', async () => {
  const f = fixture(); f.snapshot.slots[0].state = 'learned';
  await f.editor().action.click();
  assert.equal(f.dialog().dataset.view, 'confirm');
  assert.equal(f.gates.length, 0);
  const confirmButton = f.dialogButton('重新学习');
  const confirming = confirmButton.click(); await flush();
  await confirmButton.click();
  assert.equal(f.gates.length, 1);
  assert.equal(f.learns().length, 0);
  assert.equal(f.dialog().open, true, 'queued close from the old confirmation does not cancel the new flow');
  f.gates[0].resolve(); await confirming; await flush();
  assert.deepEqual(f.learns(), [{kind: 'learn', slot: 1, replace: true}]);
});

test('cancel after a real learning request still cancels that device task', async () => {
  const f = fixture(); await f.editor().action.click();
  f.gates[0].resolve(); await flush();
  await f.dialogButton('取消学习').click(); await flush();
  assert.equal(f.learns().length, 1);
  assert.equal(f.order.filter(value => value === 'cancel-learning').length, 1);
  assert.equal(f.dialog().open, false);
});

async function waitFor(predicate) {
  const until = Date.now() + 3000;
  while (!predicate()) {
    assert(Date.now() < until, 'production transport did not reach the expected boundary');
    await new Promise(resolve => setTimeout(resolve, 5));
  }
}

async function actualLearnedService(t, {legacy = false} = {}) {
  const values = new Map(), writes = [], queries = [], config = {deferQueries: false, mask: 1};
  let receiver;
  const reply = (packet, result, data) => {
    const incoming = Protocol.frame(0xd2, [packet[5], packet[6], result, ...data]);
    incoming[1] = 0x98; incoming[2] = 0x97;
    incoming[15] = incoming.slice(0, 15).reduce((sum, value) => sum + value, 0) & 255;
    receiver(incoming);
  };
  const transport = {
    async start(callback) { receiver = callback; },
    close() {},
    async write(bytes) {
      const packet = [...bytes], opcode = packet[6], args = packet.slice(7, 15);
      writes.push(packet);
      if (opcode === Protocol.OP.QUERY_STATUS) reply(packet, 0, [Protocol.MODE.PROGRAM, 0, 0, 0, 0, 0, 0]);
      else if (opcode === Protocol.OP.READ_UID) {
        reply(packet, legacy ? 2 : 0, legacy ? Array(7).fill(0) : [args[0], ...Array.from({length: 6}, (_, i) => args[0] * 6 + i + 1)]);
      } else if (opcode === Protocol.OP.QUERY_LEARNED) {
        if (config.deferQueries) queries.push(packet);
        else reply(packet, legacy ? 2 : 0, [...args.slice(0, 4), config.mask & 255, config.mask >>> 8, 15]);
      } else if (opcode === Protocol.OP.DECLARE_RUN) reply(packet, 0, [...args.slice(0, 5), 0, 0]);
    },
  };
  const link = new Protocol.Link(transport, {minWriteMs: 0, heartbeatMs: 100000});
  const session = new LearnedSession(link, {
    storage: {getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, String(value))},
    queryMs: 3000, settleMs: 0,
  });
  t.after(() => { session.dispose(); link.close(); });
  await link.start(); await link.enterProgram(); await session.initialize();
  return {session, link, writes, queries, config, reply};
}

test('real service idle release preserves learned cache, memo, epoch and connection without any device write', async t => {
  const h = await actualLearnedService(t), {session, link} = h;
  session.setMemo(1, '保持这个备忘');
  await session.prepareRun([{id: 'self-learned-wait', params: {slot: 1}}]);
  assert.equal(session.busy, true);
  assert.equal(session.preparedNeedsLearned, true);
  const before = {
    epoch: session.epoch, generation: session.queryGeneration, query: session.currentQuery,
    uid: session.uid, states: session.states, cache: [...session.states],
    initialized: session.initialized, capability: session.capability,
    heartbeat: link.heartbeatTimer, mode: link.mode, writes: h.writes.length,
  };
  session.releasePreparedRun();
  assert.equal(session.busy, false);
  assert.equal(session.preparingRun, false);
  assert.equal(session.preparedNeedsLearned, false);
  assert.equal(session.epoch, before.epoch);
  assert.equal(session.queryGeneration, before.generation);
  assert.equal(session.currentQuery, before.query);
  assert.equal(session.uid, before.uid);
  assert.equal(session.states, before.states);
  assert.deepEqual(session.states, before.cache);
  assert.equal(session.getMemo(1), '保持这个备忘');
  assert.equal(session.initialized, before.initialized);
  assert.equal(session.capability, before.capability);
  assert.equal(link.heartbeatTimer, before.heartbeat);
  assert.equal(link.mode, before.mode);
  assert.equal(link.closed, false);
  assert.equal(h.writes.length, before.writes, 'releasing the local mutex must not send STOP, DECLARE_RUN or any other frame');
});

test('real service pending refresh survives natural-completion release and consumes its original query response', async t => {
  const h = await actualLearnedService(t), {session} = h;
  session.setMemo(1, '查询过程中保留');
  await session.prepareRun([{id: 'self-learned-wait', params: {slot: 1}}]);
  h.config.deferQueries = true;
  const pending = session.refresh(); pending.catch(() => {});
  await waitFor(() => h.queries.length === 1);
  const request = h.queries[0], queryId = session.currentQuery;
  const before = {epoch: session.epoch, generation: session.queryGeneration, states: session.states, writes: h.writes.length};
  assert.equal(session.initializing, pending);
  assert.equal(session.query, 'loading');
  assert(queryId > 0);
  session.releasePreparedRun();
  assert.equal(session.busy, false);
  assert.equal(session.epoch, before.epoch);
  assert.equal(session.queryGeneration, before.generation);
  assert.equal(session.currentQuery, queryId);
  assert.equal(session.initializing, pending, 'the live query promise retains its owner');
  assert.equal(session.states, before.states, 'release itself must not replace the query/cache array');
  assert.equal(session.query, 'loading');
  assert.equal(h.writes.length, before.writes);
  h.reply(request, 0, [...u32(queryId), 3, 0, 15]);
  const result = await pending;
  assert.equal(session.query, 'ready');
  assert.equal(session.initializing, null);
  assert.equal(session.epoch, before.epoch);
  assert.equal(session.queryGeneration, before.generation);
  assert.equal(session.states[0], 'learned');
  assert.equal(session.states[1], 'learned');
  assert.equal(result.slots[1].state, 'learned', 'the response was not silently discarded as stale');
  assert.equal(session.getMemo(1), '查询过程中保留');
});

test('real service idle-release API cannot end either supported or fallback legacy hardware runs', async t => {
  for (const legacy of [false, true]) {
    const h = await actualLearnedService(t, {legacy}), {session} = h;
    await session.prepareRun(legacy ? [] : [{id: 'self-learned-wait', params: {slot: 1}}]);
    await session.beginRun();
    const run = session.run, epoch = session.epoch, writes = h.writes.length;
    assert(run);
    assert.equal(run.legacy, legacy);
    assert.throws(() => session.releasePreparedRun(), error => error.code === 'BUSY');
    assert.equal(session.run, run);
    assert.equal(session.epoch, epoch);
    assert.equal(session.busy, true);
    assert.equal(h.writes.length, writes);
    await session.endRun();
    assert.equal(session.run, null);
    assert.equal(session.busy, false);
  }
});
