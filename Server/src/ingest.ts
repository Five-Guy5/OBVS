import type { IncomingMessage } from "node:http";
import { join } from "node:path";

import type { ClientLogUpload, LogonRequest, LogonResponse } from "@obvs/protocol";
import { WebSocket, WebSocketServer, type RawData } from "ws";

import {
  DEFAULT_IDLE_TIMEOUT_MS,
  DEFAULT_MAX_PAYLOAD_BYTES,
  type ServerConfig,
} from "./config.js";
import { GepCapture } from "./gep-capture.js";
import { startHeartbeat, trackLiveness } from "./heartbeat.js";
import { constantTimeEqual, isAuthorized, parseLogonRequest } from "./logon.js";
import { parseIngestEvent, type AppendResult, type Match } from "./match.js";
import { Observability } from "./observability.js";
import type { MatchRegistry } from "./registry.js";

const POLICY_VIOLATION = 1008;
const FAILED_LOGON_WINDOW_MS = 60_000;
const MAX_FAILED_LOGONS = 5;
const SWEEP_INTERVAL_MS = 60_000;
const LOGON_TIMEOUT_MS = 10_000;

export interface LogonOutcome {
  response: LogonResponse;
  match: Match | null;
  /** The parsed request when the frame was well formed, for log upload and diagnostics. */
  request: LogonRequest | null;
}

/** Five failed auth keys per IP per minute (NF.4.2). */
export class LogonLimiter {
  readonly #entries = new Map<string, { count: number; resetAt: number }>();

  allow(ip: string): boolean {
    const now = Date.now();
    const entry = this.#entries.get(ip);
    if (entry === undefined) return true;
    if (entry.resetAt <= now) {
      this.#entries.delete(ip);
      return true;
    }
    return entry.count < MAX_FAILED_LOGONS;
  }

  fail(ip: string): void {
    const now = Date.now();
    const entry = this.#entries.get(ip);
    if (entry === undefined || entry.resetAt <= now) {
      this.#entries.set(ip, { count: 1, resetAt: now + FAILED_LOGON_WINDOW_MS });
      return;
    }
    entry.count += 1;
  }

  reset(ip: string): void {
    this.#entries.delete(ip);
  }
}

/** Start the Observer ingest endpoint; resolves once the port is bound. */
export function startIngestServer(
  config: ServerConfig,
  registry: MatchRegistry,
  observability = new Observability(),
): Promise<WebSocketServer> {
  return new Promise((resolve, reject) => {
    const server = new WebSocketServer({
      host: config.host ?? "127.0.0.1",
      port: config.port,
      maxPayload: config.maxPayloadBytes ?? DEFAULT_MAX_PAYLOAD_BYTES,
    });
    const limiter = new LogonLimiter();
    observability.addSecret(config.authKey, true);
    const capture = config.gepCapture
      ? new GepCapture({
          directory: config.gepCaptureDir ?? join(config.dataDir ?? "data", "gep-captures"),
          maxBytes: config.gepCaptureMaxBytes,
          log: (message) => console.log(message),
        })
      : null;

    server.once("error", reject);
    server.once("listening", () => {
      server.off("error", reject);
      resolve(server);
    });
    server.on("error", (error) => {
      console.error(`[ingest] server error: ${error.message}`);
    });
    server.on("connection", (socket, request) => {
      trackLiveness(socket);
      handleConnection(socket, request, config, registry, limiter, observability, capture);
    });

    startHeartbeat(server);

    const sweeper = setInterval(() => {
      const removed = registry.sweep(config.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS);
      if (removed > 0) {
        console.log(`[ingest] expired ${removed} idle match(es)`);
        observability.log("warn", "ingest.sweep", {
          message: `${removed} idle Match(es) expired.`,
        });
      }
    }, SWEEP_INTERVAL_MS);
    sweeper.unref();

    server.on("close", () => {
      clearInterval(sweeper);
      void capture?.close();
    });
  });
}

