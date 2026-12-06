'use strict';
// T5 (#30) - app-level checks that run the real dist/main.js with Electron, keytar and
// WebSocket faked: a full Client restart resuming from the on-disk outbox, and the global
// hotkeys (confirmation toast, no-active-match handling, behaviour during an outage).
//
// What this cannot prove: that Electron's globalShortcut fires while Valorant has OS focus,
// or real on-screen latency. Those need the manual run on a Windows box (see
// docs/t5-recovery-verification.md).
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createFileOutbox } = require('../dist/outbox.js');
const { waitFor } = require('./helpers/ingest-harness.cjs');

const MAIN = require.resolve('../dist/main.js');
const KEY_NAME = 'io.obvs.client:server-auth-key';
const HOTKEYS = {
  techPause: 'Control+Alt+T', timeoutLeft: 'Control+Alt+1',
  timeoutRight: 'Control+Alt+2', spikePlanted: 'Control+Alt+3'
};
const END_MAP = 'Control+Shift+5';
const EXPECT = [
  { accelerator: HOTKEYS.techPause,    action: 'tech_pause_toggle', sent: 'Tech pause toggled',  queued: 'Tech pause queued' },
  { accelerator: HOTKEYS.timeoutLeft,  action: 'timeout_left',      sent: 'Left timeout sent',   queued: 'Left timeout queued' },
  { accelerator: HOTKEYS.timeoutRight, action: 'timeout_right',     sent: 'Right timeout sent',  queued: 'Right timeout queued' },
  { accelerator: HOTKEYS.spikePlanted, action: 'spike_planted',     sent: 'Spike planted sent',  queued: 'Spike planted queued' }
];
const ACCEPTED = {
  accepted: true, matchSecret: 'rotated-secret',
  capabilities: { gep: true, cv: { enabled: false, modelsLoaded: false }, fields: {} }
};
const SETTINGS = {
  serverUrl: 'https://example.test/ingest', groupCode: 'group_1',
  displayName: 'Observer', hotkeys: HOTKEYS
};

let userData;
let sockets;
const credentialStore = new Map();
const realWebSocket = globalThis.WebSocket;

class FakeWebSocket {
  constructor(url) {
    this.url = url; this.readyState = 0; this.sent = []; this.listeners = new Map();
    sockets.push(this);
  }
  addEventListener(type, fn) { this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]); }
  emit(type, event = {}) { for (const fn of this.listeners.get(type) ?? []) fn(event); }
  send(data) { this.sent.push(JSON.parse(data)); }
  close() { if (this.readyState === 3) return; this.readyState = 3; this.emit('close'); }
  open() { this.readyState = 1; this.emit('open'); }
  receive(value) { this.emit('message', { data: JSON.stringify(value) }); }
}

const fakeKeytar = {
  getPassword: async (service, account) => credentialStore.get(`${service}:${account}`) ?? null,
  setPassword: async (service, account, value) => { credentialStore.set(`${service}:${account}`, value); },
  deletePassword: async (service, account) => credentialStore.delete(`${service}:${account}`)
};

