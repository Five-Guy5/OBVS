import { randomUUID } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import {
  createServer,
  type IncomingMessage,
  type OutgoingHttpHeaders,
  type Server,
  type ServerResponse,
} from "node:http";
import { extname, resolve, sep } from "node:path";

import { PROTOCOL_VERSION, type CapabilityAdvertisement, type TeamId } from "@obvs/protocol";

import type { Broadcaster } from "./broadcast.js";
import { DEFAULT_ADMIN_PORT, DEFAULT_BROADCAST_PORT, type ServerConfig } from "./config.js";
import { LogonLimiter } from "./ingest.js";
import { constantTimeEqual, GROUP_CODE_PATTERN } from "./logon.js";
import { Observability, type LogLevel } from "./observability.js";
import {
  exportProduction,
  parseProductionConfig,
  parseProductionExport,
  type ProductionParseResult,
} from "./production.js";
import type { MatchRegistry } from "./registry.js";
import {
  editMapWinner,
  removeMapResult,
  savedSeriesState,
  winsNeeded,
} from "./series.js";
import { buildStatus } from "./status.js";
import { StoreFullError, type GroupStore } from "./store.js";
import { attachUpgradeProxy } from "./ws-proxy.js";

const MAX_BODY_BYTES = 4 * 1024 * 1024;
const MAX_LOGO_BYTES = 2 * 1024 * 1024;
const HEADERS_TIMEOUT_MS = 5_000;
const REQUEST_TIMEOUT_MS = 10_000;
const GROUP_ROUTE =
  /^\/groups\/([^/]+)\/(config|config\/export|config\/import|series|series\/reset|series\/start|client-logs|assets|end-map|match)$/;
const SERIES_MAP_ROUTE = /^\/groups\/([^/]+)\/series\/maps\/([1-9]\d*)$/;
const ASSET_ROUTE =
  /^\/assets\/([A-Za-z0-9_-]{1,64})\/([0-9a-f-]{36}\.(?:png|jpe?g|webp))$/i;
const LOGO_TYPES = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
} as const;
const LOG_LEVELS: ReadonlySet<LogLevel> = new Set(["info", "warn", "error"]);
const OVERLAY_ROUTES: ReadonlySet<string> = new Set([
  "/live",
  "/leaderboard",
  "/agent-select",
  "/timeout",
  "/autoswitch",
]);
const STATIC_ROUTES = ["/static/", "/fonts/", "/assets/"] as const;
const MIME_TYPES: Readonly<Record<string, string>> = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
};
const IMMUTABLE = "public, max-age=31536000, immutable";

interface Reply {
  status: number;
  body?: unknown;
  binary?: Buffer;
  text?: string;
  headers?: OutgoingHttpHeaders;
}

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly details?: string[],
    readonly headers?: OutgoingHttpHeaders,
  ) {
    super(message);
  }
}

/** Authenticated per-group config CRUD, JSON import/export, Series reset, and status (S.5.1, S.5.3). */
export function startAdminServer(
  config: ServerConfig,
  store: GroupStore,
  adminKey: string,
  registry: MatchRegistry,
  observability = new Observability(),
  broadcaster?: Broadcaster,
): Promise<Server> {
  return new Promise((resolve, reject) => {
    const limiter = new LogonLimiter();
    const allowedOrigins = config.adminOrigins ?? [];
    observability.addSecret(adminKey, true);
    const server = createServer((request, response) => {
      void handleRequest(
        request,
        response,
        store,
        adminKey,
        limiter,
        allowedOrigins,
        registry,
        observability,
        config.capabilities,
        config.frontendDir ?? null,
        broadcaster,
      );
    });

    // Both standalone WS servers stay available; the public origin mirrors them
    // on fixed paths so overlays and a remote Client need no second public port.
    attachUpgradeProxy(server, [
      {
        path: "/broadcast",
        host: internalHost(config.host),
        port: config.broadcastPort ?? DEFAULT_BROADCAST_PORT,
      },
      { path: "/ingest", host: internalHost(config.host), port: config.port },
    ]);

    server.headersTimeout = HEADERS_TIMEOUT_MS;
    server.requestTimeout = REQUEST_TIMEOUT_MS;
    server.once("error", reject);
    server.listen(config.adminPort ?? DEFAULT_ADMIN_PORT, config.host ?? "127.0.0.1", () => {
      server.off("error", reject);
      server.on("error", (error) => {
        console.error(`[admin] server error: ${error.message}`);
      });
      resolve(server);
    });
  });
}

