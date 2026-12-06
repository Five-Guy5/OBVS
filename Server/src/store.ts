import { randomUUID } from "node:crypto";
import {
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { join } from "node:path";

import type { ProductionConfig } from "@obvs/protocol";

import { DEFAULT_MAX_SERIES_ONLY_GROUPS } from "./config.js";
import { GROUP_CODE_PATTERN } from "./logon.js";
import { parseProductionConfig } from "./production.js";
import { newSeries, type SeriesMapResult, type SeriesRecord } from "./series.js";

export interface ConfigRecord {
  production: ProductionConfig;
  updatedAt: string;
}

export interface GroupSummary {
  groupCode: string;
  configUpdatedAt: string | null;
  seriesNumber: number | null;
}

export type ChangeListener = (groupCode: string) => void;

/** Raised when a new group would pass its cap; groups already stored still save. */
export class StoreFullError extends Error {}

interface GroupRecord {
  groupCode: string;
  config: ConfigRecord | null;
  series: SeriesRecord | null;
}

const FILE_VERSION = 1;
/**
 * Open ingest lets anyone create group codes, so Series-only groups get their own cap.
 * Past it, new ones are refused rather than evicting older ones: unauthenticated input must
 * never destroy saved results, and a group an admin has configured is never capped this way.
 */
const MAX_CONFIGURED_GROUPS = 1000;
const SAVE_RETRY_MS = 5_000;
const RENAME_ATTEMPTS = 5;
const ISO_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

/**
 * Production config and Series per group code, kept apart from in-memory Match
 * state so both survive Match removal and server restarts (S.4, S.5.1).
 */
export class GroupStore {
  readonly #directory: string | null;
  readonly #assetsDirectory: string | null;
  readonly #defaultProduction: ProductionConfig;
  readonly #maxSeriesOnlyGroups: number;
  readonly #records = new Map<string, GroupRecord>();
  readonly #listeners = new Set<ChangeListener>();
  /** Groups whose latest change is in memory but not yet on disk. */
  readonly #unsaved = new Set<string>();
  #retryTimer: NodeJS.Timeout | null = null;

  /** A null `dataDir` keeps records in memory only. */
  constructor(
    dataDir: string | null,
    defaultProduction: ProductionConfig,
    maxSeriesOnlyGroups = DEFAULT_MAX_SERIES_ONLY_GROUPS,
  ) {
    this.#directory = dataDir === null ? null : join(dataDir, "groups");
    this.#assetsDirectory = dataDir === null ? null : join(dataDir, "assets");
    this.#defaultProduction = structuredClone(defaultProduction);
    this.#maxSeriesOnlyGroups = maxSeriesOnlyGroups;

    if (this.#directory !== null) {
      this.#load(this.#directory);
    }
  }

  has(groupCode: string): boolean {
    return this.#records.has(groupCode);
  }

  /** The group's saved config, or the server default when none is saved. */
  production(groupCode: string): ProductionConfig {
    return this.#records.get(groupCode)?.config?.production ?? this.#defaultProduction;
  }

  config(groupCode: string): ConfigRecord | null {
    return this.#records.get(groupCode)?.config ?? null;
  }

  /** Save an uploaded team logo; the returned name is safe for a URL path. */
  saveAsset(groupCode: string, extension: "png" | "jpg" | "jpeg" | "webp", bytes: Buffer): string {
    if (this.#assetsDirectory === null || !GROUP_CODE_PATTERN.test(groupCode)) {
      throw new Error("Asset storage needs a data directory and a valid group code.");
    }

    const directory = join(this.#assetsDirectory, groupCode);
    mkdirSync(directory, { recursive: true });
    const name = `${randomUUID()}.${extension}`;
    writeFileSync(join(directory, name), bytes, { mode: 0o644 });
    return name;
  }

  /** Resolve an uploaded asset, refusing anything that is not a generated image name. */
  assetFile(groupCode: string, name: string): string | null {
    if (this.#assetsDirectory === null || !GROUP_CODE_PATTERN.test(groupCode)) {
      return null;
    }
    if (!/^[0-9a-f-]{36}\.(?:png|jpe?g|webp)$/i.test(name)) {
      return null;
    }
    const file = join(this.#assetsDirectory, groupCode, name);
    return existsSync(file) ? file : null;
  }

  /** `production` must already be validated. Throws when the change cannot be saved. */
  setProduction(
    groupCode: string,
    production: ProductionConfig,
    now = new Date().toISOString(),
  ): "created" | "updated" {
    const current = this.#records.get(groupCode);

    this.#commit(
      {
        groupCode,
        config: { production: structuredClone(production), updatedAt: now },
        series: current?.series ?? null,
      },
      "throw",
    );

    return current?.config ? "updated" : "created";
  }

  /** Reverts the group to the server default; false when nothing was saved. */
  deleteProduction(groupCode: string): boolean {
    const current = this.#records.get(groupCode);

    if (!current?.config) {
      return false;
    }

    this.#commit({ ...current, config: null }, "throw");
    return true;
  }

  series(groupCode: string): SeriesRecord | null {
    return this.#records.get(groupCode)?.series ?? null;
  }

  /**
   * Saves only when `update` returns a different record; true when it changed.
   * Recorded maps must never be lost, so a failed write is kept in memory and retried.
   */
  updateSeries(
    groupCode: string,
    update: (current: SeriesRecord | null) => SeriesRecord | null,
  ): boolean {
    const current = this.#records.get(groupCode);
    const series = update(current?.series ?? null);

    if (series === (current?.series ?? null)) {
      return false;
    }

    this.#commit({ groupCode, config: current?.config ?? null, series }, "retry");
    return true;
  }

  /** Start the next series now, for an admin correcting or restarting a series. */
  resetSeries(
    groupCode: string,
    now = new Date().toISOString(),
    startingWins: [number, number] = [0, 0],
  ): SeriesRecord {
    const current = this.#records.get(groupCode);
    const series = newSeries(current?.series ?? null, now, startingWins);

    this.#commit({ groupCode, config: current?.config ?? null, series }, "throw");
    return series;
  }

  /** Forget the group's Series entirely; false when none was saved. */
  deleteSeries(groupCode: string): boolean {
    const current = this.#records.get(groupCode);

    if (!current?.series) {
      return false;
    }

    this.#commit({ ...current, series: null }, "throw");
    return true;
  }

  groups(): GroupSummary[] {
    return [...this.#records.values()]
      .map((record) => ({
        groupCode: record.groupCode,
        configUpdatedAt: record.config?.updatedAt ?? null,
        seriesNumber: record.series?.number ?? null,
      }))
      .sort((left, right) => left.groupCode.localeCompare(right.groupCode));
  }

  /** Hear about every saved change; returns an unsubscribe. */
  onChange(listener: ChangeListener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** One last attempt at anything still waiting to be saved, for shutdown. */
  flush(): void {
    if (this.#retryTimer !== null) {
      clearTimeout(this.#retryTimer);
      this.#retryTimer = null;
    }

    this.#retryUnsaved();
  }

  /**
   * With "throw", a failed write leaves the store unchanged so the caller can report it.
   * With "retry", memory takes the change and the write is retried until it succeeds.
   */
  #commit(record: GroupRecord, onWriteFailure: "throw" | "retry"): void {
    const { groupCode } = record;
    const empty = record.config === null && record.series === null;
    const current = this.#records.get(groupCode);

    const addsConfig = record.config !== null && !current?.config;

    if (addsConfig && this.#count(true) >= MAX_CONFIGURED_GROUPS) {
      const limit = MAX_CONFIGURED_GROUPS;
      throw new StoreFullError(`Cannot store config for more than ${limit} groups.`);
    }

    const addsSeriesOnly = record.config === null && !empty && current === undefined;

    if (addsSeriesOnly && this.#count(false) >= this.#maxSeriesOnlyGroups) {
      throw new StoreFullError(
        `Cannot keep a Series for more than ${this.#maxSeriesOnlyGroups} unconfigured groups; ` +
          "configure this group, delete unused Series, or raise OBVS_MAX_SERIES_ONLY_GROUPS.",
      );
    }

    try {
      this.#write(record);
      this.#unsaved.delete(groupCode);
    } catch (error) {
      if (onWriteFailure === "throw") {
        throw error;
      }

      console.error(`[store] save failed group=${groupCode}, retrying: ${errorMessage(error)}`);
      this.#unsaved.add(groupCode);
      this.#scheduleRetry();
    }

    if (empty) {
      this.#records.delete(groupCode);
    } else {
      this.#records.set(groupCode, record);
    }

    for (const listener of this.#listeners) {
      listener(groupCode);
    }
  }

  /** Groups with saved config when `configured`, otherwise those holding only a Series. */
  #count(configured: boolean): number {
    let count = 0;

    for (const record of this.#records.values()) {
      if ((record.config !== null) === configured) {
        count += 1;
      }
    }

    return count;
  }

  #write(record: GroupRecord): void {
    if (this.#directory === null) {
      return;
    }

    const file = join(this.#directory, fileNameOf(record.groupCode));

    if (record.config === null && record.series === null) {
      rmSync(file, { force: true });
    } else {
      writeAtomically(file, JSON.stringify({ version: FILE_VERSION, ...record }, null, 2));
    }
  }

  #scheduleRetry(): void {
    if (this.#retryTimer !== null) {
      return;
    }

    this.#retryTimer = setTimeout(() => {
      this.#retryTimer = null;
      this.#retryUnsaved();

      if (this.#unsaved.size > 0) {
        this.#scheduleRetry();
      }
    }, SAVE_RETRY_MS);
    this.#retryTimer.unref();
  }

  #retryUnsaved(): void {
    for (const groupCode of [...this.#unsaved]) {
      const record = this.#records.get(groupCode) ?? { groupCode, config: null, series: null };

      try {
        this.#write(record);
        this.#unsaved.delete(groupCode);
        console.log(`[store] saved group=${groupCode} after retry`);
      } catch (error) {
        console.error(`[store] save still failing group=${groupCode}: ${errorMessage(error)}`);
      }
    }
  }

  #load(directory: string): void {
    mkdirSync(directory, { recursive: true });

    for (const name of readdirSync(directory)) {
      // One unreadable entry is logged and skipped; it never stops the server starting.
      try {
        this.#loadEntry(directory, name);
      } catch (error) {
        console.error(`[store] skipped ${name}: ${errorMessage(error)}`);
      }
    }

    console.log(`[store] loaded ${this.#records.size} group(s) from ${directory}`);
  }

  #loadEntry(directory: string, name: string): void {
    const file = join(directory, name);

    // A crash between write and rename leaves a temp file; the saved file is still intact.
    if (name.endsWith(".tmp")) {
      rmSync(file, { force: true });
      return;
    }

    if (!name.endsWith(".json")) {
      return;
    }

    const record = parseGroupFile(readFileSync(file, "utf8"));

    if (typeof record === "string" || fileNameOf(record.groupCode) !== name) {
      // Kept aside rather than deleted, so a bad edit or bug never silently loses data.
      const reason = typeof record === "string" ? record : "file name does not match its group";
      const quarantined = `${file}.corrupt-${Date.now()}`;
      renameSync(file, quarantined);
      console.error(`[store] quarantined ${name}: ${reason} (moved to ${quarantined})`);
      return;
    }

    this.#records.set(record.groupCode, record);
  }
}

