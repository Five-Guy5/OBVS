import type { SeriesFormat, SeriesState, TeamId } from "@obvs/protocol";

import type { SeriesResult } from "./snapshot.js";

/** One finished map. A null winner records a draw. */
export interface SeriesMapResult extends SeriesResult {
  endedAt: string;
}

/** Persisted per group code; outlives every Match it records (S.4, ADR-0009). */
export interface SeriesRecord {
  /** 1 for a group's first series; each rollover or reset adds one. */
  number: number;
  startedAt: string;
  maps: SeriesMapResult[];
  /** Map wins already awarded before the first recorded map, indexed by TeamId. */
  startingWins?: [number, number];
  /** Maps from earlier series, so a Match still held after a reset is never counted again. */
  closedKeys: string[];
}

/** What the series needs to know about the group's live Match. */
export interface LiveMap {
  key: string;
  /** Results recorded before match.info are keyed by this until the game id arrives. */
  provisionalKey: string;
  map: string | null;
  running: boolean;
  ended: boolean;
  winningTeamId: TeamId | null;
}

const WINS_NEEDED: Record<SeriesFormat, number> = { BO1: 1, BO3: 2, BO5: 3 };
const MAPS_IN_FORMAT: Record<SeriesFormat, number> = { BO1: 1, BO3: 3, BO5: 5 };
/** Enough to cover any Match still held from earlier series; older keys can never recur. */
const MAX_CLOSED_KEYS = 50;
/**
 * Also marks a key closed by an admin edit or delete. A result recorded before
 * match.info is keyed by the Match id; the marker lets the game id arriving later
 * be closed too without ignoring the rest of that Match's maps.
 */
// shortcut: markers share the 50-key closedKeys cap, upgrade to a separate
// tombstone list if a group ever needs more than ~25 corrections per series.
const CORRECTED_PREFIX = "corrected:";
const correctedKey = (key: string): string => `${CORRECTED_PREFIX}${key}`;
const closeKeys = (record: SeriesRecord, key: string): string[] =>
  [...record.closedKeys, key, correctedKey(key)].slice(-MAX_CLOSED_KEYS);

/** Keeps the first series' id equal to the id shown before any map was played. */
export function seriesIdOf(groupCode: string, record: SeriesRecord | null): string {
  const number = record?.number ?? 1;
  return number === 1 ? `series-${groupCode}` : `series-${groupCode}-${number}`;
}

export function winsNeeded(format: SeriesFormat): number {
  return WINS_NEEDED[format];
}

export function newSeries(
  previous: SeriesRecord | null,
  now: string,
  startingWins: [number, number] = [0, 0],
): SeriesRecord {
  // Correction markers belong to the series they were made in; a rollover keeps
  // the plain map keys, which already stop a held Match re-recording old maps.
  const closedKeys = previous === null
    ? []
    : [
        ...previous.closedKeys.filter((key) => !key.startsWith(CORRECTED_PREFIX)),
        ...previous.maps.map((map) => map.key),
      ].slice(-MAX_CLOSED_KEYS);

  return {
    number: (previous?.number ?? 0) + 1,
    startedAt: now,
    maps: [],
    startingWins: [startingWins[0], startingWins[1]],
    closedKeys,
  };
}

export function seriesWins(maps: readonly SeriesResult[]): [number, number] {
  const wins: [number, number] = [0, 0];

  for (const { winningTeamId } of maps) {
    if (winningTeamId !== null) {
      wins[winningTeamId] += 1;
    }
  }

  return wins;
}

/** Map wins plus the wins the Series started with. */
export function totalWins(
  startingWins: readonly [number, number],
  maps: readonly SeriesResult[],
): [number, number] {
  const wins = seriesWins(maps);
  return [startingWins[0] + wins[0], startingWins[1] + wins[1]];
}

/**
 * Correct one recorded map. Its key is closed so a Match still held on that map
 * cannot overwrite the edit on its next event.
 */
export function editMapWinner(
  record: SeriesRecord,
  index: number,
  winningTeamId: TeamId | null,
): SeriesRecord | null {
  const map = record.maps[index];

  if (map === undefined) {
    return null;
  }

  if (map.winningTeamId === winningTeamId) {
    return record;
  }

  return {
    ...record,
    maps: record.maps.map((entry, entryIndex) =>
      entryIndex === index ? { ...entry, winningTeamId } : entry,
    ),
    closedKeys: closeKeys(record, map.key),
  };
}