async function handleRequest(
  request: IncomingMessage,
  response: ServerResponse,
  store: GroupStore,
  adminKey: string,
  limiter: LogonLimiter,
  allowedOrigins: readonly string[],
  registry: MatchRegistry,
  observability: Observability,
  capabilities: CapabilityAdvertisement,
  frontendDir: string | null,
  broadcaster?: Broadcaster,
): Promise<void> {
  const ip = request.socket.remoteAddress ?? "unknown";
  const method = request.method ?? "GET";
  const path = pathOf(request);

  // Uploaded team logos are public read-only assets: an OBS image request has
  // no admin key and must not be charged against the config API's auth limit.
  const assetMatch = ASSET_ROUTE.exec(path);
  if (method === "GET" && assetMatch !== null) {
    const reply = assetReply(store, assetMatch[1]!, assetMatch[2]!);
    send(response, reply);
    console.log(`[admin] asset ${ip} ${path} status=${reply.status}`);
    return;
  }

  // The admin app, overlay pages, and their static files are public. API paths
  // still pass through the key check below.
  const staticResult = staticReply(method, path, frontendDir);
  if (staticResult !== null) {
    send(response, staticResult);
    return;
  }

  const auth = authenticate(request, adminKey);
  const { origin } = request.headers;
  const originAllowed =
    origin === undefined || allowedOrigins.includes(origin) || isSameOrigin(origin, request);
  let reply: Reply;

  try {
    // Browsers always send Origin. Refusing unlisted ones before the key is checked means a
    // web page the admin visits can neither use the API nor spend the wrong-key allowance.
    if (!originAllowed) {
      throw new HttpError(403, "This origin may not use the config API.");
    } else if (method === "OPTIONS") {
      reply = {
        status: 204,
        headers: {
          "Access-Control-Allow-Methods": "GET, PUT, POST, PATCH, DELETE, OPTIONS",
          "Access-Control-Allow-Headers": "Authorization, Content-Type",
          "Access-Control-Max-Age": "600",
        },
      };
    } else if (!limiter.allow(ip)) {
      throw new HttpError(429, "Too many failed admin key attempts. Try again in a minute.");
    } else if (auth !== "ok") {
      // Only a wrong key counts: any local web page can send keyless requests to loopback,
      // and counting those would let it lock the admin out.
      if (auth === "wrong") {
        limiter.fail(ip);
      }
      throw new HttpError(401, "Missing or wrong admin key.", undefined, {
        "WWW-Authenticate": "Bearer",
      });
    } else {
      limiter.reset(ip);
      reply = await route(
        method,
        path,
        request,
        store,
        registry,
        observability,
        capabilities,
        broadcaster,
      );
    }
  } catch (error) {
    if (error instanceof HttpError) {
      if (error.status === 401 || error.status === 429) {
        observability.log("warn", "admin.auth", { message: error.message, data: { ip, status: error.status } });
      }

      const body = error.details === undefined
        ? { error: error.message }
        : { error: error.message, details: error.details };
      reply = { status: error.status, body, ...(error.headers ? { headers: error.headers } : {}) };
    } else if (error instanceof StoreFullError) {
      observability.log("error", "admin.store", { message: error.message });
      reply = { status: 507, body: { error: error.message } };
    } else {
      console.error(`[admin] request error ${method} ${path}: ${errorMessage(error)}`);
      observability.log("error", "admin.request", {
        message: errorMessage(error),
        data: { method, path },
      });
      reply = { status: 500, body: { error: "The server could not complete the request." } };
    }
  }

  const cors: OutgoingHttpHeaders = origin !== undefined && originAllowed
    ? {
        "Access-Control-Allow-Origin": origin,
        "Access-Control-Expose-Headers": "Content-Disposition",
      }
    : {};

  send(response, { ...reply, headers: { Vary: "Origin", ...cors, ...reply.headers } });
  console.log(`[admin] request ${ip} ${method} ${path} status=${reply.status}`);

  // Status and log polling must not push event and connection lines out of the ring.
  const requestData = { ip, method, path, status: reply.status };

  if (reply.status >= 400 && reply.status < 500 && reply.status !== 401 && reply.status !== 429) {
    observability.log("warn", "admin.request", { data: requestData });
  } else if (reply.status < 400 && method !== "GET" && method !== "OPTIONS") {
    observability.log("info", "admin.request", { data: requestData });
  }
}

