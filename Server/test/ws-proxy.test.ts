import assert from "node:assert/strict";
import { once } from "node:events";
import type { Server } from "node:http";
import { request as httpRequest } from "node:http";
import { after, before, describe, it } from "node:test";

import { PROTOCOL_VERSION } from "@obvs/protocol";
import { WebSocket, type WebSocketServer } from "ws";

import { startAdminServer } from "../src/admin.js";
import { Broadcaster, startBroadcastServer } from "../src/broadcast.js";
import { DEFAULT_CAPABILITIES, DEFAULT_PRODUCTION, type ServerConfig } from "../src/config.js";
import { startIngestServer } from "../src/ingest.js";
import { Observability } from "../src/observability.js";
import { MatchRegistry } from "../src/registry.js";
import { GroupStore } from "../src/store.js";

const ADMIN_KEY = "admin-secret";

function portOf(server: Server | WebSocketServer): number {
  const address = server.address();
  assert.ok(typeof address === "object" && address !== null);
  return address.port;
}

function stopHttp(server: Server): Promise<void> {
  server.closeAllConnections();
  return new Promise((resolve) => server.close(() => resolve()));
}

async function stopWs(server: WebSocketServer): Promise<void> {
  for (const client of server.clients) client.terminate();
  await new Promise<void>((resolve) => server.close(() => resolve()));
}

function upgradeStatus(port: number, path: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = httpRequest({
      host: "127.0.0.1",
      port,
      path,
      headers: {
        Connection: "Upgrade",
        Upgrade: "websocket",
        "Sec-WebSocket-Version": "13",
        "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ==",
      },
    });
    req.once("response", (response) => {
      resolve(response.statusCode ?? 0);
      response.resume();
    });
    req.once("error", reject);
    req.end();
  });
}

describe("same-origin WebSocket gateway", () => {
  let registry: MatchRegistry;
  let broadcaster: Broadcaster;
  let ingest: WebSocketServer;
  let broadcast: WebSocketServer;
  let admin: Server;
  let adminPort: number;

  before(async () => {
    registry = new MatchRegistry();
    const store = new GroupStore(null, DEFAULT_PRODUCTION);
    broadcaster = new Broadcaster(registry, {
      store,
      capabilities: DEFAULT_CAPABILITIES,
      observability: new Observability(),
      minPushIntervalMs: 10,
    });
    ingest = await startIngestServer(
      { ...baseConfig(), port: 0 },
      registry,
      new Observability(),
    );
    broadcast = await startBroadcastServer(
      { ...baseConfig(), broadcastPort: 0 },
      broadcaster,
    );

    admin = await startAdminServer(
      {
        ...baseConfig(),
        port: portOf(ingest),
        broadcastPort: portOf(broadcast),
      },
      store,
      ADMIN_KEY,
      registry,
    );
    adminPort = portOf(admin);
  });

  after(async () => {
    await stopHttp(admin);
    await stopWs(broadcast);
    await stopWs(ingest);
  });

  it("proxies /broadcast to the Broadcast server", async () => {
    const socket = new WebSocket(
      `ws://127.0.0.1:${adminPort}/broadcast?groupCode=proxy_group`,
    );
    const [data] = (await once(socket, "message")) as [Buffer];
    const snapshot = JSON.parse(data.toString()) as { groupCode: string; protocolVersion: number };

    assert.equal(snapshot.groupCode, "proxy_group");
    assert.equal(snapshot.protocolVersion, PROTOCOL_VERSION);
    socket.close();
  });

  it("proxies /ingest to the Ingest server", async () => {
    const socket = new WebSocket(`ws://127.0.0.1:${adminPort}/ingest`);
    await once(socket, "open");
    const reply = once(socket, "message");
    socket.send(
      JSON.stringify({
        protocolVersion: PROTOCOL_VERSION,
        groupCode: "proxy_ingest",
        observerName: "Observer",
        clientVersion: "0.1.0",
        authKey: null,
      }),
    );
    const [data] = (await reply) as [Buffer];
    const response = JSON.parse(data.toString()) as { accepted: boolean };

    assert.equal(response.accepted, true);
    socket.close();
  });

  it("rejects unknown upgrade paths", async () => {
    assert.equal(await upgradeStatus(adminPort, "/not-a-gateway"), 404);
  });

  it("returns 502 when the internal Broadcast server is down", async () => {
    const offline = await startAdminServer(
      {
        ...baseConfig(),
        port: portOf(ingest),
        broadcastPort: 1,
      },
      new GroupStore(null, DEFAULT_PRODUCTION),
      ADMIN_KEY,
      new MatchRegistry(),
    );

    try {
      assert.equal(await upgradeStatus(portOf(offline), "/broadcast?groupCode=offline"), 502);
    } finally {
      await stopHttp(offline);
    }
  });
});

function baseConfig(): ServerConfig {
  return {
    port: 0,
    adminPort: 0,
    adminOrigins: [],
    authKey: null,
    capabilities: DEFAULT_CAPABILITIES,
    frontendDir: null,
  };
}
