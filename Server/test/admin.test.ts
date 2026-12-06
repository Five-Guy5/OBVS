import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";

import type { BroadcastSnapshot, ProductionConfig } from "@obvs/protocol";

import { startAdminServer } from "../src/admin.js";
import { Broadcaster, type Subscriber } from "../src/broadcast.js";
import { DEFAULT_CAPABILITIES, DEFAULT_PRODUCTION, type ServerConfig } from "../src/config.js";
import { exportProduction } from "../src/production.js";
import { MatchRegistry } from "../src/registry.js";
import { GroupStore } from "../src/store.js";
import { ingestSequence } from "../../Protocol/test/fixtures/index.js";

const ADMIN_KEY = "admin-secret";
const ADMIN_ORIGIN = "https://admin.example.com";
const NOW = "2026-01-01T00:00:00.000Z";
const observer = { name: "Observer", clientVersion: "0.1.0", connectedAt: NOW };
const production: ProductionConfig = {
  ...DEFAULT_PRODUCTION,
  seriesFormat: "BO3",
  teams: [
    { ...DEFAULT_PRODUCTION.teams[0], name: "Missouri S&T", tricode: "MST" },
    DEFAULT_PRODUCTION.teams[1],
  ],
};

const config: ServerConfig = {
  port: 0,
  adminPort: 0,
  adminOrigins: [ADMIN_ORIGIN],
  authKey: null,
  capabilities: DEFAULT_CAPABILITIES,
};

function urlOf(server: Server, path: string): string {
  const address = server.address();
  assert.ok(typeof address === "object" && address !== null);
  return `http://127.0.0.1:${address.port}${path}`;
}

async function startServer(): Promise<{
  server: Server;
  store: GroupStore;
  registry: MatchRegistry;
}> {
  const store = new GroupStore(null, DEFAULT_PRODUCTION);
  const registry = new MatchRegistry();
  const server = await startAdminServer(config, store, ADMIN_KEY, registry);
  return { server, store, registry };
}

function stop(server: Server): Promise<void> {
  server.closeAllConnections();
  return new Promise((resolve) => server.close(() => resolve()));
}

interface ErrorBody {
  error: string;
  details: string[];
}

interface ConfigBody {
  stored: boolean;
  production: ProductionConfig;
}

interface SeriesBody {
  seriesId: string;
  number: number;
  startingWins: [number, number];
  wins: [number, number];
  decided: boolean;
  maps: Array<{ map: string; winningTeamId: number | null; endedAt: string }>;
}