async function route(
  method: string,
  path: string,
  request: IncomingMessage,
  store: GroupStore,
  registry: MatchRegistry,
  observability: Observability,
  capabilities: CapabilityAdvertisement,
  broadcaster?: Broadcaster,
): Promise<Reply> {
  if (path === "/status") {
    allowMethods(method, ["GET"]);
    return {
      status: 200,
      body: buildStatus(registry, observability, capabilities, broadcaster, store),
    };
  }

  if (path === "/logs") {
    allowMethods(method, ["GET"]);
    return { status: 200, body: logView(request, observability) };
  }

  if (path === "/groups") {
    allowMethods(method, ["GET"]);
    return { status: 200, body: { groups: store.groups() } };
  }

  const mapMatch = SERIES_MAP_ROUTE.exec(path);

  if (mapMatch !== null) {
    const groupCode = mapMatch[1]!;
    const index = Number(mapMatch[2]) - 1;

    if (!GROUP_CODE_PATTERN.test(groupCode)) {
      throw new HttpError(400, "Group code must be 1-64 letters, digits, hyphens, or underscores.");
    }

    allowMethods(method, ["PATCH", "DELETE"]);
    const series = store.series(groupCode);

    if (series === null || series.maps[index] === undefined) {
      throw new HttpError(404, "No saved map result at that position.");
    }

    if (method === "DELETE") {
      store.updateSeries(groupCode, (current) =>
        current === null ? null : (removeMapResult(current, index) ?? current),
      );
    } else {
      const winningTeamId = parseWinningTeamId(await readJson(request));
      store.updateSeries(groupCode, (current) =>
        current === null ? null : (editMapWinner(current, index, winningTeamId) ?? current),
      );
    }

    return { status: 200, body: seriesView(store, groupCode) };
  }

  const match = GROUP_ROUTE.exec(path);

  if (match === null) {
    throw new HttpError(404, "No such endpoint.");
  }

  // Group codes never need percent-encoding, so an encoded path fails the pattern below.
  const groupCode = match[1]!;
  const resource = match[2]!;

  if (!GROUP_CODE_PATTERN.test(groupCode)) {
    throw new HttpError(400, "Group code must be 1-64 letters, digits, hyphens, or underscores.");
  }

  switch (resource) {
    case "config":
      allowMethods(method, ["GET", "PUT", "DELETE"]);

      if (method === "GET") {
        return { status: 200, body: configView(store, groupCode) };
      }

      if (method === "PUT") {
        return saveConfig(store, groupCode, parseProductionConfig(await readJson(request)));
      }

      if (!store.deleteProduction(groupCode)) {
        throw new HttpError(404, "No saved config for this group code.");
      }

      return { status: 204 };

    case "config/export":
      allowMethods(method, ["GET"]);
      return {
        status: 200,
        body: exportProduction(groupCode, store.production(groupCode)),
        headers: {
          "Content-Disposition": `attachment; filename="obvs-config-${groupCode}.json"`,
        },
      };

    case "config/import":
      allowMethods(method, ["POST"]);
      return saveConfig(store, groupCode, parseProductionExport(await readJson(request)));

    case "assets": {
      allowMethods(method, ["POST"]);
      const upload = parseLogoUpload(await readJson(request));
      let name: string;
      try {
        name = store.saveAsset(groupCode, upload.extension, upload.bytes);
      } catch {
        throw new HttpError(503, "Logo uploads need a writable server data directory.");
      }
      return {
        status: 201,
        body: { path: `/assets/${groupCode}/${name}` },
      };
    }

    case "end-map": {
      allowMethods(method, ["POST"]);
      const match = registry.get(groupCode);
      if (match === undefined) {
        throw new HttpError(404, "No live Match for this group code.");
      }
      if (match.state.ended) {
        throw new HttpError(409, "This Match has already ended.");
      }
      match.append({
        protocolVersion: PROTOCOL_VERSION,
        eventId: randomUUID(),
        type: "match.end",
        capturedAt: new Date().toISOString(),
        payload: { winningTeamId: null },
      });
      return { status: 200, body: { ended: true } };
    }

    case "match": {
      allowMethods(method, ["DELETE"]);
      const match = registry.get(groupCode);
      if (match === undefined) {
        throw new HttpError(404, "No live Match for this group code.");
      }
      registry.remove(match);
      return { status: 204 };
    }

    case "client-logs": {
      allowMethods(method, ["GET"]);
      const clientLog = observability.clientLog(groupCode);

      if (clientLog === null) {
        throw new HttpError(404, "No Client log uploaded for this group code.");
      }

      return {
        status: 200,
        text: clientLog.text,
        headers: {
          "Content-Type": "text/plain; charset=utf-8",
          "Content-Disposition": `attachment; filename="obvs-client-${groupCode}.log"`,
        },
      };
    }

    case "series":
      allowMethods(method, ["GET", "DELETE"]);

      if (method === "GET") {
        return { status: 200, body: seriesView(store, groupCode) };
      }

      // A held Match can record its ended map again on the next event, resurrecting the Series.
      if (registry.get(groupCode) !== undefined) {
        throw new HttpError(
          409,
          "Cannot delete a Series while a Match is held for this group. " +
            "Reset it now, or delete it after Match removal.",
        );
      }

      if (!store.deleteSeries(groupCode)) {
        throw new HttpError(404, "No saved Series for this group code.");
      }

      return { status: 204 };

    case "series/start": {
      allowMethods(method, ["POST"]);
      const seriesFormat = store.production(groupCode).seriesFormat;
      const startingWins = parseStartingWins(await readJson(request), winsNeeded(seriesFormat));
      store.resetSeries(groupCode, new Date().toISOString(), startingWins);
      return { status: 200, body: seriesView(store, groupCode) };
    }

    default:
      allowMethods(method, ["POST"]);
      store.resetSeries(groupCode);
      return { status: 200, body: seriesView(store, groupCode) };
  }
}

