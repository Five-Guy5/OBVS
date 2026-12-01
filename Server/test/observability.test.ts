import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { Observability, redactText, redactValue } from "../src/observability.js";

describe("observability log", () => {
  it("redacts auth keys, Match Secrets, and bearer credentials", () => {
    const observability = new Observability();
    observability.log("error", "test.error", {
      message: "Authorization: Bearer top-secret",
      data: {
        authKey: "server-key",
        matchSecret: "match-secret",
        safe: "kept",
      },
    });

    const [entry] = observability.recent();
    assert.ok(entry);
    assert.doesNotMatch(entry.message ?? "", /top-secret/);
    assert.deepEqual(entry.data, {
      authKey: "[redacted]",
      matchSecret: "[redacted]",
      safe: "kept",
    });
    assert.doesNotMatch(redactText("authKey=server-key"), /server-key/);
    assert.deepEqual(redactValue({ nested: { matchSecret: "match-secret" } }), {
      nested: { matchSecret: "[redacted]" },
    });
  });

  it("redacts secrets registered at runtime, including short keys", () => {
    const observability = new Observability();
    observability.addSecret("runtime-secret");
    observability.addSecret("k1");
    observability.log("error", "test.error", {
      message: "failed with runtime-secret and k1",
      data: { detail: "value runtime-secret" },
    });

    const [entry] = observability.recent();
    assert.doesNotMatch(JSON.stringify(entry), /runtime-secret|k1/);
    assert.match(JSON.stringify(entry), /\[redacted\]/);
  });

  it("keeps only the newest entries within its retention bound", () => {
    const observability = new Observability({ maxLogs: 3 });

    for (let index = 0; index < 10; index += 1) {
      observability.log("info", `line-${index}`);
    }

    const logs = observability.recent({ limit: 10 });
    assert.equal(logs.length, 3);
    assert.deepEqual(logs.map((entry) => entry.event), ["line-7", "line-8", "line-9"]);
  });

  it("computes event counts and rates without mixing groups", () => {
    const observability = new Observability();

    for (let index = 0; index < 10; index += 1) {
      observability.recordEvent("group_a", "shop", 1_000);
    }
    for (let index = 0; index < 5; index += 1) {
      observability.recordEvent("group_b", "shop", 1_000);
    }

    assert.equal(observability.eventCount("group_a"), 10);
    assert.equal(observability.eventCount("group_b"), 5);
    assert.equal(observability.eventRatePerSecond("group_a", 1_000), 1);
    assert.equal(observability.eventRatePerSecond("group_b", 1_000), 0.5);
    assert.equal(observability.eventRatePerSecond(null, 1_000), 1.5);
    assert.equal(observability.eventRatePerSecond("group_a", 12_000), 0);
  });

  it("coalesces event-count log lines per group per second", () => {
    const observability = new Observability();

    observability.recordEvent("group_a", "shop", 1_000);
    observability.recordEvent("group_a", "score", 1_000);
    observability.recordEvent("group_b", "kill", 1_000);

    const counts = observability.recent().filter((entry) => entry.event === "event.count");
    assert.equal(counts.length, 2);
    assert.deepEqual(counts.find((entry) => entry.groupCode === "group_a")?.data, {
      count: 2,
      types: { shop: 1, score: 1 },
      total: 2,
    });

    observability.recordEvent("group_a", "kill", 2_000);
    assert.equal(
      observability.recent().filter((entry) => entry.event === "event.count").length,
      3,
    );
  });

  it("measures ingest-to-broadcast latency from the oldest waiting event", () => {
    const observability = new Observability();

    observability.ingestReceived("group_a", 1_000);
    observability.ingestReceived("group_a", 1_020);
    observability.broadcastPushed("group_a", 1_042);
    assert.deepEqual(observability.latency("group_a"), { lastMs: 42, averageMs: 42 });

    // A config-only push has no waiting event and must not add a fake sample.
    observability.broadcastPushed("group_a", 2_000);
    assert.deepEqual(observability.latency("group_a"), { lastMs: 42, averageMs: 42 });
    assert.deepEqual(observability.latency("group_b"), { lastMs: null, averageMs: null });

    observability.ingestReceived("group_a", 3_000);
    observability.clearPending("group_a");
    observability.broadcastPushed("group_a", 3_100);
    assert.deepEqual(observability.latency("group_a"), { lastMs: 42, averageMs: 42 });
  });

  it("bounds per-group metrics while keeping pinned keys redactable", () => {
    const observability = new Observability();
    observability.addSecret("pinned-key", true);

    for (let index = 0; index < 1_001; index += 1) {
      observability.recordEvent(`group_${index}`, "shop", 1_000);
    }

    assert.equal(observability.eventCount("group_0"), 0);
    assert.equal(observability.eventCount("group_1000"), 1);

    // Even after many Match Secrets are registered, config keys stay pinned.
    for (let index = 0; index < 600; index += 1) {
      observability.addSecret(`match-secret-${index}`);
    }
    observability.log("error", "test.error", { message: "pinned-key" });
    assert.doesNotMatch(JSON.stringify(observability.recent()), /pinned-key/);
  });

  it("reports warn-level failures as problems", () => {
    const observability = new Observability();
    observability.log("warn", "ingest.event-dropped", { message: "bad frame" });
    observability.log("error", "ingest.apply", { message: "apply failed" });

    const problems = observability.problemLogs(10);
    assert.deepEqual(problems.map((entry) => entry.event), [
      "ingest.event-dropped",
      "ingest.apply",
    ]);
    assert.equal(observability.errorLogs(10).length, 1);
  });

  it("keeps CV metrics bounded to the current pipeline report", () => {
    const observability = new Observability();

    observability.setCvMetrics({ framesSeen: 12, extractionLatencyMs: 34 });
    assert.deepEqual(observability.cvMetrics(), { framesSeen: 12, extractionLatencyMs: 34 });

    observability.setCvMetrics(null);
    assert.equal(observability.cvMetrics(), null);
  });

  it("stores bounded, redacted Client logs per group", () => {
    const observability = new Observability({ maxClientLogs: 2 });
    const tooLarge = "x".repeat(256 * 1024 + 1);

    assert.equal(observability.storeClientLog("group_a", tooLarge).ok, false);
    assert.equal(observability.clientLog("group_a"), null);

    const stored = observability.storeClientLog(
      "group_a",
      "connected\nauthKey=server-key\nmatchSecret=match-secret\n",
      ["server-key", "match-secret"],
    );
    assert.equal(stored.ok, true);
    const record = observability.clientLog("group_a");
    assert.ok(record);
    assert.doesNotMatch(record.text, /server-key|match-secret/);
    assert.match(record.text, /\[redacted\]/);

    observability.storeClientLog("group_b", "only-b");
    observability.storeClientLog("group_c", "only-c");

    // The oldest group is dropped once the Client-log cap is reached.
    assert.equal(observability.clientLog("group_a"), null);
    assert.match(observability.clientLog("group_b")?.text ?? "", /only-b/);
    assert.match(observability.clientLog("group_c")?.text ?? "", /only-c/);
  });
});