/**
 * Drop one recorded map. Its key is closed for the same reason as an edit, so a
 * Match still held on that map cannot record it again.
 */
export function removeMapResult(record: SeriesRecord, index: number): SeriesRecord | null {
  const map = record.maps[index];

  if (map === undefined) {
    return null;
  }

  return {
    ...record,
    maps: record.maps.filter((_, entryIndex) => entryIndex !== index),
    closedKeys: closeKeys(record, map.key),
  };
}

/**
 * Decided once a team has the wins the format needs, or once every map has been
 * played; a series that ends level after draws is decided with no winner.
 */
export function isDecided(
  maps: readonly SeriesResult[],
  format: SeriesFormat,
  startingWins: readonly [number, number] = [0, 0],
): boolean {
  return (
    Math.max(...totalWins(startingWins, maps)) >= WINS_NEEDED[format] ||
    maps.length >= MAPS_IN_FORMAT[format]
  );
}

/**
 * Fold the live Match into the series. Pure: returns `record` itself when nothing
 * changed, so callers persist only real changes.
 */
export function trackLiveMap(
  record: SeriesRecord | null,
  live: LiveMap,
  format: SeriesFormat,
  now: string,
): SeriesRecord | null {
  if (!live.running && !live.ended) {
    return record;
  }

  // A map from an earlier series, still held by its Match after a reset or rollover.
  if (record?.closedKeys.includes(live.key)) {
    return record;
  }

  // An admin edit or delete closed a result recorded before match.info. The
  // first game id to arrive is that same map: close it too and drop the marker,
  // so the correction survives and later maps in the Match are still recorded.
  if (
    record !== null &&
    live.key !== live.provisionalKey &&
    record.closedKeys.includes(correctedKey(live.provisionalKey))
  ) {
    return {
      ...record,
      closedKeys: [
        ...record.closedKeys.filter((key) => key !== correctedKey(live.provisionalKey)),
        live.key,
      ].slice(-MAX_CLOSED_KEYS),
    };
  }

  // Nothing is saved until a map ends, so group codes that never finish a map leave no record.
  if (record === null && !live.ended) {
    return null;
  }

  let next = record ?? newSeries(null, now);

  // A result recorded before match.info is keyed by the Match id; replace it
  // when the game id arrives instead of adding a second entry for the same map.
  const hasProvisional = next.maps.some((map) => map.key === live.provisionalKey);

  if (live.key !== live.provisionalKey && hasProvisional) {
    next = { ...next, maps: next.maps.filter((map) => map.key !== live.provisionalKey) };
  }

  const recorded = next.maps.find((map) => map.key === live.key);

  // A new game after a decided series opens the next series.
  if (recorded === undefined && isDecided(next.maps, format, next.startingWins ?? [0, 0])) {
    next = newSeries(next, now);
  }

  if (live.ended) {
    const result: SeriesMapResult = {
      key: live.key,
      map: live.map ?? "unknown",
      winningTeamId: live.winningTeamId,
      endedAt: recorded?.endedAt ?? now,
    };

    if (recorded?.map !== result.map || recorded.winningTeamId !== result.winningTeamId) {
      next = {
        ...next,
        maps: recorded === undefined
          ? [...next.maps, result]
          : next.maps.map((map) => (map.key === live.key ? result : map)),
      };
    }
  }

  return next;
}

/** The snapshot view; the live map shows as undecided until its Match ends. */
/** The saved Series as shown by Broadcast/admin views; no live map is added. */
export function savedSeriesState(
  groupCode: string,
  record: SeriesRecord | null,
  format: SeriesFormat,
): SeriesState {
  return seriesState(
    seriesIdOf(groupCode, record),
    record?.maps ?? [],
    format,
    null,
    [],
    record?.startingWins ?? [0, 0],
  );
}

export function seriesState(
  seriesId: string,
  results: readonly SeriesResult[],
  format: SeriesFormat,
  live: { key: string; map: string | null } | null,
  closedKeys: readonly string[] = [],
  startingWins: readonly [number, number] = [0, 0],
): SeriesState {
  const maps = results.map(({ map, winningTeamId }) => ({ map, winningTeamId }));
  const liveKey = live?.key;
  const liveRecorded = results.some((result) => result.key === liveKey);

  if (live !== null && live.map !== null && !liveRecorded && !closedKeys.includes(live.key)) {
    maps.push({ map: live.map, winningTeamId: null });
  }

  return {
    seriesId,
    wins: totalWins(startingWins, results),
    maps,
    decided: isDecided(results, format, startingWins),
  };
}