function parseStartingWins(body: unknown, needed: number): [number, number] {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new HttpError(422, "Send a JSON object with startingWins.");
  }

  const { startingWins } = body as Record<string, unknown>;

  if (
    !Array.isArray(startingWins) ||
    startingWins.length !== 2 ||
    !startingWins.every(
      (wins) => Number.isInteger(wins) && (wins as number) >= 0 && (wins as number) < needed,
    )
  ) {
    throw new HttpError(
      422,
      `startingWins must contain two whole numbers from 0 to ${needed - 1}.`,
    );
  }

  return [startingWins[0] as number, startingWins[1] as number];
}

function parseWinningTeamId(body: unknown): TeamId | null {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new HttpError(422, "Send a JSON object with a winningTeamId.");
  }

  const { winningTeamId } = body as Record<string, unknown>;

  if (winningTeamId === null || winningTeamId === 0 || winningTeamId === 1) {
    return winningTeamId;
  }

  throw new HttpError(422, "winningTeamId must be 0, 1, or null.");
}

function saveConfig(
  store: GroupStore,
  groupCode: string,
  parsed: ProductionParseResult,
): Reply {
  if (!parsed.ok) {
    throw new HttpError(422, "The production config is invalid.", parsed.errors);
  }

  const outcome = store.setProduction(groupCode, parsed.production);
  return { status: outcome === "created" ? 201 : 200, body: configView(store, groupCode) };
}

function configView(store: GroupStore, groupCode: string) {
  const saved = store.config(groupCode);

  return {
    groupCode,
    stored: saved !== null,
    updatedAt: saved?.updatedAt ?? null,
    production: store.production(groupCode),
  };
}

/** The saved Series only; the live map is in every Broadcast snapshot. */
function seriesView(store: GroupStore, groupCode: string) {
  const series = store.series(groupCode);
  const seriesFormat = store.production(groupCode).seriesFormat;
  const maps = series?.maps ?? [];
  const startingWins = series?.startingWins ?? [0, 0];
  const state = savedSeriesState(groupCode, series, seriesFormat);

  return {
    groupCode,
    seriesFormat,
    seriesId: state.seriesId,
    number: series?.number ?? 1,
    startedAt: series?.startedAt ?? null,
    startingWins,
    wins: state.wins,
    decided: state.decided,
    maps: maps.map(({ map, winningTeamId, endedAt }) => ({ map, winningTeamId, endedAt })),
  };
}

function logView(request: IncomingMessage, observability: Observability) {
  const url = urlOf(request);
  const rawLimit = url.searchParams.get("limit");
  const rawLevel = url.searchParams.get("level");
  const groupCode = url.searchParams.get("groupCode") ?? undefined;
  let limit = 100;

  if (rawLimit !== null) {
    limit = Number(rawLimit);

    if (!Number.isInteger(limit) || limit < 1) {
      throw new HttpError(422, "limit must be a positive integer.");
    }
  }

  if (rawLevel !== null && !LOG_LEVELS.has(rawLevel as LogLevel)) {
    throw new HttpError(422, 'level must be "info", "warn", or "error".');
  }

  if (groupCode !== undefined && !GROUP_CODE_PATTERN.test(groupCode)) {
    throw new HttpError(400, "Group code must be 1-64 letters, digits, hyphens, or underscores.");
  }

  return {
    logs: observability.recent({
      limit,
      ...(rawLevel === null ? {} : { level: rawLevel as LogLevel }),
      ...(groupCode === undefined ? {} : { groupCode }),
    }),
    retention: { maxLogs: observability.maxLogs },
  };
}