/** The first frame must be a logon; every later frame is an ingest event (S.2.1). */
export function handleConnection(
  socket: WebSocket,
  request: IncomingMessage,
  config: ServerConfig,
  registry: MatchRegistry,
  limiter: LogonLimiter,
  observability = new Observability(),
  capture: GepCapture | null = null,
): void {
  let match: Match | null = null;
  const ip = request.socket.remoteAddress ?? "unknown";
  console.log(`[ingest] connection ${ip}`);
  observability.log("info", "ingest.connection", { data: { ip } });

  const logonTimer = setTimeout(() => {
    if (match === null) {
      console.log(`[ingest] logon timeout ${ip}`);
      observability.log("warn", "ingest.logon-timeout", { data: { ip } });
      socket.close(POLICY_VIOLATION, "Logon timeout");
    }
  }, LOGON_TIMEOUT_MS);
  logonTimer.unref();

  socket.on("error", (error) => {
    clearTimeout(logonTimer);
    console.error(`[ingest] socket error ${ip}: ${error.message}`);
    observability.log("error", "ingest.socket", {
      groupCode: match?.groupCode ?? null,
      message: error.message,
      data: { ip },
    });
    socket.terminate();
  });

  socket.on("message", (data, isBinary) => {
    const message = isBinary ? undefined : parseJson(data);

    if (match === null) {
      clearTimeout(logonTimer);

      if (!limiter.allow(ip)) {
        console.log(`[ingest] logon rate limited ${ip}`);
        observability.log("warn", "ingest.logon-rate-limited", { data: { ip } });
        sendJson(socket, { accepted: false, reason: "Too many failed logons." });
        socket.close(POLICY_VIOLATION, "Logon rejected");
        return;
      }

      const outcome = logon(message, config, registry);

      if (
        outcome.request?.clientLog !== undefined &&
        outcome.request.clientLog.length > 0 &&
        isAuthorized(config.authKey, outcome.request.authKey)
      ) {
        storeClientLogText(
          outcome.request.groupCode,
          outcome.request.clientLog,
          [config.authKey, registry.get(outcome.request.groupCode)?.secret],
          observability,
        );
      }

      if (outcome.response.accepted) {
        match = outcome.match;
        if (!match || !match.attach(socket)) {
          observability.log("warn", "ingest.logon-rejected", {
            message: "Another Observer is already logged on for this group code.",
            data: { ip },
          });
          sendJson(socket, {
            accepted: false,
            reason: "Another Observer is already logged on for this group code.",
          });
          socket.close(POLICY_VIOLATION, "Logon rejected");
          return;
        }
        limiter.reset(ip);
        observability.addSecret(match.secret);
        console.log(`[ingest] logon accepted ${ip} group=${match.groupCode}`);
        observability.log("info", "ingest.logon", {
          groupCode: match.groupCode,
          message: "Logon accepted.",
          data: { ip, observer: match.observer.name, clientVersion: match.observer.clientVersion },
        });
      } else {
        if (outcome.response.reason === "Auth key rejected.") {
          limiter.fail(ip);
        }
        console.log(`[ingest] logon rejected ${ip}: ${outcome.response.reason}`);
        observability.log("warn", "ingest.logon-rejected", {
          message: outcome.response.reason,
          data: { ip },
        });
      }

      if (!sendJson(socket, outcome.response)) {
        if (match !== null) match.detach(socket);
        socket.terminate();
        return;
      }

      if (!outcome.response.accepted) {
        socket.close(POLICY_VIOLATION, "Logon rejected");
      }
      return;
    }

    if (isClientLogFrame(message)) {
      handleClientLog(message, match, config, observability);
      return;
    }

    const parsed = parseIngestEvent(message);

    // Malformed events are dropped so one bad frame cannot end the Match.
    if (!parsed.ok) {
      console.log(`[ingest] dropped event ${match.groupCode}: ${parsed.reason}`);
      observability.log("warn", "ingest.event-dropped", {
        groupCode: match.groupCode,
        message: parsed.reason,
      });
      return;
    }

    const receivedAt = Date.now();
    let result: AppendResult;

    // Parsing already checks payloads; this keeps any missed case from crashing the process.
    try {
      result = match.append(parsed.event);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`[ingest] apply error ${match.groupCode} ${parsed.event.eventId}: ${message}`);
      observability.log("error", "ingest.apply", {
        groupCode: match.groupCode,
        message,
        data: { eventId: parsed.event.eventId, type: parsed.event.type },
      });
      return;
    }

    if (result === "appended") {
      observability.ingestReceived(match.groupCode, receivedAt);
      observability.recordEvent(match.groupCode, parsed.event.type);
      capture?.write(match.groupCode, parsed.event);
    }

    console.log(`[ingest] event ${match.groupCode} ${parsed.event.type} ${parsed.event.eventId} (${result})`);
  });

  socket.on("close", () => {
    clearTimeout(logonTimer);
    if (match !== null) {
      match.detach(socket);
      console.log(`[ingest] disconnect ${ip} group=${match.groupCode}`);
      observability.log("info", "ingest.disconnect", {
        groupCode: match.groupCode,
        data: { ip, eventCount: match.events.length },
      });
    }
  });
}

