import assert from "node:assert/strict";
import type { Server } from "node:http";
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
}

async function bodyOf<T>(response: Response): Promise<T> {
  return (await response.json()) as T;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe("config API", () => {
  let server: Server;
  let store: GroupStore;
  let registry: MatchRegistry;

  /** Authenticated JSON request; `body` is sent as JSON when given. */
  function call(method: string, path: string, body?: unknown): Promise<Response> {
    return fetch(urlOf(server, path), {
      method,
      headers: {
        Authorization: `Bearer ${ADMIN_KEY}`,
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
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
    const tooLarge = await call("PUT", "/groups/group_1/config", { padding: "x".repeat(300_000) });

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

  it("corrects a recorded map winner", async () => {
    store.updateSeries("group_edit", () => ({
      number: 1,
      startedAt: NOW,
      maps: [{ key: "g0", map: "Haven", winningTeamId: 0, endedAt: NOW }],
      closedKeys: [],
    }));

    const response = await call("PATCH", "/groups/group_edit/series/maps/1", { winningTeamId: 1 });
    const body = await bodyOf<{ maps: Array<{ winningTeamId: number | null }> }>(response);

    assert.equal(response.status, 200);
    assert.equal(body.maps[0]?.winningTeamId, 1);
    assert.equal(store.series("group_edit")?.maps[0]?.winningTeamId, 1);
  });

  it("rejects a bad map position or winner", async () => {
    const badWinner = await call("PATCH", "/groups/group_edit/series/maps/1", {
      winningTeamId: 2,
    });
    const missingMap = await call("PATCH", "/groups/group_edit/series/maps/9", {
      winningTeamId: 0,
    });

    assert.equal(badWinner.status, 422);
    assert.equal(missingMap.status, 404);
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

  it("exports a config that round-trips through the import endpoint unchanged", async () => {
    const document = exportProduction("elsewhere", production);
    const response = await call("POST", "/groups/group_roundtrip/config/import", document);
    const body = await bodyOf<ConfigBody>(response);

    assert.deepEqual(body.production, production);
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