/**
 * Group codes are case-sensitive but Windows and macOS file names are not, so each
 * capital becomes `~` plus its lowercase letter; `~` never appears in a group code.
 */
export function fileNameOf(groupCode: string): string {
  return `${groupCode.replace(/[A-Z]/g, (letter) => `~${letter.toLowerCase()}`)}.json`;
}

/** Flushed to disk before the rename, so a power loss leaves the old file or the new one. */
function writeAtomically(file: string, contents: string): void {
  const tempFile = `${file}.${process.pid}.tmp`;

  try {
    const descriptor = openSync(tempFile, "w", 0o600);

    try {
      writeSync(descriptor, contents, null, "utf8");
      fsyncSync(descriptor);
    } finally {
      closeSync(descriptor);
    }

    renameWithRetry(tempFile, file);
  } finally {
    rmSync(tempFile, { force: true });
  }
}

/**
 * Windows refuses to replace a file another process holds open, such as antivirus or a
 * backup tool. That is usually brief, so wait a few milliseconds and try again.
 */
function renameWithRetry(from: string, to: string): void {
  for (let attempt = 1; ; attempt += 1) {
    try {
      renameSync(from, to);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;

      if (attempt >= RENAME_ATTEMPTS || !["EPERM", "EBUSY", "EACCES"].includes(code ?? "")) {
        throw error;
      }

      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20 * attempt);
    }
  }
}

