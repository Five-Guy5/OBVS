import assert from "node:assert/strict";
import { once } from "node:events";
import type { Server } from "node:http";
import { after, before, describe, it } from "node:test";

import { PROTOCOL_VERSION } from "@obvs/protocol";
import { WebSocket, type WebSocketServer } from "ws";

import { startAdminServer } from "../src/admin.js";
import { Broadcaster, type Subscriber } from "../src/broadcast.js";
import { DEFAULT_CAPABILITIES, DEFAULT_PRODUCTION, type ServerConfig } from "../src/config.js";
import { startIngestServer } from "../src/ingest.js";
import { Observability } from "../src/observability.js";
import { MatchRegistry } from "../src/registry.js";
import { buildStatus, type StatusReport } from "../src/status.js";
import { GroupStore } from "../src/store.js";
import { ingestSequence } from "../../Protocol/test/fixtures/index.js";

const ADMIN_KEY = "admin-secret";
const SERVER_KEY = "server-secret";
const config: ServerConfig = {
  port: 0,
  adminPort: 0,
  adminOrigins: [],
  authKey: SERVER_KEY,
  capabilities: DEFAULT_CAPABILITIES,
};

function portOf(server: Server | WebSocketServer): number {
  const address = server.address();
  assert.ok(typeof address === "object" && address !== null);
  return address.port;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(condition: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 200 && !condition(); attempt += 1) {
    await sleep(10);
  }

  assert.ok(condition(), "condition was not met in time");
}

interface LoggedOn {
  socket: WebSocket;
  matchSecret: string;
}

async function logon(
  url: string,
  groupCode: string,
  matchSecret?: string,
  clientLog?: string,
): Promise<LoggedOn> {
  const socket = new WebSocket(url);
  await once(socket, "open");
  const reply = once(socket, "message");
  socket.send(
    JSON.stringify({
      protocolVersion: PROTOCOL_VERSION,
      groupCode,
      observerName: "Observer",
      clientVersion: "0.1.0",
      authKey: SERVER_KEY,
      ...(matchSecret === undefined ? {} : { matchSecret }),
      ...(clientLog === undefined ? {} : { clientLog }),
    }),
  );
  const [data] = (await reply) as [Buffer];
  const response = JSON.parse(data.toString()) as { accepted: boolean; matchSecret?: string };
  assert.equal(response.accepted, true);
  assert.ok(response.matchSecret);
  return { socket, matchSecret: response.matchSecret };
}

function matchInfoFrame(eventId: string): string {
  return JSON.stringify({
    protocolVersion: PROTOCOL_VERSION,
    eventId,
    type: "match.info",
    capturedAt: "2026-01-01T00:00:01Z",
    payload: { map: "Haven", gameMode: "Standard" },
  });
}

