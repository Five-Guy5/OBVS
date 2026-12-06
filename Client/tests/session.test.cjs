const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Session } = require('../dist/session.js');

const config = {
  serverUrl: 'https://example.test/ingest',
  groupCode: 'group_1',
  displayName: 'Observer',
  authKey: 'secret'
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

function createSession(options = {}) {
  const sockets = [];
  const changes = [];
  const session = new Session({
    clientVersion: '0.1.0',
    allowInsecure: options.allowInsecure ?? false,
    createSocket: (url) => {
      const socket = new FakeSocket(url);
      sockets.push(socket);
      return socket;
    },
    onChange: (status) => changes.push(status),
    outbox: options.outbox
  });
  session.setConfig(options.config ?? config);
  return { session, sockets, changes };
}

function goLive(session, sockets) {
  session.handleInfo({ feature: 'game_info', key: 'scene', value: 'CharacterSelectPersistentLevel' });
  const socket = sockets.at(-1);
  socket.open();
  socket.receive(accepted);
  return socket;
}

test('ignores the main menu and practice range', () => {
  const { session, sockets } = createSession();

  session.handleInfo({ feature: 'game_info', key: 'scene', value: 'MainMenu' });
  session.handleInfo({ feature: 'game_info', key: 'scene', value: 'Range' });

  assert.equal(session.status.state, 'idle');
  assert.equal(sockets.length, 0);
});

test('connects at agent select and logs on without a match secret', () => {
  const { session, sockets, changes } = createSession();

  session.handleInfo({ feature: 'game_info', key: 'scene', value: 'CharacterSelectPersistentLevel' });
  assert.equal(session.status.state, 'connecting');
  assert.equal(sockets.length, 1);
  assert.equal(sockets[0].url, 'wss://example.test/ingest');

  sockets[0].open();
  assert.deepEqual(sockets[0].sent[0], {
    protocolVersion: 1,
    groupCode: 'group_1',
    observerName: 'Observer',
    clientVersion: '0.1.0',
    authKey: 'secret'
  });

  sockets[0].receive(accepted);
  assert.equal(session.status.state, 'live');
  assert.deepEqual(changes.map((status) => status.state), ['connecting', 'live']);
});

test('relays every GEP update with its capture timestamp', () => {
  const { session, sockets } = createSession();
  const socket = goLive(session, sockets);
  const before = socket.sent.length;

  session.handleInfo({ feature: 'match_info', key: 'round_number', value: '3' });
  session.handleInfo({ feature: 'match_info', key: 'round_phase', value: 'combat' });
  session.handleEvent({ feature: 'match_info', key: 'kill_feed', value: { attacker: 'Ace' } });

  const events = socket.sent.slice(before);
  assert.ok(events.length >= 3);
  assert.ok(events.every((event) => !Number.isNaN(Date.parse(event.capturedAt))));

  const kill = events.find((event) => event.type === 'gep.raw' &&
    event.payload.key === 'kill_feed');
  assert.deepEqual(kill.payload.value, { attacker: 'Ace' });
  assert.equal(kill.payload.timestamp, kill.capturedAt);

  const round = events.find((event) => event.type === 'round');
  assert.deepEqual(round.payload, { number: 3, phase: 'combat' });
});

test('relays native-style payloads that carry data instead of value', () => {
  const { session, sockets } = createSession();
  const socket = goLive(session, sockets);
  const before = socket.sent.length;

  session.handleInfo({ feature: 'me', key: 'health', data: '100' });
  session.handleEvent({ feature: 'match_info', key: 'shop', data: 'open' });

  const events = socket.sent.slice(before).filter((event) => event.type === 'gep.raw');
  assert.equal(events.length, 2);
  assert.deepEqual(events[0].payload, {
    feature: 'me',
    key: 'health',
    value: '100',
    timestamp: events[0].capturedAt
  });
  assert.deepEqual(events[1].payload, {
    feature: 'match_info',
    key: 'shop',
    value: 'open',
    timestamp: events[1].capturedAt
  });
});

test('waits for the final score, then ends at game_end and discards the match secret', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { session, sockets, changes } = createSession();
  const socket = goLive(session, sockets);
  const before = socket.sent.length;

  session.handleInfo({ feature: 'match_info', key: 'round_phase', value: 'game_end' });
  assert.equal(session.status.state, 'live');

  // GEP's last score update lands just after game_end; it must precede match.end.
  session.handleInfo({
    feature: 'match_info',
    key: 'match_score',
    value: { team_0: 13, team_1: 5 },
  });
  t.mock.timers.tick(1_999);
  assert.equal(session.status.state, 'live');
  t.mock.timers.tick(1);

  assert.equal(session.status.state, 'idle');
  assert.deepEqual(changes.map((status) => status.state).slice(-2), ['stopping', 'idle']);

  const events = socket.sent.slice(before);
  const scoreAt = events.findIndex((event) => event.type === 'score');
  const endAt = events.findIndex((event) => event.type === 'match.end');
  assert.ok(scoreAt >= 0);
  assert.ok(endAt > scoreAt);
  assert.deepEqual(events[endAt].payload, { winningTeamId: null });

  session.connect();
  const next = sockets.at(-1);
  next.open();
  assert.equal('matchSecret' in next.sent[0], false);
});

