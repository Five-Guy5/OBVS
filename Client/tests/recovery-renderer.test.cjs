'use strict';
// T5 (#30) AC.2 / NF.7.2 - the Observer must be able to tell "Reconnecting" from the text or
// icon alone. Runs the real dist/renderer.js against a minimal fake DOM and pushes Session
// statuses through the same callback the main process uses ('session:status').
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SOURCE = fs.readFileSync(path.join(__dirname, '../dist/renderer.js'), 'utf8');

async function loadRenderer() {
  const elements = new Map();
  const element = (selector) => {
    if (!elements.has(selector)) {
      elements.set(selector, {
        textContent: '', value: '', disabled: false, hidden: false,
        setAttribute() {}, focus() {}, addEventListener() {}
      });
    }
    return elements.get(selector);
  };
  let onStatus = null;
  const idle = { state: 'idle', error: null, warning: null };
  const window = {
    obvs: {
      onSessionStatus: (callback) => { onStatus = callback; },
      getSessionStatus: () => Promise.resolve(idle),
      loadSettings: () => Promise.resolve({
        serverUrl: '', groupCode: '', displayName: '', hotkeys: {}, hasAuthKey: false
      })
    }
  };
  const document = { querySelector: element, getElementById: (id) => element(`#${id}`) };
  vm.runInNewContext(SOURCE, { document, window });
  await new Promise((resolve) => setImmediate(resolve)); // let the initial idle status render first
  assert.equal(typeof onStatus, 'function', 'renderer subscribes to session status updates');
  return {
    push: (status) => onStatus({ error: null, warning: null, ...status }),
    icon: () => element('#session-icon').textContent,
    text: () => element('#session-status').textContent,
    connect: () => element('#connect'),
    disconnect: () => element('#disconnect')
  };
}

test('AC.2: a connection loss shows "Reconnecting" as text plus an icon', async () => {
  const ui = await loadRenderer();
  ui.push({ state: 'reconnecting' });

  assert.match(ui.text(), /Reconnecting/);
  assert.notEqual(ui.icon(), '', 'an icon is shown alongside the text');
});

test('AC.2: the reason is appended in text and the icon flags the problem', async () => {
  const ui = await loadRenderer();
  ui.push({ state: 'reconnecting', error: 'Connection lost.' });

  assert.match(ui.text(), /Reconnecting.*Connection lost\./);
  assert.equal(ui.icon(), '⚠');
});

test('AC.2: Live, Reconnecting and Idle differ in text and icon, never by colour alone', async () => {
  const ui = await loadRenderer();
  const seen = {};
  for (const state of ['idle', 'connecting', 'live', 'reconnecting', 'stopping']) {
    ui.push({ state });
    seen[state] = { text: ui.text(), icon: ui.icon() };
  }
  assert.equal(new Set(Object.values(seen).map((s) => s.text)).size, 5, 'every state has its own label');
  assert.notEqual(seen.reconnecting.icon, seen.live.icon);
  assert.notEqual(seen.reconnecting.icon, seen.idle.icon);
});

test('while reconnecting the Observer can still Disconnect but cannot start a second session', async () => {
  const ui = await loadRenderer();
  ui.push({ state: 'reconnecting' });

  assert.equal(ui.connect().disabled, true);
  assert.equal(ui.disconnect().disabled, false);
});

test('returning to Live clears the reconnecting text and any error', async () => {
  const ui = await loadRenderer();
  ui.push({ state: 'reconnecting', error: 'Connection lost.' });
  ui.push({ state: 'live' });

  assert.equal(ui.text(), 'Live');
  assert.notEqual(ui.icon(), '⚠');
});