const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, readFileSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

const { createClientLog, redactText, redactValue } = require('../dist/log.js');

test('redacts secrets and bearer credentials', () => {
  assert.doesNotMatch(
    redactText('Authorization: Bearer top-secret'),
    /top-secret/
  );
  assert.doesNotMatch(redactText('authKey=server-key'), /server-key/);
  assert.deepEqual(
    redactValue({ authKey: 'server-key', matchSecret: 'match-secret', safe: 'kept' }),
    { authKey: '[redacted]', matchSecret: '[redacted]', safe: 'kept' }
  );
});

test('redacts secrets registered after creation, including short keys', () => {
  const log = createClientLog();
  log.addSecret('k1');
  log.record('error', 'session.error', 'failed with k1');

  assert.doesNotMatch(JSON.stringify(log.entries()), /k1/);
});

test('keeps a bounded number of entries and a bounded text payload', () => {
  const log = createClientLog({ maxEntries: 3, maxBytes: 400 });
  log.record('info', 'one');
  log.record('info', 'two');
  log.record('info', 'three');
  log.record('info', 'four');

  assert.deepEqual(log.entries().map((entry) => entry.event), ['two', 'three', 'four']);
  assert.ok(Buffer.byteLength(log.text(), 'utf8') <= 400);
});

test('clear drops previous lines when the group changes', () => {
  const directory = mkdtempSync(join(tmpdir(), 'obvs-client-log-'));
  const file = join(directory, 'obvs-client.log');

  try {
    const log = createClientLog({ filePath: () => file });
    log.record('info', 'old.group', 'group_1');
    log.clear();
    log.record('info', 'new.group', 'group_2');

    assert.deepEqual(log.entries().map((entry) => entry.event), ['new.group']);
    assert.doesNotMatch(log.text(), /old\.group/);
    assert.match(log.text(), /new\.group/);
    assert.doesNotMatch(readFileSync(file, 'utf8'), /old\.group/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('writes JSON Lines to the Client log file', () => {
  const directory = mkdtempSync(join(tmpdir(), 'obvs-client-log-'));
  const file = join(directory, 'obvs-client.log');

  try {
    const log = createClientLog({ filePath: () => file });
    log.record('info', 'session.live', 'connected', { groupCode: 'group_1' });

    const lines = readFileSync(file, 'utf8').trim().split('\n');
    assert.equal(lines.length, 1);
    assert.equal(JSON.parse(lines[0]).event, 'session.live');
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