/** Start a fresh copy of the main process, like a Client restart on the same disk. */
async function launchApp() {
  const dir = userData;               // pin this instance to its own dir: an earlier app instance
  const windows = [];                 // is still alive and must never write into a later test's dir
  const shortcuts = new Map();
  class FakeWindow {
    constructor(options) {
      this.options = options; this.calls = []; this.shown = []; this.scripts = [];
      this.webContents = {
        setWindowOpenHandler() {}, on() {}, once() {}, send() {}, isLoading: () => false,
        executeJavaScript: (code) => { this.scripts.push({ code, at: performance.now() }); return Promise.resolve(); }
      };
      windows.push(this);
    }
    setMenuBarVisibility() {}
    setAlwaysOnTop(...args) { this.calls.push(['setAlwaysOnTop', ...args]); }
    setIgnoreMouseEvents(...args) { this.calls.push(['setIgnoreMouseEvents', ...args]); }
    setPosition() {}
    showInactive() { this.shown.push(performance.now()); }
    show() { this.calls.push(['show']); }
    focus() { this.calls.push(['focus']); }
    hide() {}
    destroy() {}
    isDestroyed() { return false; }
    loadFile() { return Promise.resolve(); }
    loadURL() { return Promise.resolve(); }
    on() {}
    static getAllWindows() { return []; }
  }
  const fakeElectron = {
    app: {
      isPackaged: false, getVersion: () => '0.1.0', getPath: () => dir,
      whenReady: () => Promise.resolve(), on() {}, quit() {}
    },
    BrowserWindow: FakeWindow,
    globalShortcut: {
      register: (accelerator, callback) => { shortcuts.set(accelerator, callback); return true; },
      unregisterAll: () => shortcuts.clear()
    },
    screen: { getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }) },
    ipcMain: { handle() {} }
  };

  const realLoad = Module._load;
  Module._load = function (request, ...rest) {
    if (request === 'electron') return fakeElectron;
    if (request === 'keytar') return fakeKeytar;
    return realLoad.call(this, request, ...rest);
  };
  try {
    delete require.cache[MAIN];
    require(MAIN);
    await waitFor(() => shortcuts.size === 5, 2_000, 'hotkeys to register');
  } finally {
    Module._load = realLoad;
  }
  const toast = windows.find((win) => win.options?.focusable === false);
  const toastText = () => {
    const code = toast.scripts.at(-1)?.code ?? '';
    const match = /textContent = (".*");/.exec(code);
    return match ? JSON.parse(match[1]) : null;
  };
  return { windows, shortcuts, toast, toastText };
}

function seed({ outbox } = {}) {
  fs.writeFileSync(path.join(userData, 'settings.json'), JSON.stringify(SETTINGS));
  credentialStore.set(KEY_NAME, 'TEST-KEY');
  if (!outbox) return Promise.resolve();
  const store = createFileOutbox(() => path.join(userData, 'outbox.json'));
  store.save(outbox);
  return store.flush();
}

const seededOutbox = () => ({
  serverUrl: SETTINGS.serverUrl,
  groupCode: SETTINGS.groupCode,
  matchSecret: 'crash-secret',
  events: ['stored-1', 'stored-2'].map((eventId) => ({
    protocolVersion: 1, eventId, type: 'scene',
    capturedAt: new Date().toISOString(), payload: { scene: 'in_game' }
  }))
});

