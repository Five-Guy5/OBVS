'use strict';
// T5 (#30) - recovery verification for US.6: outbox flush, ordered delivery, duplicate
// suppression, 1-10 s backoff, Match Secret resume, and the same through a Client restart.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createFileOutbox } = require('../dist/outbox.js');
const H = require('./helpers/ingest-harness.cjs');

const START = Date.parse('2026-11-30T12:00:00Z');
// Mock the clock as well as timers so capturedAt advances with the simulated outage.
const useFakeClock = (t) => t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: START });
const ids = (events) => events.map((event) => event.eventId);

// ---------------------------------------------------------------- ordered delivery / flush

test('AC.1: a 60 s outage flushes every event in capture order with no duplicates', (t) => {
  useFakeClock(t);
  const outbox = new H.SpyOutbox();
  const h = H.createHarness({ t, outbox });
  h.goLive();
  for (let i = 0; i < 3; i += 1) { h.advance(1_000); h.session.emitManual('timeout_left'); }

  h.ingest.down = true;
  h.ingest.dropConnections();
  assert.equal(h.session.status.state, 'reconnecting');

  for (let i = 0; i < 12; i += 1) {         // one hotkey + one GEP update every 5 s for 60 s
    h.advance(5_000);
    assert.equal(h.session.emitManual('spike_planted'), 'queued');
    h.session.handleInfo({ feature: 'me', key: 'health', value: String(i) });
  }
  assert.equal(h.session.status.state, 'reconnecting', 'still down: nothing may be reported live');

  h.ingest.down = false;
  h.advance(10_000);                         // next attempt is due within the 10 s cap
  assert.equal(h.session.status.state, 'live');

  const expected = outbox.last().eventIds;
  assert.ok(expected.length >= 15, 'pre-outage and outage events are all buffered');

  const flush = h.net.sockets.at(-1).sent.slice(1);      // frames after the logon
  assert.deepEqual(ids(flush), expected, 'replayed in the order they were captured');
  const times = flush.map((event) => Date.parse(event.capturedAt));
  assert.deepEqual(times, [...times].sort((a, b) => a - b), 'capture timestamps never go backwards');

  assert.deepEqual(ids(h.ingest.applied()), expected);
  assert.equal(h.ingest.byId.size, expected.length, 'zero duplicates in Match state');
});

test('duplicate suppression: replays reuse the same event IDs across repeated drops', (t) => {
  useFakeClock(t);
  const outbox = new H.SpyOutbox();
  const h = H.createHarness({ t, outbox });
  h.goLive();

  for (let cycle = 0; cycle < 3; cycle += 1) {
    h.session.emitManual('timeout_right');
    h.ingest.dropConnections();
    h.session.emitManual('tech_pause_toggle');   // captured while disconnected
    h.advance(10_000);
    assert.equal(h.session.status.state, 'live');
  }

  const expected = outbox.last().eventIds;
  assert.equal(h.ingest.byId.size, expected.length);
  assert.deepEqual(ids(h.ingest.applied()), expected);
  assert.ok(h.ingest.deliveries.length > expected.length, 'the Client did re-offer events');

  const frames = new Map();                      // a resent event must be byte-identical
  for (const frame of h.ingest.deliveries) {
    const key = JSON.stringify(frame);
    if (frames.has(frame.eventId)) assert.equal(key, frames.get(frame.eventId));
    else frames.set(frame.eventId, key);
  }
  for (const socket of h.net.sockets) {          // and never twice within one flush
    const sent = ids(socket.sent.filter((frame) => 'eventId' in frame));
    assert.equal(new Set(sent).size, sent.length);
  }
});

// ---------------------------------------------------------------- backoff

test('backoff: 1 s doubling to a 10 s cap, held at the cap for the whole outage', (t) => {
  useFakeClock(t);
  const h = H.createHarness({ t });
  h.goLive();
  h.ingest.down = true;
  h.ingest.dropConnections();
  const droppedAt = Date.now();
  const before = h.net.attempts.length;

  h.advance(60_000);
  const attempts = h.net.attempts.slice(before);
  assert.deepEqual(
    H.diffs([droppedAt, ...attempts]),
    [1000, 2000, 4000, 8000, 10000, 10000, 10000, 10000]
  );
  assert.ok(H.diffs([droppedAt, ...attempts]).every((gap) => gap >= 1000 && gap <= 10000));
  assert.equal(h.session.status.state, 'reconnecting');
});

