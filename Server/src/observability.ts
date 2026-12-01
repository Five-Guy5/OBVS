export type LogLevel = "info" | "warn" | "error";

export interface ObservabilityLog {
  at: string;
  level: LogLevel;
  event: string;
  groupCode: string | null;
  message: string | null;
  data: unknown;
}

export interface LogQuery {
  limit?: number;
  level?: LogLevel;
  groupCode?: string;
}

export interface LatencyView {
  lastMs: number | null;
  averageMs: number | null;
}

export interface ClientLogRecord {
  text: string;
  updatedAt: string;
  bytes: number;
}

/** F11's pipeline can publish these; the status view leaves them null until it does. */
export interface CvMetrics {
  framesSeen: number;
  extractionLatencyMs: number;
}

export type ClientLogResult = { ok: true } | { ok: false; reason: string };

const DEFAULT_MAX_LOGS = 1_000;
const DEFAULT_MAX_CLIENT_LOGS = 100;
const RATE_WINDOW_SECONDS = 10;
const MAX_LATENCY_SAMPLES = 50;
const MAX_MESSAGE_CHARS = 2_000;
const MAX_CLIENT_LOG_BYTES = 256 * 1024;
const MAX_SECRETS = 500;
const MAX_TRACKED_GROUPS = 1_000;
const REDACTED = "[redacted]";
const SECRET_KEYS = new Set([
  "authkey",
  "matchsecret",
  "authorization",
  "password",
  "token",
  "secret",
  "apikey",
  "adminkey",
  "clientsecret",
]);
const BEARER = /\b(Bearer|Basic)\s+[^\s"',;]+/gi;
const SECRET_FIELD = /("(?:auth_?key|match_?secret|authorization|password|token|secret|api_?key)"\s*:\s*)"[^"]*"/gi;
const SECRET_ASSIGNMENT = /\b(auth_?key|match_?secret|authorization|password|token|secret|api_?key)\s*[=:]\s*[^\s,;]+/gi;

interface EventBucket {
  total: number;
  groups: Map<string, number>;
}

interface LatencySample {
  ms: number;
  at: number;
}

interface PendingEvent {
  at: number;
}

interface EventLogWindow {
  second: number;
  count: number;
  entry: ObservabilityLog;
  types: Map<string, number>;
}

/**
 * Bounded structured diagnostics for the admin dashboard (S.5.3, NF.9.3).
 * Nothing here ever stores an auth key or Match Secret in the clear.
 */
export class Observability {
  readonly maxLogs: number;
  readonly maxClientLogs: number;

  readonly #logs: ObservabilityLog[] = [];
  readonly #eventBuckets = new Map<number, EventBucket>();
  readonly #eventLogWindows = new Map<string, EventLogWindow>();
  readonly #groupEventCounts = new Map<string, number>();
  readonly #pendingEvents = new Map<string, PendingEvent>();
  readonly #latencies = new Map<string, LatencySample[]>();
  readonly #clientLogs = new Map<string, ClientLogRecord>();
  readonly #pinnedSecrets = new Set<string>();
  readonly #secrets = new Set<string>();
  #cvMetrics: CvMetrics | null = null;
  #totalEvents = 0;

  constructor(options: { maxLogs?: number; maxClientLogs?: number } = {}) {
    this.maxLogs = options.maxLogs ?? DEFAULT_MAX_LOGS;
    this.maxClientLogs = options.maxClientLogs ?? DEFAULT_MAX_CLIENT_LOGS;
  }

  /** Register an auth key or Match Secret so every later log entry can scrub it. */
  // Config keys are pinned; Match Secrets are bounded so open ingest cannot grow memory forever.
  addSecret(secret: string | null | undefined, pin = false): void {
    if (typeof secret !== "string" || secret.length === 0) {
      return;
    }

    if (pin) {
      this.#pinnedSecrets.add(secret);
      return;
    }

    if (this.#pinnedSecrets.has(secret) || this.#secrets.has(secret)) {
      return;
    }

    this.#secrets.add(secret);

    while (this.#secrets.size > MAX_SECRETS) {
      const oldest = this.#secrets.values().next().value;
      if (oldest === undefined) break;
      this.#secrets.delete(oldest);
    }
  }

  #knownSecrets(): string[] {
    return [...this.#pinnedSecrets, ...this.#secrets];
  }

  /** Add one structured log line, redacting secrets before it is stored. */
  log(
    level: LogLevel,
    event: string,
    options: { groupCode?: string | null; message?: string; data?: unknown; at?: string } = {},
  ): ObservabilityLog {
    const secrets = this.#knownSecrets();
    const entry: ObservabilityLog = {
      at: options.at ?? new Date().toISOString(),
      level,
      event,
      groupCode: options.groupCode ?? null,
      message: options.message === undefined ? null : redactText(options.message, secrets),
      data: options.data === undefined ? null : redactValue(options.data, secrets),
    };

    this.#logs.push(entry);

    if (this.#logs.length > this.maxLogs) {
      this.#logs.splice(0, this.#logs.length - this.maxLogs);
    }

    return entry;
  }