/** A parsed record, or the reason the file cannot be trusted. */
function parseGroupFile(text: string): GroupRecord | string {
  let data: unknown;

  try {
    data = JSON.parse(text);
  } catch {
    return "not valid JSON";
  }

  if (typeof data !== "object" || data === null) {
    return "not a JSON object";
  }

  const { version, groupCode, config, series } = data as Record<string, unknown>;

  if (version !== FILE_VERSION) {
    return `unsupported file version ${String(version)}`;
  }

  if (typeof groupCode !== "string" || !GROUP_CODE_PATTERN.test(groupCode)) {
    return "invalid group code";
  }

  let configRecord: ConfigRecord | null = null;

  if (config !== null) {
    const values = config as Record<string, unknown> | undefined;
    const parsed = parseProductionConfig(values?.production);

    if (!parsed.ok) {
      return `invalid production config (${parsed.errors[0]})`;
    }

    if (!isTimestamp(values?.updatedAt)) {
      return "invalid config timestamp";
    }

    configRecord = { production: parsed.production, updatedAt: values.updatedAt };
  }

  const seriesRecord = series === null ? null : parseSeriesRecord(series);

  if (typeof seriesRecord === "string") {
    return seriesRecord;
  }

  return { groupCode, config: configRecord, series: seriesRecord };
}

