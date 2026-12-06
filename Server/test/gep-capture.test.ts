import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";

import type { IngestEvent } from "@obvs/protocol";

import { GepCapture } from "../src/gep-capture.js";

function rawEvent(eventId: string): IngestEvent {
  return {
    protocolVersion: 1,
    eventId,
    type: "gep.raw",
    capturedAt: "2026-12-06T00:00:00.000Z",
    payload: {
      feature: "match_info",
      key: "round_number",
      value: 1,
      timestamp: "2026-12-06T00:00:00.000Z",
    },
  };
}

function tempDir(): string {
  return mkdtempSync(join(tmpdir(), "obvs-capture-"));
}

describe("GEP capture", () => {
  it("writes accepted events as JSONL and flushes on close", async () => {
    const directory = tempDir();
    try {
      const capture = new GepCapture({ directory });
      capture.write("bo3-live-01", rawEvent("one"));
      capture.write("bo3-live-01", rawEvent("two"));
      await capture.close();

      const files = readdirSync(directory);
      assert.equal(files.length, 1);
      assert.match(files[0]!, /^gep-capture-bo3-live-01-.*\.jsonl$/);

      const lines = readFileSync(join(directory, files[0]!), "utf8").trim().split("\n");
      assert.equal(lines.length, 2);
      assert.equal(JSON.parse(lines[0]!).eventId, "one");
      assert.equal(JSON.parse(lines[1]!).eventId, "two");
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("keeps one file per group code", async () => {
    const directory = tempDir();
    try {
      const capture = new GepCapture({ directory });
      capture.write("group-a", rawEvent("a"));
      capture.write("group-b", rawEvent("b"));
      await capture.close();

      const files = readdirSync(directory).sort();
      assert.equal(files.length, 2);
      assert.match(files[0]!, /^gep-capture-group-a-/);
      assert.match(files[1]!, /^gep-capture-group-b-/);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("stops at the size cap without throwing", async () => {
    const directory = tempDir();
    try {
      const capture = new GepCapture({ directory, maxBytes: 100 });
      capture.write("bo3-live-01", rawEvent("one"));
      capture.write("bo3-live-01", rawEvent("two"));
      await capture.close();

      const files = readdirSync(directory);
      assert.equal(files.length, 1);
      assert.equal(readFileSync(join(directory, files[0]!), "utf8"), "");
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});
