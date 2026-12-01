import { appendFileSync, existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { dirname } from 'node:path';

export type ClientLogLevel = 'info' | 'warn' | 'error';

export interface ClientLogEntry {
  at: string;
  level: ClientLogLevel;
  event: string;
  message: string | null;
  data: unknown;
}

export interface ClientLogOptions {
  maxEntries?: number;
  maxBytes?: number;
  /** A file path, computed lazily so Electron can resolve userData after app start. */
  filePath?: () => string;
}

export interface ClientLog {
  record(level: ClientLogLevel, event: string, message?: string, data?: unknown): void;
  /** Register an auth key or Match Secret so later lines can scrub it. */
  addSecret(secret: string | null | undefined): void;
  /** Drop older lines when the group code changes, so groups stay isolated. */
  clear(): void;
  entries(): ClientLogEntry[];
  /** JSON Lines, newest entries kept within the size limit; safe to upload or save. */
  text(): string;
}

const DEFAULT_MAX_ENTRIES = 500;
const DEFAULT_MAX_BYTES = 128 * 1024;
const MAX_MESSAGE_CHARS = 2_000;
const REDACTED = '[redacted]';
const SECRET_KEYS = new Set([
  'authkey',
  'matchsecret',
  'authorization',
  'password',
  'token',
  'secret',
  'apikey',
  'adminkey',
  'clientsecret',
]);
const BEARER = /\b(Bearer|Basic)\s+[^\s"',;]+/gi;
const SECRET_FIELD = /("(?:auth_?key|match_?secret|authorization|password|token|secret|api_?key)"\s*:\s*)"[^"]*"/gi;
const SECRET_ASSIGNMENT = /\b(auth_?key|match_?secret|authorization|password|token|secret|api_?key)\s*[=:]\s*[^\s,;]+/gi;

/** Structured Client log with bounded retention, redaction, and optional JSONL file. */
export function createClientLog(options: ClientLogOptions = {}): ClientLog {
  const maxEntries = options.maxEntries ?? DEFAULT_MAX_ENTRIES;
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  const secrets = new Set<string>();
  const entries: ClientLogEntry[] = [];

  function appendFile(line: string): void {
    if (options.filePath === undefined) return;

    try {
      const file = options.filePath();
      mkdirSync(dirname(file), { recursive: true });

      if (existsSync(file) && statSync(file).size + Buffer.byteLength(line, 'utf8') > maxBytes) {
        rmSync(`${file}.1`, { force: true });
        renameSync(file, `${file}.1`);
      }

      appendFileSync(file, `${line}\n`, { encoding: 'utf8', mode: 0o600 });
    } catch (error) {
      // Logging must never break the Client.
      console.error(`[log] could not write Client log: ${String(error)}`);
    }
  }

  return {
    addSecret(secret) {
      if (typeof secret === 'string' && secret.length > 0) secrets.add(secret);
    },

    clear() {
      entries.length = 0;
      if (options.filePath === undefined) return;

      try {
        const file = options.filePath();
        rmSync(file, { force: true });
        rmSync(`${file}.1`, { force: true });
      } catch (error) {
        console.error(`[log] could not clear Client log: ${String(error)}`);
      }
    },

    record(level, event, message, data) {
      const known = [...secrets];
      const entry: ClientLogEntry = {
        at: new Date().toISOString(),
        level,
        event,
        message: message === undefined ? null : redactText(message, known),
        data: data === undefined ? null : redactValue(data, known),
      };

      entries.push(entry);

      if (entries.length > maxEntries) {
        entries.splice(0, entries.length - maxEntries);
      }

      appendFile(JSON.stringify(entry));
    },

    entries() {
      return entries.map((entry) => structuredClone(entry));
    },

    text() {
      const lines = entries.map((entry) => JSON.stringify(entry));
      let bytes = lines.reduce((total, line) => total + Buffer.byteLength(line, 'utf8') + 1, 0);

      while (lines.length > 0 && bytes > maxBytes) {
        bytes -= Buffer.byteLength(lines.shift()!, 'utf8') + 1;
      }

      return lines.length === 0 ? '' : `${lines.join('\n')}\n`;
    },
  };
}

/** The same redaction rules the Server applies, so a log is clean before it leaves the machine. */
export function redactText(
  text: string,
  secrets: readonly (string | null | undefined)[] = [],
): string {
  return replaceSecrets(text, secrets).slice(0, MAX_MESSAGE_CHARS);
}

export function redactValue(
  value: unknown,
  secrets: readonly (string | null | undefined)[] = [],
  seen = new WeakSet<object>(),
  depth = 0,
): unknown {
  if (typeof value === 'string') return redactText(value, secrets);
  if (value === null || typeof value !== 'object') return value;
  if (depth >= 5) return REDACTED;
  if (seen.has(value)) return '[circular]';
  seen.add(value);

  if (Array.isArray(value)) {
    return value.slice(0, 50).map((item) => redactValue(item, secrets, seen, depth + 1));
  }

  const result: Record<string, unknown> = {};

  for (const [key, child] of Object.entries(value).slice(0, 50)) {
    result[key] = isSecretKey(key) ? REDACTED : redactValue(child, secrets, seen, depth + 1);
  }

  return result;
}

function replaceSecrets(
  text: string,
  secrets: readonly (string | null | undefined)[],
): string {
  let result = text;

  for (const secret of secrets) {
    if (typeof secret === 'string' && secret.length > 0) {
      result = result.split(secret).join(REDACTED);
    }
  }

  return result
    .replace(BEARER, `$1 ${REDACTED}`)
    .replace(SECRET_FIELD, `$1"${REDACTED}"`)
    .replace(SECRET_ASSIGNMENT, `$1=${REDACTED}`);
}

function isSecretKey(key: string): boolean {
  return SECRET_KEYS.has(key.replace(/[_-]/g, '').toLowerCase());
}