test('ends a custom-game map from the operator hotkey', () => {
  const { session, sockets, changes } = createSession();
  const socket = goLive(session, sockets);
  const before = socket.sent.length;

  assert.equal(session.endMap(), 'sent');
  assert.equal(session.status.state, 'idle');
  const event = socket.sent.slice(before).find((entry) => entry.type === 'match.end');
  assert.deepEqual(event.payload, { winningTeamId: null });
  assert.deepEqual(changes.map((status) => status.state).slice(-2), ['stopping', 'idle']);
});

test('manual disconnect keeps the secret for a mid-match reconnect', () => {
  const { session, sockets } = createSession();
  goLive(session, sockets);

  session.disconnect();
  assert.equal(session.status.state, 'idle');

  session.connect();
  const next = sockets.at(-1);
  next.open();
  assert.equal(next.sent[0].matchSecret, 'match-secret');
});

test('manual disconnect suppresses the same match but not the next one', () => {
  const { session, sockets } = createSession();
  goLive(session, sockets);

  session.disconnect();
  const count = sockets.length;

  session.handleInfo({ feature: 'game_info', key: 'scene', value: 'in_game' });
  assert.equal(session.status.state, 'idle');
  assert.equal(sockets.length, count);

  session.handleInfo({ feature: 'game_info', key: 'scene', value: 'MainMenu' });
  session.handleInfo({ feature: 'game_info', key: 'scene', value: 'CharacterSelectPersistentLevel' });
  assert.equal(session.status.state, 'connecting');
  assert.equal(sockets.length, count + 1);

  const next = sockets.at(-1);
  next.open();
  assert.equal('matchSecret' in next.sent[0], false);
});

test('a rejected logon shows the reason and stays disconnected', () => {
  const { session, sockets } = createSession();

  session.handleInfo({ feature: 'game_info', key: 'scene', value: 'CharacterSelectPersistentLevel' });
  const socket = sockets[0];
  socket.open();
  socket.receive({ accepted: false, reason: 'Auth key rejected.' });

  assert.deepEqual(session.status, { state: 'idle', error: 'Auth key rejected.', warning: null });
  assert.equal(socket.readyState, 3);
});

test('a manual connect without settings stays idle with an error', () => {
  const session = new Session({
    clientVersion: '0.1.0',
    allowInsecure: false,
    createSocket: () => {
      throw new Error('should not create a socket');
    }
  });

  session.connect();

  assert.deepEqual(session.status, {
    state: 'idle',
    error: 'Save connection settings before connecting.',
    warning: null
  });
});

