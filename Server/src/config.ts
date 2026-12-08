import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import type { CapabilityAdvertisement, ProductionConfig } from "@obvs/protocol";

import { DEFAULT_GEP_CAPTURE_MAX_BYTES } from "./gep-capture.js";

export interface ServerConfig {
  port: number;
  /** Null runs open ingest (S.2.1). */
  authKey: string | null;
  capabilities: CapabilityAdvertisement;
  /** Bind address; loopback by default. */
  host?: string;
  /** Maximum WebSocket payload; frames are base64 and need headroom. */
  maxPayloadBytes?: number;
  /** Inactivity window before a disconnected Match is removed (S.4). */
  idleTimeoutMs?: number;
  /** Frontend subscription port, separate from Observer ingest (S.3). */
  broadcastPort?: number;
  /** Broadcast is read-only and unauthenticated, so cap open subscriber sockets. */
  maxSubscribers?: number;
  /** Series kept for groups without saved config; bounds open-ingest storage. */
  maxSeriesOnlyGroups?: number;
  /** Snapshot config for any group without a saved one (S.5.1). */
  production?: ProductionConfig;
  /** Where group config and Series are saved; null keeps them in memory only. */
  dataDir?: string | null;
  /** Config API port, separate from ingest and Broadcast. */
  adminPort?: number;
  /** Bearer key for the config API; null leaves the API switched off. */
  adminKey?: string | null;
  /** Browser origins allowed to call the config API, such as the admin page's own. */
  adminOrigins?: string[];
  /** Opt-in JSONL copy of accepted ingest events for live-test analysis. */
  gepCapture?: boolean;
  /** Capture directory; defaults to <dataDir>/gep-captures. */
  gepCaptureDir?: string | null;
  /** Stop a capture file once it reaches this many bytes. */
  gepCaptureMaxBytes?: number;
  /** Draw the overlay timer instead of leaving Riot's built-in timer visible. */
  useCustomTimer?: boolean;
  /** Built Frontend directory served by the admin server; null disables static hosting. */
  frontendDir?: string | null;
}

/** GEP is the base source; CV stays off until the CV pipeline lands (ADR-0008). */
export const DEFAULT_CAPABILITIES: CapabilityAdvertisement = {
  gep: true,
  cv: {
    enabled: false,
    modelsLoaded: false,
  },
  fields: {},
};

/** Neutral placeholders for any group an admin has not configured. */
export const DEFAULT_PRODUCTION: ProductionConfig = {
  tournament: { name: "OBVS", logoUrl: null, backdropUrl: null },
  teams: [
    { name: "Team A", tricode: "TMA", logoUrl: null, startingSide: "attack" },
    { name: "Team B", tricode: "TMB", logoUrl: null, startingSide: "defense" },
  ],
  seriesFormat: "BO1",
  timeout: { durationMs: 60_000, countsPerTeam: 2 },
  sponsors: [],
  watermark: { text: "", enabled: false },
  playerNameOverrides: {},
  toasts: [],
};

