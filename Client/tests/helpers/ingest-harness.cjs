'use strict';
// Shared harness for the T5 recovery tests (#30).
//
// FakeIngest models the Server behaviours the Client relies on:
//   S.1.2  events applied in capture-timestamp order, duplicates dropped by eventId
//   S.1.3  live Match state is memory-only (restart() wipes it)
//   S.2.3  same group code + wrong/absent Match Secret while the Match is live is rejected
// It is a MODEL, not the real Server. When the Server lands, swap it for the real
// thing behind the same createSocket seam.

const { Session } = require('../../dist/session.js');

const MATCH_SECRET_REJECTION = 'Match Secret rejected or missing.';
const OTHER_OBSERVER_REJECTION = 'Another Observer is already logged on for this group code.';
const CHARACTER_SELECT = {
  feature: 'game_info', key: 'scene', value: 'CharacterSelectPersistentLevel'
};

const config = {
  serverUrl: 'https://example.test/ingest',
  groupCode: 'group_1',
  displayName: 'Observer',
  authKey: 'secret'
};

class FakeSocket {
  constructor(url, ingest) {
    this.url = url;
    this.ingest = ingest;
    this.readyState = 0;
    this.sent = [];
    this.listeners = new Map();
  }
  addEventListener(type, listener) {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }
  emit(type, event = {}) {
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }
  send(data) {
    const frame = JSON.parse(data);
    this.sent.push(frame);
    this.ingest.onFrame(this, frame);
  }
  close() {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.ingest.sockets.delete(this);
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

class FakeIngest {
  constructor() {
    this.down = false;            // true => connection attempts fail
    this.match = null;            // { secret } while a Match is live
    this.rotateSecret = false;    // issue a fresh secret on every accepted resume
    this.rejectOtherObserver = 0; // answer this many logons with the half-open-socket rejection
    this.sockets = new Set();
    this.logons = [];             // every logon frame, in order
    this.deliveries = [];         // every event frame received, duplicates included
    this.issued = [];             // every Match Secret handed out, in order
    this.byId = new Map();        // idempotent store
  }

  onFrame(socket, frame) {
    if (!('eventId' in frame)) return this.#logon(socket, frame);
    this.deliveries.push(frame);
    if (!this.byId.has(frame.eventId)) this.byId.set(frame.eventId, frame);
  }

  #newSecret() {
    const secret = `secret-${this.issued.length + 1}`;
    this.issued.push(secret);
    return secret;
  }

  #logon(socket, frame) {
    this.logons.push(frame);
    if (this.rejectOtherObserver > 0) {
      this.rejectOtherObserver -= 1;
      return socket.receive({ accepted: false, reason: OTHER_OBSERVER_REJECTION });
    }
    if (this.match === null) {
      // ASSUMPTION: a resume against a Server with no live Match is rejected with the
      // Match Secret reason (alternate flows 4a/4b). Confirm against the real Server.
      if (frame.matchSecret !== undefined) {
        return socket.receive({ accepted: false, reason: MATCH_SECRET_REJECTION });
      }
      this.match = { secret: this.#newSecret() };
    } else if (frame.matchSecret !== this.match.secret) {
      return socket.receive({ accepted: false, reason: MATCH_SECRET_REJECTION });
    } else if (this.rotateSecret) {
      this.match.secret = this.#newSecret();
    }
    this.sockets.add(socket);
    socket.receive({
      accepted: true,
      matchSecret: this.match.secret,
      capabilities: { gep: true, cv: { enabled: false, modelsLoaded: false }, fields: {} }
    });
  }

  /** What Match state looks like Server-side: capture order, no duplicates. */
  applied() {
    return [...this.byId.values()]
      .sort((a, b) => Date.parse(a.capturedAt) - Date.parse(b.capturedAt));
  }

  dropConnections() {
    for (const socket of [...this.sockets]) socket.close();
  }

  /** Server restart: memory-only Match state is gone. */
  restart() {
    this.dropConnections();
    this.match = null;
    this.byId.clear();
  }
}

function createNetwork(ingest) {
  const sockets = [];
  const attempts = []; // Date.now() at every connection attempt (mockable clock)
  return {
    sockets,
    attempts,
    createSocket(url) {
      attempts.push(Date.now());
      if (ingest.down) throw new Error('connect ECONNREFUSED'); // Session treats a throw as a failed attempt
      const socket = new FakeSocket(url, ingest);
      sockets.push(socket);
      return socket;
    },
    pending: () => sockets.filter((socket) => socket.readyState === 0),
    /** Complete the handshake for every socket the Session just created. */
    settle() {
      for (const socket of sockets) if (socket.readyState === 0) socket.open();
    }
  };
}

class SpyOutbox {
  constructor() { this.saved = []; this.cleared = 0; }
  load() { return Promise.resolve(null); }
  save(state) {
    this.saved.push({ matchSecret: state.matchSecret, eventIds: state.events.map((e) => e.eventId) });
  }
  clear() { this.cleared += 1; this.saved.push({ cleared: true }); }
  flush() { return Promise.resolve(); }
  last() { return this.saved.at(-1); }
}

function createHarness(options = {}) {
  const ingest = options.ingest ?? new FakeIngest();
  const net = createNetwork(ingest);
  const changes = [];
  const session = new Session({
    clientVersion: '0.1.0',
    allowInsecure: false,
    createSocket: net.createSocket,
    onChange: (status) => changes.push(status),
    outbox: options.outbox
  });
  session.setConfig(options.config ?? config);
  return {
    session, ingest, net, changes, outbox: options.outbox,
    goLive() {
      session.handleInfo(CHARACTER_SELECT);
      net.settle();
    },
    /**
     * Advance the mocked clock in small steps (Node's mock tick() moves the clock to the end of
     * the window before firing timers, so timers scheduled by callbacks would not cascade in
     * one big tick), then finish any handshakes that started.
     */
    advance(ms, step = 250) {
      for (let left = ms; left > 0; left -= step) {
        options.t.mock.timers.tick(Math.min(step, left));
        net.settle();
      }
    }
  };
}

function storedEvent(eventId, capturedAt = new Date().toISOString()) {
  return {
    protocolVersion: 1, eventId, type: 'scene', capturedAt, payload: { scene: 'in_game' }
  };
}

function storedSession(matchSecret, events) {
  return { serverUrl: config.serverUrl, groupCode: config.groupCode, matchSecret, events };
}

async function waitFor(predicate, timeoutMs = 3_000, message = 'condition') {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${message}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

const diffs = (values) => values.slice(1).map((value, i) => value - values[i]);

module.exports = {
  config, CHARACTER_SELECT, MATCH_SECRET_REJECTION, OTHER_OBSERVER_REJECTION,
  FakeSocket, FakeIngest, SpyOutbox, createHarness, storedEvent, storedSession,
  waitFor, diffs
};