test('connects when settings arrive after an automatic trigger', () => {
  const sockets = [];
  const session = new Session({
    clientVersion: '0.1.0',
    allowInsecure: false,
    createSocket: (url) => {
      const socket = new FakeSocket(url);
      sockets.push(socket);
      return socket;
    }
  });

  session.handleInfo({ feature: 'game_info', key: 'scene', value: 'CharacterSelectPersistentLevel' });
  assert.equal(session.status.state, 'idle');
  assert.match(session.status.error, /settings/i);

  session.setConfig(config);

  assert.equal(session.status.state, 'connecting');
  assert.equal(sockets.length, 1);
});

test('does not auto-connect when settings arrive after a manual attempt', () => {
  const sockets = [];
  const session = new Session({
    clientVersion: '0.1.0',
    allowInsecure: false,
    createSocket: (url) => {
      const socket = new FakeSocket(url);
      sockets.push(socket);
      return socket;
    }
  });

  session.connect();
  assert.equal(session.status.state, 'idle');

  session.setConfig(config);

  assert.equal(session.status.state, 'idle');
  assert.equal(sockets.length, 0);
});

test('rejects non-TLS unless the dev flag allows a loopback host', () => {
  const secureOnly = createSession({
    config: { ...config, serverUrl: 'http://127.0.0.1:3000' }
  });
  secureOnly.session.connect();
  assert.equal(secureOnly.session.status.state, 'idle');
  assert.match(secureOnly.session.status.error, /HTTPS or WSS/);
  assert.equal(secureOnly.sockets.length, 0);

  const insecure = createSession({
    allowInsecure: true,
    config: { ...config, serverUrl: 'http://127.0.0.1:3000' }
  });
  insecure.session.connect();
  assert.equal(insecure.session.status.state, 'connecting');
  assert.equal(insecure.sockets[0].url, 'ws://127.0.0.1:3000/');
});

test('an automatic session stops when the game returns to the menu', () => {
  const { session, sockets } = createSession();
  goLive(session, sockets);

  session.handleInfo({ feature: 'game_info', key: 'scene', value: 'MainMenu' });

  assert.equal(session.status.state, 'idle');
  assert.equal(sockets[0].readyState, 3);
});

test('a manual session stays live in the menu', () => {
  const { session, sockets } = createSession();

  session.connect();
  const socket = sockets[0];
  socket.open();
  socket.receive(accepted);
  session.handleInfo({ feature: 'game_info', key: 'scene', value: 'MainMenu' });

  assert.equal(session.status.state, 'live');
  assert.equal(socket.readyState, 1);
});

test('a match_start does not connect while in the practice range', () => {
  const { session, sockets } = createSession();

  session.handleInfo({ feature: 'game_info', key: 'scene', value: 'Range' });
  session.handleEvent({ feature: 'match_info', key: 'match_start', value: null });

  assert.equal(session.status.state, 'idle');
  assert.equal(sockets.length, 0);
});

test('does not reuse a previous round after a new match', () => {
  const { session, sockets } = createSession();
  goLive(session, sockets);
  session.handleInfo({ feature: 'match_info', key: 'round_number', value: '5' });
  session.handleInfo({ feature: 'match_info', key: 'round_phase', value: 'game_end' });
  session.handleInfo({ feature: 'game_info', key: 'scene', value: 'MainMenu' });
  assert.equal(session.status.state, 'idle');

  session.handleInfo({ feature: 'game_info', key: 'scene', value: 'CharacterSelectPersistentLevel' });
  const next = sockets.at(-1);
  next.open();
  next.receive(accepted);
  const before = next.sent.length;

  session.handleInfo({ feature: 'match_info', key: 'round_number', value: '1' });
  assert.equal(next.sent.slice(before).some((event) => event.type === 'round'), false);

  session.handleInfo({ feature: 'match_info', key: 'round_phase', value: 'shopping' });
  const round = next.sent.slice(before).find((event) => event.type === 'round');
  assert.deepEqual(round.payload, { number: 1, phase: 'shopping' });
});