test('backoff: resets to 1 s after a successful re-logon', (t) => {
  useFakeClock(t);
  const h = H.createHarness({ t });
  h.goLive();
  h.ingest.down = true;
  h.ingest.dropConnections();
  h.advance(30_000);                             // push the delay up to the cap
  h.ingest.down = false;
  h.advance(10_000);
  assert.equal(h.session.status.state, 'live');

  h.ingest.down = true;
  h.ingest.dropConnections();
  const count = h.net.attempts.length;
  h.advance(999);
  assert.equal(h.net.attempts.length, count, 'no attempt before 1 s');
  h.advance(1);
  assert.equal(h.net.attempts.length, count + 1, 'first retry is back at 1 s');
});

// ---------------------------------------------------------------- status

test('AC.2 (Session side): an outage surfaces a "reconnecting" state with a text reason', (t) => {
  useFakeClock(t);
  const h = H.createHarness({ t });
  h.goLive();
  h.ingest.dropConnections();

  assert.equal(h.session.status.state, 'reconnecting');
  assert.equal(typeof h.session.status.error, 'string');
  assert.ok(h.session.status.error.length > 0, 'text, so the UI never relies on colour alone');
});

// AC.2 renderer side (text/icon, not colour alone) lives in recovery-renderer.test.cjs.

// ---------------------------------------------------------------- Match Secret resume

test('resume: re-logon carries the stored Match Secret and returns to live', (t) => {
  useFakeClock(t);
  const h = H.createHarness({ t });
  h.goLive();
  h.ingest.dropConnections();
  h.advance(1_000);

  assert.equal(h.session.status.state, 'live');
  assert.deepEqual(h.ingest.logons.at(-1), {
    protocolVersion: 1, groupCode: 'group_1', observerName: 'Observer',
    clientVersion: '0.1.0', authKey: 'secret', matchSecret: h.ingest.issued[0]
  });
});

test('resume: the Client adopts a rotated Match Secret for the next reconnect', (t) => {
  useFakeClock(t);
  const h = H.createHarness({ t });
  h.ingest.rotateSecret = true;
  h.goLive();
  for (let i = 0; i < 2; i += 1) { h.ingest.dropConnections(); h.advance(1_000); }

  assert.deepEqual(h.ingest.issued, ['secret-1', 'secret-2', 'secret-3']);
  assert.equal(h.ingest.logons[1].matchSecret, 'secret-1');
  assert.equal(h.ingest.logons[2].matchSecret, 'secret-2');
});

test('S.2.3 / 4a: a wrong Match Secret on a live Match is rejected and retried without it', (t) => {
  useFakeClock(t);
  const outbox = new H.SpyOutbox();
  const h = H.createHarness({ t, outbox });
  h.ingest.match = { secret: 'the-real-secret' };
  h.session.restore(H.storedSession('wrong-secret', [H.storedEvent('e1')]));
  h.session.resume();
  h.net.settle();

  assert.equal(h.session.status.state, 'idle');
  assert.equal(h.session.status.error, H.MATCH_SECRET_REJECTION);
  h.advance(60_000);
  assert.equal(h.net.sockets.length, 2, 'a rejected secret is retried once without it');
  assert.equal('matchSecret' in h.ingest.logons[1], false);
  assert.deepEqual(outbox.last(), { cleared: true });
});

test('S.2.3 / 4a: a logon without a Match Secret is rejected while a Match is live', (t) => {
  useFakeClock(t);
  const h = H.createHarness({ t });
  h.ingest.match = { secret: 'the-real-secret' };
  h.session.connect();
  h.net.settle();

  assert.equal(h.session.status.state, 'idle');
  assert.equal(h.session.status.error, H.MATCH_SECRET_REJECTION);
  const count = h.net.sockets.length;
  h.advance(60_000);
  assert.equal(h.net.sockets.length, count, 'a missing secret is not retried');
});

