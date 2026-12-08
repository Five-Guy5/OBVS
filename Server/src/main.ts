import type { Server } from "node:http";

import type { WebSocketServer } from "ws";

import { startAdminServer } from "./admin.js";
import { createBroadcaster, startBroadcastServer } from "./broadcast.js";
import { DEFAULT_PRODUCTION, loadConfig } from "./config.js";
import { loadRootEnv } from "./env.js";
import { startIngestServer } from "./ingest.js";
import { Observability } from "./observability.js";
import { MatchRegistry } from "./registry.js";
import { GroupStore } from "./store.js";

loadRootEnv();
const config = loadConfig();
const observability = new Observability();
const host = config.host ?? "127.0.0.1";
const servers: WebSocketServer[] = [];
let admin: Server | null = null;
let store: GroupStore | null = null;

try {
  const groupStore = new GroupStore(
    config.dataDir ?? null,
    config.production ?? DEFAULT_PRODUCTION,
    config.maxSeriesOnlyGroups,
  );
  store = groupStore;
  // Captured at Match creation so replaying its events stays deterministic.
  const registry = new MatchRegistry((groupCode) => groupStore.production(groupCode).timeout);
  const ingest = await startIngestServer(config, registry, observability);
  servers.push(ingest);
  const broadcaster = createBroadcaster(config, registry, groupStore, observability);
  const broadcast = await startBroadcastServer(config, broadcaster);
  servers.push(broadcast);

  const access = config.authKey === null ? "open ingest" : "auth key required";
  console.log(`OBVS ingest listening on ${host}:${portOf(ingest)} (${access})`);
  console.log(`OBVS broadcast listening on ${host}:${portOf(broadcast)}`);

  // Without a key the config API stays off: config edits are never unauthenticated.
  if (config.adminKey) {
    admin = await startAdminServer(
      config,
      groupStore,
      config.adminKey,
      registry,
      observability,
      broadcaster,
    );
    console.log(
      `OBVS admin UI listening on ${host}:${portOf(admin)} ` +
        "(/admin, /live, /broadcast, /ingest)",
    );
  } else {
    console.log("OBVS config API off (set OBVS_ADMIN_KEY to enable it)");
  }
} catch (error) {
  // Usually a port already in use or an unwritable data directory; say which before exiting.
  const message = error instanceof Error ? error.message : String(error);
  console.error(`[server] failed to start: ${message}`);
  await closeAll();
  process.exit(1);
}

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    console.log(`[server] ${signal} received, shutting down`);
    void closeAll().then(() => process.exit(0));
  });
}

/** `close()` waits for open sockets, so terminate them first. */
async function closeAll(): Promise<void> {
  const closing = servers.map(
    (server) =>
      new Promise<void>((resolve) => {
        for (const client of server.clients) {
          client.terminate();
        }
        server.close(() => resolve());
      }),
  );

  if (admin !== null) {
    const http = admin;
    http.closeAllConnections();
    closing.push(new Promise<void>((resolve) => http.close(() => resolve())));
  }

  await Promise.all(closing);
  // Last attempt at any Series result still waiting on a failed write.
  store?.flush();
}

function portOf(server: WebSocketServer | Server): number | string {
  const address = server.address();
  return typeof address === "object" && address !== null ? address.port : String(address);
}