function urlOf(request: IncomingMessage): URL {
  try {
    return new URL(request.url ?? "/", "http://localhost");
  } catch {
    throw new HttpError(400, "The request target is not valid.");
  }
}

function allowMethods(method: string, allowed: readonly string[]): void {
  if (!allowed.includes(method)) {
    throw new HttpError(405, `Use ${allowed.join(" or ")} here.`, undefined, {
      Allow: allowed.join(", "),
    });
  }
}

/** Auth schemes are case-insensitive (RFC 7235); the key itself is compared exactly. */
function authenticate(request: IncomingMessage, adminKey: string): "ok" | "missing" | "wrong" {
  const header = request.headers.authorization;

  if (header === undefined) {
    return "missing";
  }

  const [scheme, key] = header.split(" ");

  return scheme?.toLowerCase() === "bearer" && key !== undefined && constantTimeEqual(adminKey, key)
    ? "ok"
    : "wrong";
}

/** Fixed local target for the public upgrade paths. */
function internalHost(host: string | undefined): string {
  if (host === undefined || host === "" || host === "0.0.0.0") {
    return "127.0.0.1";
  }
  return host === "::" ? "::1" : host;
}

/**
 * Public admin/overlay shell and static files. API paths are deliberately absent,
 * so they still go through the admin-key check.
 */
function staticReply(method: string, path: string, frontendDir: string | null): Reply | null {
  const normalized = path.replace(/\/+$/, "") || "/";

  if (normalized === "/") {
    return { status: 302, headers: { Location: "/admin" } };
  }
  if (normalized === "/admin.html") {
    return { status: 302, headers: { Location: "/admin" } };
  }

  const admin = normalized === "/admin" || normalized.startsWith("/admin/");
  const overlay = OVERLAY_ROUTES.has(normalized);
  const staticPath = STATIC_ROUTES.find((prefix) => path.startsWith(prefix));

  if (!admin && !overlay && staticPath === undefined) {
    return null;
  }
  if (method !== "GET") {
    return { status: 405, headers: { Allow: "GET" } };
  }
  if (frontendDir === null) {
    return missingBuild();
  }

  if (admin) {
    return htmlReply(frontendDir, "admin.html");
  }
  if (overlay) {
    return htmlReply(frontendDir, "index.html");
  }

  return fileReply(frontendDir, path.slice(1));
}

function htmlReply(frontendDir: string, file: string): Reply {
  return serveFile(frontendDir, file, "no-store") ?? missingBuild();
}

function fileReply(frontendDir: string, relative: string): Reply {
  return serveFile(frontendDir, relative, IMMUTABLE) ??
    { status: 404, body: { error: "No such file." } };
}

/** Null when missing; path traversal and directories never resolve to a file. */
function serveFile(frontendDir: string, relative: string, cache: string): Reply | null {
  const root = resolve(frontendDir);
  const file = resolve(root, relative);

  if (file !== root && !file.startsWith(root + sep)) {
    return null;
  }

  try {
    if (!statSync(file).isFile()) {
      return null;
    }

    return {
      status: 200,
      binary: readFileSync(file),
      headers: {
        "Content-Type": MIME_TYPES[extname(file).toLowerCase()] ?? "application/octet-stream",
        "Cache-Control": cache,
      },
    };
  } catch {
    return null;
  }
}

function missingBuild(): Reply {
  return {
    status: 503,
    text: "The Frontend build is missing. Run npm run build -w @obvs/frontend.",
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  };
}

/** Same host counts as same origin; no CORS header is needed for it. */
function isSameOrigin(origin: string, request: IncomingMessage): boolean {
  try {
    const forwarded = request.headers["x-forwarded-host"];
    const forwardedHost = Array.isArray(forwarded) ? forwarded[0] : forwarded;
    const host = forwardedHost?.split(",")[0]?.trim() || request.headers.host;
    return host !== undefined && new URL(origin).host === host;
  } catch {
    return false;
  }
}