beforeEach(() => {
  userData = fs.mkdtempSync(path.join(os.tmpdir(), 'obvs-recovery-main-'));
  credentialStore.clear();
  sockets = [];
  globalThis.WebSocket = FakeWebSocket;
});
afterEach(async () => {
  globalThis.WebSocket = realWebSocket;
  // The outbox writes asynchronously, so a write can still be in flight; retry the removal.
  await fs.promises.rm(userData, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

// ---------------------------------------------------------------- Client restart (AC.3)

test('AC.3: a restarted Client resumes the live Match on its own within 15 s', async () => {
  await seed({ outbox: seededOutbox() });

  const startedAt = performance.now();
  await launchApp();                                  // no GEP trigger, no user action
  await waitFor(() => sockets.length === 1, 15_000, 'the automatic resume');
  const resumeAt = performance.now() - startedAt;
  assert.ok(resumeAt < 15_000, `resume attempt started after ${resumeAt.toFixed(0)} ms`);

  const socket = sockets[0];
  assert.equal(socket.url, 'wss://example.test/ingest');
  socket.open();
  assert.equal(socket.sent[0].matchSecret, 'crash-secret');
  assert.equal(socket.sent[0].authKey, 'TEST-KEY', 'auth key comes back from the credential store');
  assert.equal(socket.sent[0].groupCode, 'group_1');

  socket.receive(ACCEPTED);
  assert.deepEqual(
    socket.sent.slice(1).map((event) => event.eventId),
    ['stored-1', 'stored-2'],
    'buffered events are flushed in order after the restart'
  );
});

test('a restart with no stored session stays idle and opens no connection', async () => {
  await seed();
  await launchApp();
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(sockets.length, 0);
});

// ---------------------------------------------------------------- hotkeys

test('every global hotkey is registered and shows its confirmation with an active match', async () => {
  await seed({ outbox: seededOutbox() });
  const app = await launchApp();
  await waitFor(() => sockets.length === 1);
  sockets[0].open();
  sockets[0].receive(ACCEPTED);

  for (const { accelerator, action, sent } of EXPECT) {
    const callback = app.shortcuts.get(accelerator);
    assert.equal(typeof callback, 'function', `${accelerator} registered via globalShortcut`);

    const before = sockets[0].sent.length;
    const shownBefore = app.toast.shown.length;
    callback();

    assert.equal(app.toast.shown.length, shownBefore + 1, `${accelerator}: toast shown`);
    assert.equal(app.toastText(), sent);
    const manual = sockets[0].sent.slice(before).filter((event) => event.type === 'manual');
    assert.deepEqual(manual.map((event) => event.payload), [{ action }]);
  }
});

test('the End map hotkey sends match.end and stops the session', async () => {
  await seed({ outbox: seededOutbox() });
  const app = await launchApp();
  await waitFor(() => sockets.length === 1);
  sockets[0].open();
  sockets[0].receive(ACCEPTED);

  const before = sockets[0].sent.length;
  app.shortcuts.get(END_MAP)();

  assert.equal(app.toastText(), 'Map ended');
  const ended = sockets[0].sent.slice(before).find((event) => event.type === 'match.end');
  assert.deepEqual(ended.payload, { winningTeamId: null });
  assert.equal(sockets[0].readyState, 3, 'the Client closes a finished Match');
});

test('the toast cannot take focus from the game', async () => {
  await seed({ outbox: seededOutbox() });
  const app = await launchApp();
  await waitFor(() => sockets.length === 1);
  sockets[0].open();
  sockets[0].receive(ACCEPTED);
  app.shortcuts.get(HOTKEYS.techPause)();

  assert.equal(app.toast.options.focusable, false);
  assert.equal(app.toast.options.alwaysOnTop, true);
  assert.deepEqual(app.toast.calls.find((call) => call[0] === 'setAlwaysOnTop'), ['setAlwaysOnTop', true, 'screen-saver']);
  assert.deepEqual(app.toast.calls.find((call) => call[0] === 'setIgnoreMouseEvents'), ['setIgnoreMouseEvents', true]);
  assert.equal(app.toast.shown.length, 1, 'shown with showInactive()');
  assert.equal(app.toast.calls.some(([name]) => name === 'show' || name === 'focus'), false);
});

test('with no active match every hotkey says so and emits nothing', async () => {
  await seed();
  const app = await launchApp();

  for (const { accelerator } of EXPECT) {
    const shownBefore = app.toast.shown.length;
    app.shortcuts.get(accelerator)();
    assert.equal(app.toastText(), 'No active match', accelerator);
    assert.equal(app.toast.shown.length, shownBefore + 1, 'the Observer still gets feedback');
  }
  const shownBefore = app.toast.shown.length;
  app.shortcuts.get(END_MAP)();
  assert.equal(app.toastText(), 'No live match to end');
  assert.equal(app.toast.shown.length, shownBefore + 1);
  assert.equal(sockets.length, 0, 'no connection and no event for a hotkey with no match');
});

test('a hotkey during an outage is confirmed as queued and delivered after the re-logon', async () => {
  await seed({ outbox: seededOutbox() });
  const app = await launchApp();
  await waitFor(() => sockets.length === 1);
  sockets[0].open();
  sockets[0].receive(ACCEPTED);

  sockets[0].close();                                  // connection drops mid-match
  const queued = EXPECT.find(({ accelerator }) => accelerator === HOTKEYS.timeoutLeft).queued;
  app.shortcuts.get(HOTKEYS.timeoutLeft)();
  assert.equal(app.toastText(), queued);

  await waitFor(() => sockets.length === 2, 5_000, 'the 1 s reconnect');
  sockets[1].open();
  assert.equal(sockets[1].sent[0].matchSecret, 'rotated-secret');
  sockets[1].receive(ACCEPTED);

  const replay = sockets[1].sent.slice(1);
  assert.deepEqual(replay.slice(0, 2).map((event) => event.eventId), ['stored-1', 'stored-2']);
  assert.deepEqual(replay.at(-1).payload, { action: 'timeout_left' }, 'queued hotkey lands last, in order');
});