describe("admin status API", () => {
  let ingest: WebSocketServer;
  let admin: Server;
  let registry: MatchRegistry;
  let observability: Observability;
  let broadcaster: Broadcaster;
  let ingestUrl: string;
  let statusASecret = "";

  function call(path: string, authenticated = true): Promise<Response> {
    return fetch(`http://127.0.0.1:${portOf(admin)}${path}`, {
      headers: authenticated ? { Authorization: `Bearer ${ADMIN_KEY}` } : {},
    });
  }

  before(async () => {
    registry = new MatchRegistry();
    observability = new Observability();
    const store = new GroupStore(null, DEFAULT_PRODUCTION);
    broadcaster = new Broadcaster(registry, {
      store,
      capabilities: DEFAULT_CAPABILITIES,
      observability,
      minPushIntervalMs: 10,
    });
    ingest = await startIngestServer(config, registry, observability);
    admin = await startAdminServer(config, store, ADMIN_KEY, registry, observability, broadcaster);
    ingestUrl = `ws://127.0.0.1:${portOf(ingest)}`;
  });

  after(async () => {
    for (const client of ingest.clients) client.terminate();
    await new Promise<void>((resolve) => ingest.close(() => resolve()));
    admin.closeAllConnections();
    await new Promise<void>((resolve) => admin.close(() => resolve()));
    broadcaster.close();
  });

  it("rejects unauthenticated status, logs, and Client-log downloads", async () => {
    assert.equal((await call("/status", false)).status, 401);
    assert.equal((await call("/logs", false)).status, 401);
    assert.equal((await call("/groups/status_a/client-logs", false)).status, 401);
  });

  it("reports the live Match, Observer, subscribers, event rate, and latency", async () => {
    const { socket, matchSecret } = await logon(ingestUrl, "status_a");
    statusASecret = matchSecret;
    const received: string[] = [];
    const subscriber: Subscriber = { send: (data) => received.push(data) };
    broadcaster.subscribe("status_a", subscriber);

    socket.send(matchInfoFrame("status-event-1"));
    await waitFor(() => registry.get("status_a")?.events.length === 1);
    await waitFor(() => received.length >= 2);

    const response = await call("/status");
    const body = (await response.json()) as StatusReport;
    const match = body.matches.find((entry) => entry.groupCode === "status_a");

    assert.equal(response.status, 200);
    assert.ok(match);
    assert.equal(match.observer.connected, true);
    assert.equal(match.eventCount, 1);
    assert.equal(match.subscribers, 1);
    assert.equal(match.eventRatePerSecond, 0.1);
    assert.ok((match.latency.lastMs ?? -1) >= 0);
    assert.equal(body.components.server.reachable, true);
    assert.equal(body.components.cv.status, "disabled");
    assert.equal(body.components.cv.reachable, null);
    assert.equal(body.totals.matches, 1);
    assert.equal(body.totals.subscribers, 1);

    socket.close();
    await waitFor(() => registry.get("status_a")?.isConnected === false);
  });

  it("returns recent structured logs and redacts secrets", async () => {
    observability.log("error", "test.error", {
      groupCode: "status_a",
      message: "Bearer admin-secret",
      data: { authKey: SERVER_KEY, matchSecret: registry.get("status_a")?.secret },
    });

    const response = await call("/logs?level=error&limit=5");
    const text = await response.text();
    const body = JSON.parse(text) as {
      logs: Array<{ event: string; message: string | null; data: unknown }>;
      retention: { maxLogs: number };
    };

    assert.equal(response.status, 200);
    assert.equal(body.retention.maxLogs, observability.maxLogs);
    assert.ok(body.logs.some((entry) => entry.event === "test.error"));
    assert.doesNotMatch(text, /admin-secret/);
    assert.doesNotMatch(text, new RegExp(registry.get("status_a")!.secret));

    const groupLogs = (await (await call("/logs?groupCode=status_a&limit=500")).json()) as {
      logs: Array<{ event: string }>;
    };
    const events = groupLogs.logs.map((entry) => entry.event);
    assert.ok(events.includes("ingest.logon"));
    assert.ok(events.includes("event.count"));
    assert.ok(events.includes("ingest.disconnect"));
  });

  it("rejects bad log filters", async () => {
    assert.equal((await call("/logs?level=debug")).status, 422);
    assert.equal((await call("/logs?limit=0")).status, 422);
    assert.equal((await call("/logs?groupCode=bad.code")).status, 400);
  });

  it("includes warn-level failures in the status error feed", async () => {
    observability.log("warn", "ingest.event-dropped", {
      groupCode: "status_warn",
      message: "bad frame",
    });

    const body = (await (await call("/status")).json()) as StatusReport;
    assert.ok(body.errors.some((entry) => entry.event === "ingest.event-dropped"));
  });

  it("keeps totals.events equal to the live Match event counts", async () => {
    const claim = registry.claim("status_totals", {
      name: "Observer",
      clientVersion: "0.1.0",
      connectedAt: "2026-01-01T00:00:00Z",
    });
    assert.ok(claim.ok);
    claim.match.append({
      protocolVersion: PROTOCOL_VERSION,
      eventId: "totals-1",
      type: "shop",
      capturedAt: "2026-01-01T00:00:01Z",
      payload: { open: true },
    });

    const before = (await (await call("/status")).json()) as StatusReport;
    assert.equal(
      before.totals.events,
      before.matches.reduce((sum, match) => sum + match.eventCount, 0),
    );

    registry.remove(claim.match);
    const after = (await (await call("/status")).json()) as StatusReport;
    assert.equal(
      after.totals.events,
      after.matches.reduce((sum, match) => sum + match.eventCount, 0),
    );
  });

  it("uploads and downloads a redacted Client log per group", async () => {
    const first = await logon(ingestUrl, "status_a", statusASecret);
    const secret = first.matchSecret;
    first.socket.send(
      JSON.stringify({
        type: "client.logs",
        format: "obvs.client-log",
        version: 1,
        text: `connected group=status_a\nauthKey=${SERVER_KEY}\nmatchSecret=${secret}\n`,
      }),
    );

    await waitFor(() => observability.clientLog("status_a") !== null);
    const response = await call("/groups/status_a/client-logs");
    const text = await response.text();

    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-disposition") ?? "", /obvs-client-status_a\.log/);
    assert.doesNotMatch(text, /server-secret/);
    assert.doesNotMatch(text, new RegExp(secret));
    assert.match(text, /\[redacted\]/);
    first.socket.close();
    await waitFor(() => registry.get("status_a")?.isConnected === false);
  });

  it("keeps two groups' Client logs isolated", async () => {
    const second = await logon(ingestUrl, "status_b", undefined, "only-b");

    const firstText = await (await call("/groups/status_a/client-logs")).text();
    const secondText = await (await call("/groups/status_b/client-logs")).text();

    assert.doesNotMatch(firstText, /only-b/);
    assert.match(secondText, /only-b/);
    assert.doesNotMatch(secondText, /status_a/);
    second.socket.close();
  });

  it("does not store a Client log from a logon with the wrong auth key", async () => {
    const socket = new WebSocket(ingestUrl);
    await once(socket, "open");
    const closed = once(socket, "close");
    socket.send(
      JSON.stringify({
        protocolVersion: PROTOCOL_VERSION,
        groupCode: "status_poison",
        observerName: "Observer",
        clientVersion: "0.1.0",
        authKey: "wrong",
        clientLog: "should-not-be-stored",
      }),
    );
    await closed;

    assert.equal(observability.clientLog("status_poison"), null);
  });

  it("returns 404 when a group has no uploaded Client log", async () => {
    assert.equal((await call("/groups/status_missing/client-logs")).status, 404);
  });
});