  /** Count one received ingest event and its per-second rate bucket. */
  recordEvent(groupCode: string, type: string, atMs = Date.now()): void {
    const second = Math.floor(atMs / 1_000);
    let bucket = this.#eventBuckets.get(second);

    if (bucket === undefined) {
      bucket = { total: 0, groups: new Map() };
      this.#eventBuckets.set(second, bucket);
    }

    bucket.total += 1;
    bucket.groups.set(groupCode, (bucket.groups.get(groupCode) ?? 0) + 1);
    const total = (this.#groupEventCounts.get(groupCode) ?? 0) + 1;
    this.#groupEventCounts.set(groupCode, total);
    this.#totalEvents += 1;
    this.#pruneBuckets(second);

    // One line per group per second, not one per event, so event counts cannot
    // flush connection and error lines out of a small ring.
    const window = this.#eventLogWindows.get(groupCode);

    if (window === undefined || window.second !== second) {
      const entry = this.log("info", "event.count", {
        groupCode,
        at: new Date(atMs).toISOString(),
        data: { count: 1, types: { [type]: 1 }, total },
      });
      this.#eventLogWindows.set(groupCode, {
        second,
        count: 1,
        entry,
        types: new Map([[type, 1]]),
      });
    } else {
      window.count += 1;
      window.types.set(type, (window.types.get(type) ?? 0) + 1);

      if (typeof window.entry.data === "object" && window.entry.data !== null) {
        const data = window.entry.data as Record<string, unknown>;
        data.count = window.count;
        data.types = Object.fromEntries(window.types);
        data.total = total;
      }
    }

    this.#pruneGroups();
  }

  /** Events per second over the last ten seconds, for one group or all of them. */
  eventRatePerSecond(groupCode: string | null = null, nowMs = Date.now()): number {
    const current = Math.floor(nowMs / 1_000);
    const from = current - (RATE_WINDOW_SECONDS - 1);
    let total = 0;

    for (const [second, bucket] of this.#eventBuckets) {
      if (second < from || second > current) continue;
      total += groupCode === null ? bucket.total : bucket.groups.get(groupCode) ?? 0;
    }

    this.#pruneBuckets(current);
    return total / RATE_WINDOW_SECONDS;
  }

  eventCount(groupCode?: string): number {
    return groupCode === undefined ? this.#totalEvents : this.#groupEventCounts.get(groupCode) ?? 0;
  }

  /** Mark the arrival time of the oldest event waiting to reach Broadcast. */
  ingestReceived(groupCode: string, atMs = Date.now()): void {
    if (!this.#pendingEvents.has(groupCode)) {
      this.#pendingEvents.set(groupCode, { at: atMs });
    }
    this.#pruneGroups();
  }

  /** A push that changed nothing means the waiting events will never be broadcast. */
  clearPending(groupCode: string): void {
    this.#pendingEvents.delete(groupCode);
  }

  /** Record how long the oldest waiting event took to reach Broadcast. */
  broadcastPushed(groupCode: string, atMs = Date.now()): void {
    const pending = this.#pendingEvents.get(groupCode);

    if (pending === undefined) {
      return;
    }

    this.#pendingEvents.delete(groupCode);
    const samples = this.#latencies.get(groupCode) ?? [];
    samples.push({ ms: Math.max(0, atMs - pending.at), at: atMs });
    this.#latencies.set(groupCode, samples.slice(-MAX_LATENCY_SAMPLES));
    this.#pruneGroups();
  }

  latency(groupCode?: string): LatencyView {
    const samples = groupCode === undefined
      ? [...this.#latencies.values()].flat()
      : this.#latencies.get(groupCode) ?? [];

    if (samples.length === 0) {
      return { lastMs: null, averageMs: null };
    }

    const last = samples.reduce((latest, sample) => sample.at >= latest.at ? sample : latest);
    const average = samples.reduce((sum, sample) => sum + sample.ms, 0) / samples.length;

    return { lastMs: last.ms, averageMs: Math.round(average * 10) / 10 };
  }

  /** Store the latest Client upload for a group, redacting known secrets and bounding its size. */
  storeClientLog(
    groupCode: string,
    text: string,
    secrets: readonly (string | null | undefined)[] = [],
    atMs = Date.now(),
  ): ClientLogResult {
    if (Buffer.byteLength(text, "utf8") > MAX_CLIENT_LOG_BYTES) {
      return {
        ok: false,
        reason: `Client log must be at most ${MAX_CLIENT_LOG_BYTES / 1024} KiB.`,
      };
    }

    const redacted = truncateUtf8(
      replaceSecrets(text, [...this.#knownSecrets(), ...secrets]),
      MAX_CLIENT_LOG_BYTES,
    );
    // Re-insert so the oldest group is also the least recently updated one.
    this.#clientLogs.delete(groupCode);
    this.#clientLogs.set(groupCode, {
      text: redacted,
      updatedAt: new Date(atMs).toISOString(),
      bytes: Buffer.byteLength(redacted, "utf8"),
    });

    while (this.#clientLogs.size > this.maxClientLogs) {
      const oldest = this.#clientLogs.keys().next().value;
      if (oldest === undefined) break;
      this.#clientLogs.delete(oldest);
    }

    return { ok: true };
  }

  clientLog(groupCode: string): ClientLogRecord | null {
    const record = this.#clientLogs.get(groupCode);
    return record === undefined ? null : { ...record };
  }

  /** F11 publishes CV counters here; no caller means the dashboard shows nulls. */
  setCvMetrics(metrics: CvMetrics | null): void {
    this.#cvMetrics = metrics;
  }

  cvMetrics(): CvMetrics | null {
    return this.#cvMetrics === null ? null : { ...this.#cvMetrics };
  }

  /** Newest matching lines last; the response stays bounded by `limit`. */
  recent(query: LogQuery = {}): ObservabilityLog[] {
    const limit = Math.min(Math.max(query.limit ?? 100, 1), this.maxLogs);
    const matching = this.#logs.filter(
      (entry) =>
        (query.level === undefined || entry.level === query.level) &&
        (query.groupCode === undefined || entry.groupCode === query.groupCode),
    );

    return matching.slice(-limit).map((entry) => structuredClone(entry));
  }

  errorLogs(limit = 20): ObservabilityLog[] {
    return this.recent({ level: "error", limit });
  }

  /** Warnings are operational failures too; the dashboard needs both. */
  problemLogs(limit = 20): ObservabilityLog[] {
    return this.#logs
      .filter((entry) => entry.level === "warn" || entry.level === "error")
      .slice(-limit)
      .map((entry) => structuredClone(entry));
  }

  #pruneBuckets(currentSecond: number): void {
    const oldest = currentSecond - RATE_WINDOW_SECONDS;

    for (const second of this.#eventBuckets.keys()) {
      if (second < oldest) {
        this.#eventBuckets.delete(second);
      }
    }
  }

  /** Bound per-group metrics; open ingest must not grow these forever. */
  #pruneGroups(): void {
    for (const map of [
      this.#groupEventCounts,
      this.#eventLogWindows,
      this.#latencies,
      this.#pendingEvents,
    ]) {
      while (map.size > MAX_TRACKED_GROUPS) {
        const oldest = map.keys().next().value;
        if (oldest === undefined) break;
        map.delete(oldest);
      }
    }
  }
}