test('4b: a Server restart resumes into a fresh Match rebuilt from the outbox', (t) => {
  useFakeClock(t);
  const outbox = new H.SpyOutbox();
  const h = H.createHarness({ t, outbox });
  h.goLive();
  const oldSecret = h.ingest.issued[0];
  assert.equal(h.session.emitManual('timeout_left'), 'sent');
  assert.equal(h.session.emitManual('timeout_right'), 'sent');
  const buffered = outbox.last().eventIds;

  h.ingest.restart();                            // memory-only state is gone (S.1.3)
  assert.equal(h.session.status.state, 'reconnecting');

  h.advance(1_000);
  assert.equal(h.session.status.state, 'live', 'the Client resumes into a new Match');
  assert.notEqual(h.ingest.match.secret, oldSecret);
  assert.equal(h.ingest.logons.at(-1).matchSecret, oldSecret, 'the resume carried the old secret');
  assert.equal(outbox.last().matchSecret, h.ingest.match.secret, 'the Client adopts the new secret');
  assert.deepEqual(ids(h.ingest.applied()), buffered, 'the outbox rebuilt the Match in order');
  assert.equal(h.ingest.byId.size, buffered.length, 'zero duplicates after the restart replay');
});

test('3b: the Match ending during an outage stops retrying and discards the secret', (t) => {
  useFakeClock(t);
  const outbox = new H.SpyOutbox();
  const h = H.createHarness({ t, outbox });
  h.goLive();
  h.ingest.down = true;
  h.ingest.dropConnections();
  h.advance(3_000);

  h.session.handleInfo({ feature: 'match_info', key: 'round_phase', value: 'game_end' });
  h.advance(2_000);
  assert.equal(h.session.status.state, 'idle');
  const count = h.net.attempts.length;
  h.advance(60_000);
  assert.equal(h.net.attempts.length, count, 'no further attempts');
  assert.deepEqual(outbox.last(), { cleared: true });

  h.ingest.down = false;
  h.session.connect();
  h.net.settle();
  assert.equal('matchSecret' in h.ingest.logons.at(-1), false);
});

test('3a: events older than ten minutes are dropped and the Observer is warned', (t) => {
  useFakeClock(t);
  const outbox = new H.SpyOutbox();
  const h = H.createHarness({ t, outbox });
  h.goLive();
  h.session.emitManual('timeout_left');
  const oldId = outbox.last().eventIds.at(-1);
  assert.ok(oldId);

  h.advance(11 * 60_000, 60_000);
  h.session.emitManual('timeout_right');

  assert.equal(outbox.last().eventIds.includes(oldId), false, 'the expired event is gone');
  assert.equal(outbox.last().eventIds.length, 1, 'only the fresh event remains');
  assert.match(h.session.status.warning, /dropped/i);
});

test('a half-open old socket is retried a bounded number of times, then the secret is kept', (t) => {
  useFakeClock(t);
  const h = H.createHarness({ t });
  h.ingest.match = { secret: 'kept-secret' };
  h.ingest.rejectOtherObserver = 1_000;
  h.session.restore(H.storedSession('kept-secret', []));
  h.session.resume();
  h.net.settle();

  for (let i = 0; i < 20 && h.session.status.state !== 'idle'; i += 1) h.advance(10_000);

  assert.equal(h.session.status.state, 'idle');
  assert.match(h.session.status.error, /Another Observer/);
  assert.ok(h.net.sockets.length <= 13, `gave up after ${h.net.sockets.length} attempts`);

  h.ingest.rejectOtherObserver = 0;              // old socket finally cleared
  h.session.connect();
  h.net.settle();
  assert.equal(h.session.status.state, 'live');
  assert.equal(h.ingest.logons.at(-1).matchSecret, 'kept-secret');
});

// ---------------------------------------------------------------- the same through a Client restart
// Real timers and the real file outbox: a "crash" is a Session that simply stops being used,
// and the restart is a brand-new Session + store reading the same file (what main.ts does).

async function withOutboxFile(run) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'obvs-recovery-'));
  const file = path.join(directory, 'outbox.json');
  const stores = [];
  const open = () => { const store = createFileOutbox(() => file); stores.push(store); return store; };
  try { await run(file, open); }
  finally {
    await Promise.all(stores.map((store) => store.flush())); // no write may outlive the temp dir
    await fs.rm(directory, { recursive: true, force: true });
  }
}