describe("status admin data", () => {
  it("includes team identity, roster, and series summary for the selected group", () => {
    const registry = new MatchRegistry();
    const store = new GroupStore(null, DEFAULT_PRODUCTION);
    const claim = registry.claim("status_admin", {
      name: "Observer",
      clientVersion: "0.1.0",
      connectedAt: "2026-01-01T00:00:00Z",
    });
    assert.ok(claim.ok);
    for (const event of ingestSequence) claim.match.append(event);
    store.setProduction("status_admin", {
      ...DEFAULT_PRODUCTION,
      teams: [
        { ...DEFAULT_PRODUCTION.teams[0], name: "Missouri S&T", tricode: "MST" },
        { ...DEFAULT_PRODUCTION.teams[1], name: "Loser Gaming", tricode: "LOSR" },
      ],
    });
    store.updateSeries("status_admin", () => ({
      number: 1,
      startedAt: "2026-01-01T00:00:00Z",
      maps: [{ key: "map-1", map: "Haven", winningTeamId: 0, endedAt: "2026-01-01T01:00:00Z" }],
      closedKeys: [],
    }));

    const status = buildStatus(
      registry,
      new Observability(),
      DEFAULT_CAPABILITIES,
      undefined,
      store,
    );
    const match = status.matches[0];

    assert.ok(match);
    assert.deepEqual(match.teams.map((team) => team.tricode), ["MST", "LOSR"]);
    assert.equal(match.teams[0]?.name, "Missouri S&T");
    assert.ok(match.roster.length > 0);
    assert.ok(match.roster.every((player) => player.puuid.length > 0));
    assert.deepEqual(match.series, { wins: [1, 0], decided: true });
  });
});

describe("status CV states", () => {
  it("marks CV disabled, loading, and ready without inventing metrics", () => {
    const registry = new MatchRegistry();
    const observability = new Observability();
    const disabled = buildStatus(registry, observability, DEFAULT_CAPABILITIES);

    assert.equal(disabled.components.cv.status, "disabled");
    assert.equal(disabled.components.cv.reachable, null);
    assert.equal(disabled.components.cv.framesSeen, null);

    const loading = buildStatus(registry, observability, {
      ...DEFAULT_CAPABILITIES,
      cv: { enabled: true, modelsLoaded: false },
    });
    assert.equal(loading.components.cv.status, "loading");
    assert.equal(loading.components.cv.reachable, true);

    const unreachable = buildStatus(registry, observability, {
      ...DEFAULT_CAPABILITIES,
      cv: { enabled: true, modelsLoaded: true },
    });
    assert.equal(unreachable.components.cv.status, "unreachable");
    assert.equal(unreachable.components.cv.reachable, false);

    observability.setCvMetrics({ framesSeen: 7, extractionLatencyMs: 12 });
    const ready = buildStatus(registry, observability, {
      ...DEFAULT_CAPABILITIES,
      cv: { enabled: true, modelsLoaded: true },
    });
    assert.equal(ready.components.cv.status, "ready");
    assert.equal(ready.components.cv.reachable, true);
    assert.equal(ready.components.cv.framesSeen, 7);
    assert.equal(ready.components.cv.extractionLatencyMs, 12);

    const off = buildStatus(registry, observability, DEFAULT_CAPABILITIES);
    assert.equal(off.components.cv.framesSeen, null);
    assert.equal(off.components.cv.extractionLatencyMs, null);
  });
});