/** Replace known secrets and recognizable credential forms in free text. */
export function redactText(text: string, secrets: readonly (string | null | undefined)[] = []): string {
  return replaceSecrets(text, secrets).slice(0, MAX_MESSAGE_CHARS);
}

/** A bounded deep copy with secret-named keys replaced. */
export function redactValue(
  value: unknown,
  secrets: readonly (string | null | undefined)[] = [],
  seen = new WeakSet<object>(),
  depth = 0,
): unknown {
  if (typeof value === "string") {
    return redactText(value, secrets);
  }

  if (value === null || typeof value !== "object") {
    return value;
  }

  if (depth >= 5) {
    return REDACTED;
  }

  if (seen.has(value)) {
    return "[circular]";
  }

  seen.add(value);

  if (Array.isArray(value)) {
    return value.slice(0, 50).map((item) => redactValue(item, secrets, seen, depth + 1));
  }

  const result: Record<string, unknown> = {};

  for (const [key, child] of Object.entries(value).slice(0, 50)) {
    result[key] = isSecretKey(key)
      ? REDACTED
      : redactValue(child, secrets, seen, depth + 1);
  }

  return result;
}

function replaceSecrets(
  text: string,
  secrets: readonly (string | null | undefined)[],
): string {
  let result = text;

  for (const secret of secrets) {
    if (typeof secret === "string" && secret.length > 0) {
      result = result.split(secret).join(REDACTED);
    }
  }

  return result
    .replace(BEARER, `$1 ${REDACTED}`)
    .replace(SECRET_FIELD, `$1"${REDACTED}"`)
    .replace(SECRET_ASSIGNMENT, `$1=${REDACTED}`);
}

function isSecretKey(key: string): boolean {
  return SECRET_KEYS.has(key.replace(/[_-]/g, "").toLowerCase());
}

function truncateUtf8(text: string, maxBytes: number): string {
  if (Buffer.byteLength(text, "utf8") <= maxBytes) {
    return text;
  }

  // The cut can split a multi-byte character; trim the replacement character it becomes.
  return Buffer.from(text, "utf8")
    .subarray(0, maxBytes)
    .toString("utf8")
    .replace(/\uFFFD$/, "");
}