/** Run a live session, drop it, buffer events during the outage, then "crash". */
async function crashDuringOutage(open, ingest) {
  const store = open();
  const first = H.createHarness({ ingest, outbox: store });
  first.goLive();
  first.ingest.dropConnections();
  first.session.emitManual('timeout_left');
  first.session.emitManual('spike_planted');
  first.session.emitManual('tech_pause_toggle');
  await store.flush();
  first.session.disconnect();                    // cancels its timer; no further activity = crash
  return ids(first.ingest.applied());
}

test('restart: resumes with the stored secret and flushes the outage buffer in order', async () => {
  await withOutboxFile(async (file, open) => {
    const ingest = new H.FakeIngest();
    const deliveredBeforeCrash = await crashDuringOutage(open, ingest);
    const secret = ingest.issued[0];

    const store = open();
    const second = H.createHarness({ ingest, outbox: store });
    const stored = await store.load();
    assert.equal(stored.matchSecret, secret);
    assert.equal(stored.events.length, deliveredBeforeCrash.length + 3);

    const startedAt = performance.now();
    assert.equal(second.session.restore(stored), true);
    second.session.resume();
    second.net.settle();
    const resumedIn = performance.now() - startedAt;

    assert.equal(second.session.status.state, 'live');
    assert.ok(resumedIn < 15_000, `AC.3: resumed in ${resumedIn.toFixed(0)} ms`);
    assert.equal(ingest.logons.at(-1).matchSecret, secret);
    assert.deepEqual(ids(ingest.applied()), stored.events.map((event) => event.eventId));
    assert.equal(ingest.byId.size, stored.events.length, 'no duplicates after the restart replay');

    second.session.emitManual('timeout_right');   // new work lands after the replayed history
    assert.equal(ingest.applied().at(-1).payload.action, 'timeout_right');
    second.session.disconnect();
  });
});

test('restart while the ingest is still down: retries with backoff, resumes within 15 s', async () => {
  await withOutboxFile(async (file, open) => {
    const ingest = new H.FakeIngest();
    await crashDuringOutage(open, ingest);

    const store = open();
    const second = H.createHarness({ ingest, outbox: store });
    ingest.down = true;
    const startedAt = performance.now();
    second.session.restore(await store.load());
    second.session.resume();
    assert.equal(second.session.status.state, 'reconnecting');

    setTimeout(() => { ingest.down = false; }, 300);          // ingest recovers during backoff
    await H.waitFor(() => second.net.pending().length > 0, 5_000, 'the 1 s retry');
    second.net.settle();

    assert.equal(second.session.status.state, 'live');
    assert.ok(performance.now() - startedAt < 15_000);
    second.session.disconnect();
  });
});

test('restart with no live Match rebuilds it from the outbox on disk', async () => {
  await withOutboxFile(async (file, open) => {
    const ingest = new H.FakeIngest();
    await crashDuringOutage(open, ingest);
    const oldSecret = ingest.issued[0];
    const storedBefore = await open().load();
    ingest.restart();                                         // Match no longer live Server-side

    const store = open();
    const second = H.createHarness({ ingest, outbox: store });
    second.session.restore(storedBefore);
    second.session.resume();
    second.net.settle();

    assert.equal(second.session.status.state, 'live');
    assert.equal(ingest.logons.at(-1).matchSecret, oldSecret, 'the resume carried the old secret');
    assert.notEqual(ingest.match.secret, oldSecret, 'the Server issued a new secret for the new Match');
    assert.deepEqual(
      ids(ingest.applied()),
      storedBefore.events.map((event) => event.eventId),
      'the buffered history was replayed into the new Match'
    );

    await store.flush();
    const storedAfter = await open().load();
    assert.equal(storedAfter.matchSecret, ingest.match.secret, 'the new secret is persisted');
    assert.deepEqual(
      storedAfter.events.map((event) => event.eventId),
      storedBefore.events.map((event) => event.eventId)
    );
    second.session.disconnect();
  });
});