test('does not emit a new round with the previous phase', () => {
  const { session, sockets } = createSession();
  const socket = goLive(session, sockets);

  session.handleInfo({ feature: 'match_info', key: 'round_number', value: '1' });
  session.handleInfo({ feature: 'match_info', key: 'round_phase', value: 'shopping' });
  session.handleInfo({ feature: 'match_info', key: 'round_phase', value: 'combat' });
  session.handleInfo({ feature: 'match_info', key: 'round_phase', value: 'end' });

  const before = socket.sent.length;
  session.handleInfo({ feature: 'match_info', key: 'round_number', value: '2' });
  session.handleInfo({ feature: 'match_info', key: 'round_phase', value: 'game_start' });

  assert.equal(
    socket.sent.slice(before).filter((event) => event.type === 'round').length,
    0,
    'round 2 must wait for a known phase'
  );

  session.handleInfo({ feature: 'match_info', key: 'round_phase', value: 'shopping' });
  const round = socket.sent.slice(before).find((event) => event.type === 'round');
  assert.deepEqual(round.payload, { number: 2, phase: 'shopping' });
});

class FakeOutbox {
  constructor() {
    this.saved = [];
    this.cleared = 0;
  }

  load() {
    return Promise.resolve(null);
  }

  save(state) {
    this.saved.push({
      serverUrl: state.serverUrl,
      groupCode: state.groupCode,
      matchSecret: state.matchSecret,
      eventIds: state.events.map((event) => event.eventId)
    });
  }

  clear() {
    this.cleared += 1;
    this.saved.push({ cleared: true });
  }

  last() {
    return this.saved.at(-1);
  }
}

function storedEvent(eventId) {
  return {
    protocolVersion: 1,
    eventId,
    type: 'scene',
    capturedAt: new Date().toISOString(),
    payload: { scene: 'in_game' }
  };
}

function storedSession(matchSecret, events) {
  return {
    serverUrl: config.serverUrl,
    groupCode: config.groupCode,
    matchSecret,
    events
  };
}

test('buffers events through an outage and flushes them in order after re-logon', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const outbox = new FakeOutbox();
  const { session, sockets, changes } = createSession({ outbox });
  const first = goLive(session, sockets);

  first.close();
  assert.equal(session.status.state, 'reconnecting');
  session.handleInfo({ feature: 'match_info', key: 'round_number', value: '2' });
  session.handleInfo({ feature: 'match_info', key: 'round_phase', value: 'combat' });
  assert.equal(session.emitManual('timeout_right'), 'queued');
  const buffered = outbox.last().eventIds.slice();

  t.mock.timers.tick(1000);
  assert.equal(sockets.length, 2);
  const second = sockets[1];
  second.open();
  assert.equal(second.sent[0].matchSecret, 'match-secret');
  second.receive(accepted);

  assert.equal(session.status.state, 'live');
  assert.deepEqual(
    second.sent.slice(1).map((event) => event.eventId),
    buffered,
    'every buffered event is replayed in capture order'
  );
  assert.ok(changes.some((status) => status.state === 'reconnecting'));
});

test('backs off from 1 s to a 10 s cap between reconnect attempts', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { session, sockets } = createSession();
  goLive(session, sockets).close();

  const delays = [1000, 2000, 4000, 8000, 10000];
  for (const delay of delays) {
    assert.equal(sockets.length, delays.indexOf(delay) + 1);
    t.mock.timers.tick(delay - 1);
    assert.equal(sockets.length, delays.indexOf(delay) + 1);
    t.mock.timers.tick(1);
    sockets.at(-1).close();
  }
});

test('restores a stored session and resumes with the match secret', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const outbox = new FakeOutbox();
  const { session, sockets } = createSession({ outbox });

  session.restore(storedSession('restored-secret', [storedEvent('stored-1')]));
  session.resume();
  assert.equal(session.status.state, 'connecting');

  const socket = sockets[0];
  socket.open();
  assert.equal(socket.sent[0].matchSecret, 'restored-secret');
  socket.receive(accepted);

  assert.equal(session.status.state, 'live');
  assert.deepEqual(
    socket.sent.slice(1).map((event) => event.eventId),
    ['stored-1']
  );
});

