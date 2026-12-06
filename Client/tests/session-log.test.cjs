const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Session } = require('../dist/session.js');

const config = {
  serverUrl: 'https://example.test/ingest',
  groupCode: 'group_1',
  displayName: 'Observer',
  authKey: 'server-key'
};

const accepted = {
  accepted: true,
  matchSecret: 'match-secret',
  capabilities: {
    gep: true,
    cv: { enabled: false, modelsLoaded: false },
    fields: {}
  }
};

class FakeSocket {
  constructor(url) {
    this.url = url;
    this.readyState = 0;
    this.sent = [];
    this.listeners = new Map();
  }

  addEventListener(type, listener) {
    const listeners = this.listeners.get(type) ?? [];
    listeners.push(listener);
    this.listeners.set(type, listeners);
  }

  emit(type, event = {}) {
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }

  send(data) {
    this.sent.push(JSON.parse(data));
  }

  close() {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.emit('close');
  }

  open() {
    this.readyState = 1;
    this.emit('open');
  }

  receive(value) {
    this.emit('message', { data: JSON.stringify(value) });
  }
}

test('logs connection events and event counts without credentials', () => {
  const entries = [];
  const secrets = [];
  const sockets = [];
  const session = new Session({
    clientVersion: '0.1.0',
    allowInsecure: false,
    createSocket: (url) => {
      const socket = new FakeSocket(url);
      sockets.push(socket);
      return socket;
    },
    log: {
      record: (level, event, message, data) => entries.push({ level, event, message, data }),
      addSecret: (secret) => secrets.push(secret)
    },
    logText: () => '{"event":"queued"}\n'
  });
  session.setConfig(config);

  session.handleInfo({ feature: 'game_info', key: 'scene', value: 'CharacterSelectPersistentLevel' });
  const socket = sockets.at(-1);
  socket.open();
  socket.receive(accepted);

  assert.equal(session.status.state, 'live');
  assert.equal(socket.sent[0].clientLog, '{"event":"queued"}\n');
  assert.deepEqual(secrets, ['match-secret']);
  assert.ok(entries.some((entry) => entry.event === 'session.connecting'));
  assert.ok(entries.some((entry) => entry.event === 'session.live'));

  assert.equal(session.publishLogs('{"event":"test"}\n'), true);
  assert.deepEqual(socket.sent.at(-1), {
    type: 'client.logs',
    format: 'obvs.client-log',
    version: 1,
    text: '{"event":"test"}\n'
  });

  session.handleEvent({ feature: 'match_info', key: 'match_end', value: null });
  session.handleInfo({ feature: 'game_info', key: 'scene', value: 'MainMenu' });
  const count = entries.find((entry) => entry.event === 'session.event-count');
  assert.ok(count);
  assert.equal(count.data.total, 4);
  assert.equal(session.publishLogs('late'), false);

  const serialized = JSON.stringify(entries);
  assert.doesNotMatch(serialized, /server-key/);
  assert.doesNotMatch(serialized, /match-secret/);
});