function parseSeriesRecord(input: unknown): SeriesRecord | string {
  const values = input as Record<string, unknown> | null | undefined;

  if (
    typeof values !== "object" ||
    values === null ||
    !Number.isInteger(values.number) ||
    (values.number as number) < 1 ||
    !isTimestamp(values.startedAt) ||
    !Array.isArray(values.maps)
  ) {
    return "invalid series record";
  }

  const maps: SeriesMapResult[] = [];

  for (const entry of values.maps as unknown[]) {
    const map = entry as Record<string, unknown> | null;

    if (
      typeof map !== "object" ||
      map === null ||
      typeof map.key !== "string" ||
      map.key.length === 0 ||
      typeof map.map !== "string" ||
      (map.winningTeamId !== null && map.winningTeamId !== 0 && map.winningTeamId !== 1) ||
      !isTimestamp(map.endedAt)
    ) {
      return "invalid series map result";
    }

    maps.push({
      key: map.key,
      map: map.map,
      winningTeamId: map.winningTeamId,
      endedAt: map.endedAt,
    });
  }

  const closedKeys = values.closedKeys ?? [];
  const startingWins = values.startingWins ?? [0, 0];

  if (!Array.isArray(closedKeys) || !closedKeys.every((key) => typeof key === "string")) {
    return "invalid series closed keys";
  }

  if (
    !Array.isArray(startingWins) ||
    startingWins.length !== 2 ||
    !startingWins.every((wins) => Number.isInteger(wins) && (wins as number) >= 0)
  ) {
    return "invalid series starting wins";
  }

  return {
    number: values.number as number,
    startedAt: values.startedAt,
    maps,
    startingWins: [startingWins[0] as number, startingWins[1] as number],
    closedKeys: closedKeys as string[],
  };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isTimestamp(value: unknown): value is string {
  return typeof value === "string" && ISO_TIMESTAMP.test(value) && !Number.isNaN(Date.parse(value));
}