test('discards the secret and outbox when the match ends', () => {
  const outbox = new FakeOutbox();
  const { session, sockets } = createSession({ outbox });
  goLive(session, sockets);

  session.handleInfo({ feature: 'match_info', key: 'round_phase', value: 'game_end' });
  session.handleInfo({ feature: 'game_info', key: 'scene', value: 'MainMenu' });

  assert.equal(session.status.state, 'idle');
  assert.ok(outbox.cleared > 0);
  assert.deepEqual(outbox.last(), { cleared: true });

  session.connect();
  const next = sockets.at(-1);
  next.open();
  assert.equal('matchSecret' in next.sent[0], false);
});

test('a rejected resume discards the stored secret and retries with a fresh Match', () => {
  const outbox = new FakeOutbox();
  const { session, sockets } = createSession({ outbox });
  session.restore(storedSession('stale-secret', [storedEvent('stale-1')]));

  session.resume();
  sockets[0].open();
  sockets[0].receive({ accepted: false, reason: 'Match Secret rejected or missing.' });

  assert.equal(session.status.state, 'connecting');
  assert.deepEqual(outbox.last(), { cleared: true });
  assert.equal(sockets.length, 2);

  const next = sockets[1];
  next.open();
  assert.equal('matchSecret' in next.sent[0], false);
  next.receive(accepted);
  assert.equal(session.status.state, 'live');
});

test('keeps retrying a resume while the server still sees the old socket', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const outbox = new FakeOutbox();
  const { session, sockets } = createSession({ outbox });
  session.restore(storedSession('old-secret', []));

  session.resume();
  sockets[0].open();
  sockets[0].receive({
    accepted: false,
    reason: 'Another Observer is already logged on for this group code.'
  });

  assert.equal(session.status.state, 'reconnecting');
  assert.match(session.status.error, /Another Observer/);

  t.mock.timers.tick(1000);
  assert.equal(sockets.length, 2);
  sockets[1].open();
  sockets[1].receive(accepted);

  assert.equal(session.status.state, 'live');
  assert.equal(sockets[1].sent[0].matchSecret, 'old-secret');
});

test('does not restore a secret saved for another group', () => {
  const outbox = new FakeOutbox();
  const { session, sockets } = createSession({ outbox });
  session.restore({
    serverUrl: config.serverUrl,
    groupCode: 'other_group',
    matchSecret: 'other-secret',
    events: [storedEvent('other-1')]
  });

  assert.deepEqual(outbox.last(), { cleared: true });
  session.connect();
  const socket = sockets[0];
  socket.open();
  assert.equal('matchSecret' in socket.sent[0], false);
});

test('changing the group code drops a live session and its outbox', () => {
  const outbox = new FakeOutbox();
  const { session, sockets } = createSession({ outbox });
  goLive(session, sockets);

  session.setConfig({ ...config, groupCode: 'other_group' });

  assert.equal(session.status.state, 'idle');
  assert.deepEqual(outbox.last(), { cleared: true });

  session.connect();
  const socket = sockets.at(-1);
  socket.open();
  assert.equal('matchSecret' in socket.sent[0], false);
  assert.equal(socket.sent[0].groupCode, 'other_group');
});

test('manual actions emit ingest events only while a session is active', () => {
  const { session, sockets } = createSession();
  assert.equal(session.emitManual('tech_pause_toggle'), 'none');

  const socket = goLive(session, sockets);
  const before = socket.sent.length;
  assert.equal(session.emitManual('timeout_left'), 'sent');

  const manual = socket.sent.slice(before).find((event) => event.type === 'manual');
  assert.deepEqual(manual.payload, { action: 'timeout_left' });
});

test('warns and drops the oldest events past the outbox limit', () => {
  let lastLength = 0;
  const outbox = {
    load: async () => null,
    save: (state) => { lastLength = state.events.length; },
    clear() {}
  };
  const { session, sockets } = createSession({ outbox });
  const socket = goLive(session, sockets);
  socket.close();

  for (let index = 0; index < 10001; index += 1) {
    session.handleInfo({ feature: 'me', key: 'health', value: String(index) });
  }

  assert.equal(lastLength, 10000);
  assert.match(session.status.warning, /dropped/i);
  session.disconnect();
});