const DEFAULT_PORT = 3000;
export const DEFAULT_BROADCAST_PORT = 3001;
export const DEFAULT_MAX_SUBSCRIBERS = 256;
export const DEFAULT_MAX_SERIES_ONLY_GROUPS = 500;
export const DEFAULT_ADMIN_PORT = 3002;
export const DEFAULT_DATA_DIR = "data";
/** Repository Frontend build, independent of the process working directory. */
export const DEFAULT_FRONTEND_DIR = fileURLToPath(new URL("../../Frontend/dist", import.meta.url));
export const DEFAULT_MAX_PAYLOAD_BYTES = 8 * 1024 * 1024;
export const DEFAULT_IDLE_TIMEOUT_MS = 10 * 60_000;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const port = env.OBVS_PORT === undefined ? DEFAULT_PORT : Number(env.OBVS_PORT);

  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error("OBVS_PORT must be an integer from 0 to 65535.");
  }

  const maxPayloadBytes = env.OBVS_MAX_PAYLOAD_BYTES === undefined
    ? DEFAULT_MAX_PAYLOAD_BYTES
    : Number(env.OBVS_MAX_PAYLOAD_BYTES);
  if (!Number.isInteger(maxPayloadBytes) || maxPayloadBytes <= 0) {
    throw new Error("OBVS_MAX_PAYLOAD_BYTES must be a positive integer.");
  }

  const idleTimeoutMs = env.OBVS_IDLE_TIMEOUT_MS === undefined
    ? DEFAULT_IDLE_TIMEOUT_MS
    : Number(env.OBVS_IDLE_TIMEOUT_MS);
  if (!Number.isInteger(idleTimeoutMs) || idleTimeoutMs <= 0) {
    throw new Error("OBVS_IDLE_TIMEOUT_MS must be a positive integer.");
  }

  const broadcastPort = env.OBVS_BROADCAST_PORT === undefined
    ? DEFAULT_BROADCAST_PORT
    : Number(env.OBVS_BROADCAST_PORT);
  if (!Number.isInteger(broadcastPort) || broadcastPort < 0 || broadcastPort > 65535) {
    throw new Error("OBVS_BROADCAST_PORT must be an integer from 0 to 65535.");
  }

  const maxSubscribers = env.OBVS_MAX_SUBSCRIBERS === undefined
    ? DEFAULT_MAX_SUBSCRIBERS
    : Number(env.OBVS_MAX_SUBSCRIBERS);
  if (!Number.isInteger(maxSubscribers) || maxSubscribers <= 0) {
    throw new Error("OBVS_MAX_SUBSCRIBERS must be a positive integer.");
  }

  const maxSeriesOnlyGroups = env.OBVS_MAX_SERIES_ONLY_GROUPS === undefined
    ? DEFAULT_MAX_SERIES_ONLY_GROUPS
    : Number(env.OBVS_MAX_SERIES_ONLY_GROUPS);
  if (!Number.isInteger(maxSeriesOnlyGroups) || maxSeriesOnlyGroups <= 0) {
    throw new Error("OBVS_MAX_SERIES_ONLY_GROUPS must be a positive integer.");
  }

  const adminPort = env.OBVS_ADMIN_PORT === undefined
    ? DEFAULT_ADMIN_PORT
    : Number(env.OBVS_ADMIN_PORT);
  if (!Number.isInteger(adminPort) || adminPort < 0 || adminPort > 65535) {
    throw new Error("OBVS_ADMIN_PORT must be an integer from 0 to 65535.");
  }

  // A blank key is treated as unset so an empty variable never locks every Observer out.
  const authKey = env.OBVS_AUTH_KEY || null;
  // Likewise blank means unset, which keeps the config API off rather than open.
  const adminKey = env.OBVS_ADMIN_KEY || null;
  const adminOrigins = (env.OBVS_ADMIN_ORIGINS ?? "")
    .split(",")
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0);

  for (const origin of adminOrigins) {
    if (!isOrigin(origin)) {
      throw new Error(
        `OBVS_ADMIN_ORIGINS entries must look like https://admin.example.com, not "${origin}".`,
      );
    }
  }

  const gepCapture = /^(1|true|yes)$/i.test(env.OBVS_GEP_CAPTURE?.trim() ?? "");
  const gepCaptureMaxMb = env.OBVS_GEP_CAPTURE_MAX_MB === undefined
    ? DEFAULT_GEP_CAPTURE_MAX_BYTES / (1024 * 1024)
    : Number(env.OBVS_GEP_CAPTURE_MAX_MB);
  if (!Number.isInteger(gepCaptureMaxMb) || gepCaptureMaxMb <= 0) {
    throw new Error("OBVS_GEP_CAPTURE_MAX_MB must be a positive integer.");
  }
  const gepCaptureDir = env.OBVS_GEP_CAPTURE_DIR?.trim() || null;
  const useCustomTimer = /^(1|true|yes)$/i.test(env.OBVS_USE_CUSTOM_TIMER?.trim() ?? "");
  const frontendDir = env.OBVS_FRONTEND_DIR?.trim()
    ? resolve(env.OBVS_FRONTEND_DIR.trim())
    : DEFAULT_FRONTEND_DIR;

  return {
    host: env.OBVS_HOST?.trim() || "127.0.0.1",
    port,
    authKey,
    capabilities: DEFAULT_CAPABILITIES,
    maxPayloadBytes,
    idleTimeoutMs,
    broadcastPort,
    maxSubscribers,
    maxSeriesOnlyGroups,
    production: DEFAULT_PRODUCTION,
    dataDir: env.OBVS_DATA_DIR?.trim() || DEFAULT_DATA_DIR,
    adminPort,
    adminKey,
    adminOrigins,
    gepCapture,
    gepCaptureDir,
    gepCaptureMaxBytes: gepCaptureMaxMb * 1024 * 1024,
    useCustomTimer,
    frontendDir,
  };
}

/** A bare http(s) origin: scheme, host, and optional port, with no path or trailing slash. */
function isOrigin(value: string): boolean {
  try {
    const url = new URL(value);
    return (url.protocol === "https:" || url.protocol === "http:") && url.origin === value;
  } catch {
    return false;
  }
}