async function bodyOf<T>(response: Response): Promise<T> {
  return (await response.json()) as T;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function request(
  server: Server,
  method: string,
  path: string,
  body?: unknown,
): Promise<Response> {
  return fetch(urlOf(server, path), {
    method,
    headers: {
      Authorization: `Bearer ${ADMIN_KEY}`,
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

function seedSeries(
  store: GroupStore,
  groupCode: string,
  winners: Array<0 | 1 | null>,
): void {
  store.updateSeries(groupCode, () => ({
    number: 1,
    startedAt: NOW,
    maps: winners.map((winningTeamId, index) => ({
      key: `g${index}`,
      map: `map-g${index}`,
      winningTeamId,
      endedAt: NOW,
    })),
    closedKeys: [],
  }));
}

describe("config API", () => {
  let server: Server;
  let store: GroupStore;
  let registry: MatchRegistry;

  /** Authenticated JSON request; `body` is sent as JSON when given. */
  function call(method: string, path: string, body?: unknown): Promise<Response> {
    return request(server, method, path, body);
  }

  before(async () => {
    ({ server, store, registry } = await startServer());
  });

  after(() => stop(server));

  it("rejects requests without the admin key", async () => {
    const missing = await fetch(urlOf(server, "/groups"));
    const wrong = await fetch(urlOf(server, "/groups"), {
      headers: { Authorization: "Bearer wrong" },
    });

    assert.equal(missing.status, 401);
    assert.equal(missing.headers.get("www-authenticate"), "Bearer");
    assert.equal(wrong.status, 401);
    assert.deepEqual(await wrong.json(), { error: "Missing or wrong admin key." });
  });

  it("accepts the auth scheme in any case", async () => {
    const response = await fetch(urlOf(server, "/groups"), {
      headers: { Authorization: `bearer ${ADMIN_KEY}` },
    });

    assert.equal(response.status, 200);
  });

  it("answers CORS preflight from an allowed origin without the key", async () => {
    const response = await fetch(urlOf(server, "/groups/group_1/config"), {
      method: "OPTIONS",
      headers: { Origin: ADMIN_ORIGIN },
    });

    assert.equal(response.status, 204);
    assert.equal(response.headers.get("access-control-allow-origin"), ADMIN_ORIGIN);
    assert.match(response.headers.get("access-control-allow-headers") ?? "", /Authorization/);
  });

  it("refuses any other browser origin before checking its key", async () => {
    const preflight = await fetch(urlOf(server, "/groups"), {
      method: "OPTIONS",
      headers: { Origin: "https://evil.example.com" },
    });
    const request = await fetch(urlOf(server, "/groups"), {
      headers: { Origin: "https://evil.example.com", Authorization: `Bearer ${ADMIN_KEY}` },
    });

    assert.equal(preflight.status, 403);
    assert.equal(preflight.headers.get("access-control-allow-origin"), null);
    assert.equal(request.status, 403);
  });

  it("reads the default config for an unconfigured group", async () => {
    const response = await call("GET", "/groups/group_read/config");

    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.deepEqual(await response.json(), {
      groupCode: "group_read",
      stored: false,
      updatedAt: null,
      production: DEFAULT_PRODUCTION,
    });
  });

  it("creates, updates, and deletes a group's config", async () => {
    const created = await call("PUT", "/groups/group_crud/config", production);
    assert.equal(created.status, 201);
    assert.equal((await bodyOf<ConfigBody>(created)).stored, true);

    const updated = await call("PUT", "/groups/group_crud/config", DEFAULT_PRODUCTION);
    assert.equal(updated.status, 200);
    assert.deepEqual(store.production("group_crud"), DEFAULT_PRODUCTION);

    assert.equal((await call("DELETE", "/groups/group_crud/config")).status, 204);
    assert.equal((await call("DELETE", "/groups/group_crud/config")).status, 404);
    assert.equal(store.config("group_crud"), null);
  });

  it("rejects an invalid config with every problem listed", async () => {
    const response = await call("PUT", "/groups/group_invalid/config", {
      ...production,
      seriesFormat: "BO7",
      extra: true,
    });
    const body = await bodyOf<ErrorBody>(response);

    assert.equal(response.status, 422);
    assert.equal(body.error, "The production config is invalid.");
    assert.equal(body.details.length, 2);
    assert.equal(store.config("group_invalid"), null);
  });

  it("rejects bodies that are not JSON, too large, or the wrong type", async () => {
    const notJson = await fetch(urlOf(server, "/groups/group_1/config"), {
      method: "PUT",
      headers: { Authorization: `Bearer ${ADMIN_KEY}`, "Content-Type": "application/json" },
      body: "{ nope",
    });
    const wrongType = await fetch(urlOf(server, "/groups/group_1/config"), {
      method: "PUT",
      headers: { Authorization: `Bearer ${ADMIN_KEY}`, "Content-Type": "text/plain" },
      body: JSON.stringify(production),
    });
    const tooLarge = await call("PUT", "/groups/group_1/config", { padding: "x".repeat(5_000_000) });

    assert.equal(notJson.status, 400);
    assert.equal(wrongType.status, 415);
    assert.equal(tooLarge.status, 413);
  });

  it("exports a config and imports it into another group", async () => {
    await call("PUT", "/groups/group_from/config", production);

    const exported = await call("GET", "/groups/group_from/config/export");
    const document = await exported.json();
    assert.equal(exported.status, 200);
    assert.match(
      exported.headers.get("content-disposition") ?? "",
      /obvs-config-group_from\.json/,
    );

    const imported = await call("POST", "/groups/group_to/config/import", document);
    assert.equal(imported.status, 201);
    assert.deepEqual(store.production("group_to"), production);
  });

  it("rejects an import that is not an OBVS config export", async () => {
    const response = await call("POST", "/groups/group_bad_import/config/import", production);

    assert.equal(response.status, 422);
    assert.match((await bodyOf<ErrorBody>(response)).details[0]!, /export\.format/);
    assert.equal(store.config("group_bad_import"), null);
  });

  it("lists configured groups", async () => {
    await call("PUT", "/groups/group_listed/config", production);
    const response = await call("GET", "/groups");
    const body = await bodyOf<{ groups: Array<{ groupCode: string }> }>(response);

    assert.ok(body.groups.some((group) => group.groupCode === "group_listed"));
  });

  it("reads and resets a group's Series", async () => {
    const before = await (await call("GET", "/groups/group_series/series")).json();
    assert.deepEqual(before, {
      groupCode: "group_series",
      seriesFormat: "BO1",
      seriesId: "series-group_series",
      number: 1,
      startedAt: null,
      startingWins: [0, 0],
      wins: [0, 0],
      decided: false,
      maps: [],
    });

    const reset = await call("POST", "/groups/group_series/series/reset");
    const body = await bodyOf<SeriesBody>(reset);
    assert.equal(reset.status, 200);
    assert.equal(body.seriesId, "series-group_series");
    assert.equal(body.number, 1);

    const again = await bodyOf<SeriesBody>(await call("POST", "/groups/group_series/series/reset"));
    assert.equal(again.seriesId, "series-group_series-2");

    assert.equal((await call("DELETE", "/groups/group_series/series")).status, 204);
    assert.equal((await call("DELETE", "/groups/group_series/series")).status, 404);
    assert.equal(store.series("group_series"), null);
  });

  it("starts a series with seeded wins and validates them", async () => {
    await call("PUT", "/groups/group_seed/config", { ...production, seriesFormat: "BO3" });

    const response = await call("POST", "/groups/group_seed/series/start", {
      startingWins: [1, 0],
    });
    const body = await bodyOf<SeriesBody>(response);

    assert.equal(response.status, 200);
    assert.deepEqual(body.startingWins, [1, 0]);
    assert.deepEqual(body.wins, [1, 0]);
    assert.equal(body.decided, false);
    assert.deepEqual(store.series("group_seed")?.startingWins, [1, 0]);

    const decidedSeed = await call("POST", "/groups/group_seed/series/start", {
      startingWins: [2, 0],
    });
    assert.equal(decidedSeed.status, 422);
  });

  it("corrects a recorded map winner or draw", async () => {
    store.updateSeries("group_edit", () => ({
      number: 1,
      startedAt: NOW,
      maps: [{ key: "g0", map: "Haven", winningTeamId: 0, endedAt: NOW }],
      closedKeys: [],
    }));

    const response = await call("PATCH", "/groups/group_edit/series/maps/1", { winningTeamId: 1 });
    const body = await bodyOf<SeriesBody>(response);

    assert.equal(response.status, 200);
    assert.equal(body.maps[0]?.winningTeamId, 1);
    assert.deepEqual(body.wins, [0, 1]);
    assert.equal(store.series("group_edit")?.maps[0]?.winningTeamId, 1);

    const draw = await call("PATCH", "/groups/group_edit/series/maps/1", { winningTeamId: null });
    const drawBody = await bodyOf<SeriesBody>(draw);

    assert.equal(draw.status, 200);
    assert.equal(drawBody.maps[0]?.winningTeamId, null);
    assert.deepEqual(drawBody.wins, [0, 0]);
    assert.equal(store.series("group_edit")?.maps[0]?.winningTeamId, null);
  });

  it("deletes one recorded map and recomputes the Series", async () => {
    await call("PUT", "/groups/group_delete/config", production);
    seedSeries(store, "group_delete", [0, 1, 0]);

    const firstResponse = await call("DELETE", "/groups/group_delete/series/maps/3");
    const first = await bodyOf<SeriesBody>(firstResponse);

    assert.equal(firstResponse.status, 200);
    assert.deepEqual(first.maps.map((map) => map.map), ["map-g0", "map-g1"]);
    assert.deepEqual(first.wins, [1, 1]);
    assert.equal(first.decided, false);
    assert.deepEqual(store.series("group_delete")?.maps.map((map) => map.key), ["g0", "g1"]);

    const remaining = await bodyOf<SeriesBody>(
      await call("DELETE", "/groups/group_delete/series/maps/1"),
    );
    assert.deepEqual(remaining.maps.map((map) => map.map), ["map-g1"]);
    assert.deepEqual(remaining.wins, [0, 1]);

    const emptied = await bodyOf<SeriesBody>(
      await call("DELETE", "/groups/group_delete/series/maps/1"),
    );
    assert.deepEqual(emptied.maps, []);
    assert.deepEqual(emptied.wins, [0, 0]);
    assert.equal(emptied.decided, false);
    assert.equal((await call("DELETE", "/groups/group_delete/series/maps/1")).status, 404);
  });

  it("rejects a bad map position or winner without changing the Series", async () => {
    const before = store.series("group_edit");

    for (const body of [null, [], "1", {}, { winningTeamId: 2 }, { winningTeamId: "0" }]) {
      const response = await call("PATCH", "/groups/group_edit/series/maps/1", body);
      assert.equal(response.status, 422);
    }

    const noBody = await call("PATCH", "/groups/group_edit/series/maps/1");
    const missingMap = await call("PATCH", "/groups/group_edit/series/maps/9", {
      winningTeamId: 0,
    });
    const badPosition = await call("DELETE", "/groups/group_edit/series/maps/0");
    const badCode = await call("DELETE", "/groups/bad.code/series/maps/1");

    assert.equal(noBody.status, 415);
    assert.equal(missingMap.status, 404);
    assert.equal(badPosition.status, 404);
    assert.equal(badCode.status, 400);
    assert.deepEqual(store.series("group_edit"), before);
  });

  it("recomputes wins and decided state for BO1, BO3, and BO5", async () => {
    const cases = [
      { group: "group_bo1", format: "BO1", winners: [0], map: 1, winner: 1, wins: [0, 1], decided: true },
      { group: "group_bo3", format: "BO3", winners: [0, 0], map: 2, winner: 1, wins: [1, 1], decided: false },
      { group: "group_bo5", format: "BO5", winners: [0, 1, 0, 1], map: 4, winner: 0, wins: [3, 1], decided: true },
    ] as const;

    for (const entry of cases) {
      await call("PUT", `/groups/${entry.group}/config`, {
        ...DEFAULT_PRODUCTION,
        seriesFormat: entry.format,
      });
      seedSeries(store, entry.group, [...entry.winners]);

      const response = await call("PATCH", `/groups/${entry.group}/series/maps/${entry.map}`, {
        winningTeamId: entry.winner,
      });
      const body = await bodyOf<SeriesBody>(response);

      assert.equal(response.status, 200);
      assert.deepEqual(body.wins, entry.wins);
      assert.equal(body.decided, entry.decided);
    }
  });

  it("recomputes wins and decided state after a delete in BO1, BO3, and BO5", async () => {
    const cases = [
      { group: "group_delete_bo1", format: "BO1", winners: [0], position: 1, wins: [0, 0], decided: false },
      { group: "group_delete_bo3", format: "BO3", winners: [0, 0], position: 2, wins: [1, 0], decided: false },
      { group: "group_delete_bo5", format: "BO5", winners: [0, 1, 0], position: 3, wins: [1, 1], decided: false },
    ] as const;

    for (const entry of cases) {
      await call("PUT", `/groups/${entry.group}/config`, {
        ...DEFAULT_PRODUCTION,
        seriesFormat: entry.format,
      });
      seedSeries(store, entry.group, [...entry.winners]);

      const response = await call("DELETE", `/groups/${entry.group}/series/maps/${entry.position}`);
      const body = await bodyOf<SeriesBody>(response);

      assert.equal(response.status, 200);
      assert.deepEqual(body.wins, entry.wins);
      assert.equal(body.decided, entry.decided);
    }
  });

  it("does not let a held ended Match resurrect a deleted Series", async () => {
    const broadcaster = new Broadcaster(registry, {
      store,
      capabilities: DEFAULT_CAPABILITIES,
    });
    const claim = registry.claim("group_held", observer);
    assert.ok(claim.ok);

    for (const event of ingestSequence) {
      claim.match.append(event);
    }
    assert.equal(broadcaster.snapshot("group_held").series.maps.length, 1);

    assert.equal((await call("DELETE", "/groups/group_held/series")).status, 409);
    assert.equal(store.series("group_held")?.maps.length, 1);

    assert.equal(registry.remove(claim.match), true);
    assert.equal((await call("DELETE", "/groups/group_held/series")).status, 204);
    broadcaster.close();
  });

  it("rejects bad group codes, unknown paths, and wrong methods", async () => {
    const badCode = await call("GET", "/groups/bad.code/config");
    const encoded = await call("GET", "/groups/%41bc/config");
    const unknown = await call("GET", "/nothing");
    const wrongMethod = await call("PATCH", "/groups/group_1/config", production);

    assert.equal(badCode.status, 400);
    assert.equal(encoded.status, 400);
    assert.equal(unknown.status, 404);
    assert.equal(wrongMethod.status, 405);
    assert.equal(wrongMethod.headers.get("allow"), "GET, PUT, DELETE");
  });

  it("pushes the new config to Broadcast subscribers", async () => {
    const broadcaster = new Broadcaster(new MatchRegistry(), {
      store,
      capabilities: DEFAULT_CAPABILITIES,
    });
    const received: BroadcastSnapshot[] = [];
    const subscriber: Subscriber = { send: (data) => received.push(JSON.parse(data)) };
    broadcaster.subscribe("group_live", subscriber);

    await call("PUT", "/groups/group_live/config", production);

    for (let attempt = 0; attempt < 100 && received.length < 2; attempt += 1) {
      await sleep(10);
    }
    assert.equal(received.at(-1)?.production.teams[0].name, "Missouri S&T");
    assert.equal(received.at(-1)?.series.seriesId, "series-group_live");
    broadcaster.close();
  });

  it("pushes a corrected and deleted Series to Broadcast subscribers", async () => {
    const broadcaster = new Broadcaster(registry, {
      store,
      capabilities: DEFAULT_CAPABILITIES,
    });
    const received: BroadcastSnapshot[] = [];
    const subscriber: Subscriber = { send: (data) => received.push(JSON.parse(data)) };

    try {
      broadcaster.subscribe("group_series_push", subscriber);
      seedSeries(store, "group_series_push", [0]);

      const response = await call("PATCH", "/groups/group_series_push/series/maps/1", {
        winningTeamId: 1,
      });
      assert.equal(response.status, 200);

      for (
        let attempt = 0;
        attempt < 100 && received.at(-1)?.series.wins[1] !== 1;
        attempt += 1
      ) {
        await sleep(10);
      }

      assert.deepEqual(received.at(-1)?.series.wins, [0, 1]);
      assert.equal(received.at(-1)?.series.maps[0]?.winningTeamId, 1);

      const removed = await call("DELETE", "/groups/group_series_push/series/maps/1");
      assert.equal(removed.status, 200);

      for (
        let attempt = 0;
        attempt < 100 && received.at(-1)?.series.maps.length !== 0;
        attempt += 1
      ) {
        await sleep(10);
      }

      assert.deepEqual(received.at(-1)?.series.maps, []);
      assert.deepEqual(received.at(-1)?.series.wins, [0, 0]);
    } finally {
      broadcaster.close();
    }
  });

  it("persists a correction and leaves another group's Series alone", async () => {
    const dataDir = mkdtempSync(join(tmpdir(), "obvs-admin-"));

    try {
      const persistent = new GroupStore(dataDir, DEFAULT_PRODUCTION);
      const server = await startAdminServer(config, persistent, ADMIN_KEY, new MatchRegistry());

      try {
        persistent.updateSeries("group_saved", () => ({
          number: 1,
          startedAt: NOW,
          maps: [
            { key: "g0", map: "Haven", winningTeamId: 0, endedAt: NOW },
            { key: "g1", map: "Bind", winningTeamId: 0, endedAt: NOW },
          ],
          closedKeys: [],
        }));
        persistent.updateSeries("group_isolated", () => ({
          number: 1,
          startedAt: NOW,
          maps: [{ key: "g0", map: "Split", winningTeamId: 0, endedAt: NOW }],
          closedKeys: [],
        }));

        const patched = await request(server, "PATCH", "/groups/group_saved/series/maps/1", {
          winningTeamId: 1,
        });
        assert.equal(patched.status, 200);
        assert.equal(
          (await request(server, "DELETE", "/groups/group_saved/series/maps/2")).status,
          200,
        );

        const other = await bodyOf<SeriesBody>(
          await request(server, "GET", "/groups/group_isolated/series"),
        );
        assert.deepEqual(other.maps.map((map) => map.winningTeamId), [0]);
        assert.deepEqual(other.wins, [1, 0]);
      } finally {
        await stop(server);
      }

      const restarted = new GroupStore(dataDir, DEFAULT_PRODUCTION);
      assert.deepEqual(
        restarted.series("group_saved")?.maps.map((map) => [map.key, map.winningTeamId]),
        [["g0", 1]],
      );
      assert.deepEqual(
        restarted.series("group_isolated")?.maps.map((map) => [map.key, map.winningTeamId]),
        [["g0", 0]],
      );
    } finally {
      rmSync(dataDir, { recursive: true, force: true });
    }
  });

  it("exports a config that round-trips through the import endpoint unchanged", async () => {
    const document = exportProduction("elsewhere", production);
    const response = await call("POST", "/groups/group_roundtrip/config/import", document);
    const body = await bodyOf<ConfigBody>(response);

    assert.deepEqual(body.production, production);
  });

  it("ends a live Match on demand and rejects a second end", async () => {
    const claim = registry.claim("group_end", observer);
    assert.ok(claim.ok);
    if (!claim.ok) return;

    const ended = await call("POST", "/groups/group_end/end-map");
    assert.equal(ended.status, 200);
    assert.deepEqual(await ended.json(), { ended: true });
    assert.equal(claim.match.state.ended, true);

    const twice = await call("POST", "/groups/group_end/end-map");
    assert.equal(twice.status, 409);
  });

  it("returns 404 when ending a group with no live Match", async () => {
    const response = await call("POST", "/groups/group_missing/end-map");
    assert.equal(response.status, 404);
  });

  it("clears a stuck Match without restarting the Server", async () => {
    const claim = registry.claim("group_stuck", observer);
    assert.ok(claim.ok);
    if (!claim.ok) return;

    const cleared = await call("DELETE", "/groups/group_stuck/match");
    assert.equal(cleared.status, 204);
    assert.equal(registry.get("group_stuck"), undefined);

    const again = await call("DELETE", "/groups/group_stuck/match");
    assert.equal(again.status, 404);
  });
});

describe("config API rate limit", () => {
  it("does not count wrong keys from a refused browser origin", async () => {
    const { server } = await startServer();

    // A web page the admin visits could otherwise spend the allowance and lock them out.
    try {
      for (let attempt = 0; attempt < 10; attempt += 1) {
        const response = await fetch(urlOf(server, "/groups"), {
          headers: { Origin: "https://evil.example.com", Authorization: "Bearer wrong" },
        });
        assert.equal(response.status, 403);
      }

      const allowed = await fetch(urlOf(server, "/groups"), {
        headers: { Authorization: `Bearer ${ADMIN_KEY}` },
      });
      assert.equal(allowed.status, 200);
    } finally {
      await stop(server);
    }
  });

  it("does not count requests that carry no key", async () => {
    const { server } = await startServer();

    // Any local web page can send these to loopback; they must not lock the admin out.
    try {
      for (let attempt = 0; attempt < 10; attempt += 1) {
        assert.equal((await fetch(urlOf(server, "/groups"))).status, 401);
      }

      const allowed = await fetch(urlOf(server, "/groups"), {
        headers: { Authorization: `Bearer ${ADMIN_KEY}` },
      });
      assert.equal(allowed.status, 200);
    } finally {
      await stop(server);
    }
  });

  it("blocks an IP after five wrong keys, even with the right key", async () => {
    const { server } = await startServer();

    // Closed even when an assertion fails, or the open server keeps the test run alive.
    try {
      for (let attempt = 0; attempt < 5; attempt += 1) {
        const response = await fetch(urlOf(server, "/groups"), {
          headers: { Authorization: "Bearer wrong" },
        });
        assert.equal(response.status, 401);
      }

      const blocked = await fetch(urlOf(server, "/groups"), {
        headers: { Authorization: `Bearer ${ADMIN_KEY}` },
      });
      assert.equal(blocked.status, 429);
    } finally {
      await stop(server);
    }
  });

});

describe("logo asset API", () => {
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl9sAAAAASUVORK5CYII=",
    "base64",
  );
  let server: Server;
  let store: GroupStore;
  let directory: string;

  before(async () => {
    directory = mkdtempSync(join(tmpdir(), "obvs-admin-"));
    store = new GroupStore(directory, DEFAULT_PRODUCTION);
    server = await startAdminServer(
      { ...config, dataDir: directory },
      store,
      ADMIN_KEY,
      new MatchRegistry(),
    );
  });

  after(async () => {
    await stop(server);
    rmSync(directory, { recursive: true, force: true });
  });

  it("uploads and serves a public logo without the admin key", async () => {
    const uploaded = await request(server, "POST", "/groups/group_asset/assets", {
      contentType: "image/png",
      data: png.toString("base64"),
    });
    assert.equal(uploaded.status, 201);
    const body = await uploaded.json() as { path: string };
    assert.match(body.path, /^\/assets\/group_asset\/[0-9a-f-]{36}\.png$/);

    const served = await fetch(urlOf(server, body.path));
    assert.equal(served.status, 200);
    assert.equal(served.headers.get("content-type"), "image/png");
    assert.equal(served.headers.get("cache-control"), "public, max-age=31536000, immutable");
    assert.deepEqual(Buffer.from(await served.arrayBuffer()), png);
  });

  it("rejects a mismatched image type and a missing asset", async () => {
    const mismatch = await request(server, "POST", "/groups/group_asset/assets", {
      contentType: "image/jpeg",
      data: png.toString("base64"),
    });
    assert.equal(mismatch.status, 422);

    const missing = await fetch(urlOf(server, "/assets/group_asset/00000000-0000-0000-0000-000000000000.png"));
    assert.equal(missing.status, 404);
  });
});