function assetReply(store: GroupStore, groupCode: string, name: string): Reply {
  const file = store.assetFile(groupCode, name);
  if (file === null) {
    return { status: 404, body: { error: "No such asset." } };
  }

  let bytes: Buffer;
  try {
    bytes = readFileSync(file);
  } catch {
    return { status: 404, body: { error: "No such asset." } };
  }

  const extension = name.slice(name.lastIndexOf(".") + 1).toLowerCase();
  const contentType = extension === "png"
    ? "image/png"
    : extension === "webp" ? "image/webp" : "image/jpeg";

  return {
    status: 200,
    binary: bytes,
    headers: {
      "Content-Type": contentType,
      "Cache-Control": "public, max-age=31536000, immutable",
    },
  };
}

function parseLogoUpload(input: unknown): {
  extension: "png" | "jpg" | "webp";
  bytes: Buffer;
} {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new HttpError(422, "Send a JSON object with contentType and data.");
  }

  const values = input as Record<string, unknown>;
  const extension = typeof values.contentType === "string"
    ? LOGO_TYPES[values.contentType as keyof typeof LOGO_TYPES]
    : undefined;
  if (extension === undefined) {
    throw new HttpError(422, "contentType must be image/png, image/jpeg, or image/webp.");
  }
  if (typeof values.data !== "string" || !/^[A-Za-z0-9+/]*={0,2}$/.test(values.data)) {
    throw new HttpError(422, "data must be base64-encoded image bytes.");
  }

  const bytes = Buffer.from(values.data, "base64");
  if (bytes.length === 0) {
    throw new HttpError(422, "The logo image is empty.");
  }
  if (bytes.length > MAX_LOGO_BYTES) {
    throw new HttpError(413, "The logo must be at most 2 MB.");
  }
  if (!matchesImageType(bytes, extension)) {
    throw new HttpError(422, "The image bytes do not match the declared content type.");
  }

  return { extension, bytes };
}

function matchesImageType(bytes: Buffer, extension: "png" | "jpg" | "webp"): boolean {
  if (extension === "png") {
    return bytes.length >= 8 &&
      bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  }
  if (extension === "jpg") {
    return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }
  return bytes.length >= 12 &&
    bytes.subarray(0, 4).toString("ascii") === "RIFF" &&
    bytes.subarray(8, 12).toString("ascii") === "WEBP";
}

async function readJson(request: IncomingMessage): Promise<unknown> {
  if (!/^application\/json\b/i.test(request.headers["content-type"] ?? "")) {
    throw new HttpError(415, "Send the body as application/json.");
  }

  const chunks: Buffer[] = [];
  let size = 0;
  let oversized = false;
  // Drain a bounded excess so an ordinary oversized upload receives the 413
  // instead of an ECONNRESET while it is still writing.
  const maxDrain = MAX_BODY_BYTES + 16 * 1024 * 1024;

  try {
    for await (const chunk of request as AsyncIterable<Buffer>) {
      size += chunk.length;

      if (size > MAX_BODY_BYTES) {
        oversized = true;
        if (size > maxDrain) {
          request.destroy();
          break;
        }
        continue;
      }

      chunks.push(chunk);
    }
  } catch {
    if (!oversized) {
      // The client went away mid-upload; that is its problem, not a server error.
      throw new HttpError(400, "The request body was cut off.");
    }
  }

  if (oversized) {
    const limit = `${MAX_BODY_BYTES / 1024} KiB`;
    throw new HttpError(413, `The body must be at most ${limit}.`, undefined, {
      Connection: "close",
    });
  }

  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new HttpError(400, "The body is not valid JSON.");
  }
}

function send(response: ServerResponse, reply: Reply): void {
  if (response.headersSent) {
    return;
  }

  const headers: OutgoingHttpHeaders = {
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    ...reply.headers,
  };

  if (reply.text !== undefined) {
    response.writeHead(reply.status, headers).end(reply.text);
    return;
  }

  if (reply.binary !== undefined) {
    response.writeHead(reply.status, headers).end(reply.binary);
    return;
  }

  if (reply.body === undefined) {
    response.writeHead(reply.status, headers).end();
    return;
  }

  response
    .writeHead(reply.status, { ...headers, "Content-Type": "application/json; charset=utf-8" })
    .end(JSON.stringify(reply.body, null, 2));
}

/** A malformed request target must not throw; it simply matches no route. */
function pathOf(request: IncomingMessage): string {
  try {
    return new URL(request.url ?? "/", "http://localhost").pathname;
  } catch {
    return "/";
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