/** Client log uploads ride the authenticated ingest socket; no extra port or key is needed. */
function isClientLogFrame(input: unknown): input is ClientLogUpload {
  if (typeof input !== "object" || input === null) {
    return false;
  }

  const values = input as Record<string, unknown>;
  return (
    values.type === "client.logs" &&
    values.format === "obvs.client-log" &&
    values.version === 1 &&
    typeof values.text === "string"
  );
}

function handleClientLog(
  frame: ClientLogUpload,
  match: Match,
  config: ServerConfig,
  observability: Observability,
): void {
  storeClientLogText(match.groupCode, frame.text, [config.authKey, match.secret], observability);
}

function storeClientLogText(
  groupCode: string,
  text: string,
  secrets: readonly (string | null | undefined)[],
  observability: Observability,
): void {
  const result = observability.storeClientLog(groupCode, text, secrets);

  if (result.ok) {
    observability.log("info", "client.log", {
      groupCode,
      data: { bytes: Buffer.byteLength(text, "utf8") },
    });
  } else {
    observability.log("warn", "client.log", { groupCode, message: result.reason });
  }
}

export function logon(
  input: unknown,
  config: ServerConfig,
  registry: MatchRegistry,
): LogonOutcome {
  const parsed = parseLogonRequest(input);

  if (!parsed.ok) {
    return reject(parsed.reason);
  }

  const { request } = parsed;

  if (!isAuthorized(config.authKey, request.authKey)) {
    return reject("Auth key rejected.", request);
  }

  const existing = registry.get(request.groupCode);

  if (existing !== undefined) {
    if (!existing.state.ended) {
      if (!request.matchSecret || !constantTimeEqual(existing.secret, request.matchSecret)) {
        return reject("Match Secret rejected or missing.", request);
      }
      if (existing.isConnected) {
        return reject("Another Observer is already logged on for this group code.", request);
      }
      return {
        response: {
          accepted: true,
          matchSecret: existing.secret,
          capabilities: config.capabilities,
        },
        match: existing,
        request,
      };
    }

    // The Client discards the secret at match end (C.3.3), so an ended Match
    // must not hold the group code for the full idle timeout. Keep it while
    // the Observer is still connected; the next logon replaces it.
    if (existing.isConnected) {
      return reject("Another Observer is already logged on for this group code.", request);
    }
    registry.remove(existing);
  }

  const claim = registry.claim(request.groupCode, {
    name: request.observerName,
    clientVersion: request.clientVersion,
    connectedAt: new Date().toISOString(),
  });

  if (!claim.ok) {
    return reject(claim.reason, request);
  }

  return {
    response: {
      accepted: true,
      matchSecret: claim.match.secret,
      capabilities: config.capabilities,
    },
    match: claim.match,
    request,
  };
}

function reject(reason: string, request: LogonRequest | null = null): LogonOutcome {
  return { response: { accepted: false, reason }, match: null, request };
}

function sendJson(socket: WebSocket, value: unknown): boolean {
  if (socket.readyState !== WebSocket.OPEN) {
    return false;
  }

  try {
    socket.send(JSON.stringify(value), (error) => {
      if (error) {
        console.error(`[ingest] send error: ${error.message}`);
        socket.terminate();
      }
    });
    return true;
  } catch (error) {
    console.error(`[ingest] send error: ${error instanceof Error ? error.message : String(error)}`);
    return false;
  }
}

function parseJson(data: RawData): unknown {
  try {
    return JSON.parse(data.toString());
  } catch {
    return undefined;
  }
}
