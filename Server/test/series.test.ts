import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { SeriesFormat, TeamId } from "@obvs/protocol";

import {
  editMapWinner,
  isDecided,
  newSeries,
  removeMapResult,
  seriesIdOf,
  seriesState,
  trackLiveMap,
  type LiveMap,
  type SeriesRecord,
} from "../src/series.js";

const NOW = "2026-01-01T00:00:00.000Z";

function ended(key: string, winningTeamId: TeamId | null, map = `map-${key}`): LiveMap {
  return { key, provisionalKey: `match-${key}`, map, running: false, ended: true, winningTeamId };
}

function running(key: string, map = `map-${key}`): LiveMap {
  return { ...ended(key, null, map), running: true, ended: false };
}

/** Plays each map to its end, as the Broadcaster does event by event. */
function play(format: SeriesFormat, winners: Array<TeamId | null>): SeriesRecord | null {
  let record: SeriesRecord | null = null;

  winners.forEach((winner, index) => {
    record = trackLiveMap(record, running(`g${index}`), format, NOW);
    record = trackLiveMap(record, ended(`g${index}`, winner), format, NOW);
  });

  return record;
}

describe("series decision", () => {
  it("needs one, two, or three wins for BO1, BO3, and BO5", () => {
    assert.equal(isDecided(play("BO1", [0])!.maps, "BO1"), true);
    assert.equal(isDecided(play("BO3", [0])!.maps, "BO3"), false);
    assert.equal(isDecided(play("BO3", [0, 0])!.maps, "BO3"), true);
    assert.equal(isDecided(play("BO5", [1, 0, 1])!.maps, "BO5"), false);
    assert.equal(isDecided(play("BO5", [1, 0, 1, 1])!.maps, "BO5"), true);
  });

  it("records a draw as a map with no winner", () => {
    const record = play("BO1", [null])!;

    assert.deepEqual(record.maps.map((map) => map.winningTeamId), [null]);
    assert.deepEqual(seriesState("s", record.maps, "BO1", null).wins, [0, 0]);
    assert.equal(isDecided(record.maps, "BO1"), true);
  });

  it("decides a level series once every map is played", () => {
    const record = play("BO3", [0, null, 1])!;

    assert.deepEqual(seriesState("s", record.maps, "BO3", null).wins, [1, 1]);
    assert.equal(isDecided(record.maps, "BO3"), true);
  });

  it("adds seeded starting wins to recorded maps and decides from them", () => {
    const seeded = newSeries(null, NOW, [1, 0]);
    assert.deepEqual(seeded.startingWins, [1, 0]);
    assert.equal(isDecided(seeded.maps, "BO3", seeded.startingWins), false);

    const record = trackLiveMap(seeded, ended("g0", 0), "BO3", NOW)!;
    assert.deepEqual(
      seriesState("s", record.maps, "BO3", null, [], record.startingWins).wins,
      [2, 0],
    );
    assert.equal(isDecided(record.maps, "BO3", record.startingWins), true);

    const next = newSeries(record, NOW);
    assert.deepEqual(next.startingWins, [0, 0]);
  });
});

describe("tracking the live map", () => {
  it("saves nothing for a group until one of its maps ends", () => {
    const idle: LiveMap = { ...running("g0"), running: false };

    assert.equal(trackLiveMap(null, idle, "BO3", NOW), null);
    assert.equal(trackLiveMap(null, running("g0"), "BO3", NOW), null);
    assert.deepEqual(trackLiveMap(null, ended("g0", 1), "BO3", NOW), {
      number: 1,
      startedAt: NOW,
      maps: [{ key: "g0", map: "map-g0", winningTeamId: 1, endedAt: NOW }],
      startingWins: [0, 0],
      closedKeys: [],
    });
  });

  it("never counts a map from an earlier series again", () => {
    const decided = play("BO1", [0])!;
    const reset = newSeries(decided, NOW);

    assert.deepEqual(reset.closedKeys, ["g0"]);
    assert.equal(trackLiveMap(reset, ended("g0", 0), "BO1", NOW), reset);
    assert.equal(trackLiveMap(reset, running("g0"), "BO1", NOW), reset);

    const view = seriesState("s", reset.maps, "BO1", { key: "g0", map: "Haven" }, reset.closedKeys);
    assert.deepEqual(view.maps, []);
  });

  it("keeps an admin edit when a held Match sends another event", () => {
    const record = play("BO1", [0])!;
    const edited = editMapWinner(record, 0, 1);

    assert.ok(edited !== null);
    assert.deepEqual(edited.maps.map((map) => map.winningTeamId), [1]);
    assert.equal(trackLiveMap(edited, ended("g0", 0), "BO1", NOW), edited);
    assert.equal(editMapWinner(record, 9, 1), null);
  });

  it("deletes a recorded map, keeping the rest in order and blocking its late events", () => {
    const record = play("BO3", [0, 1, 0])!;
    const deleted = removeMapResult(record, 1);

    assert.ok(deleted !== null);
    assert.deepEqual(deleted.maps.map((map) => map.key), ["g0", "g2"]);
    assert.deepEqual(deleted.maps.map((map) => map.winningTeamId), [0, 0]);
    assert.equal(removeMapResult(record, 9), null);
    assert.equal(removeMapResult(deleted, 0)?.maps.map((map) => map.key).join(), "g2");
    assert.equal(trackLiveMap(deleted, ended("g1", 1), "BO3", NOW), deleted);
  });

  it("keeps a correction or delete when the game id arrives after match.info", () => {
    const provisional: LiveMap = {
      key: "match-1",
      provisionalKey: "match-1",
      map: "Haven",
      running: false,
      ended: true,
      winningTeamId: 0,
    };
    const lateInfo: LiveMap = { ...provisional, key: "g0" };
    const recorded = trackLiveMap(null, provisional, "BO3", NOW)!;

    const deleted = removeMapResult(recorded, 0)!;
    const afterDelete = trackLiveMap(deleted, lateInfo, "BO3", NOW)!;
    assert.deepEqual(afterDelete.maps, []);
    assert.ok(afterDelete.closedKeys.includes("g0"));
    assert.deepEqual(
      seriesState("s", afterDelete.maps, "BO3", { key: "g0", map: "Haven" }, afterDelete.closedKeys)
        .maps,
      [],
    );
    const nextMap = trackLiveMap(afterDelete, { ...lateInfo, key: "g1", winningTeamId: 1 }, "BO3", NOW)!;
    assert.deepEqual(nextMap.maps.map((map) => map.key), ["g1"]);

    const edited = editMapWinner(recorded, 0, 1)!;
    const afterEdit = trackLiveMap(edited, lateInfo, "BO3", NOW)!;
    assert.deepEqual(afterEdit.maps.map((map) => map.winningTeamId), [1]);
    assert.ok(afterEdit.closedKeys.includes("g0"));
    assert.deepEqual(
      seriesState("s", afterEdit.maps, "BO3", { key: "g0", map: "Haven" }, afterEdit.closedKeys).maps,
      [{ map: "Haven", winningTeamId: 1 }],
    );
  });

  it("returns the same record when nothing changed", () => {
    const record = play("BO3", [0])!;

    assert.equal(trackLiveMap(record, ended("g0", 0), "BO3", NOW), record);
    assert.equal(trackLiveMap(record, running("g1"), "BO3", NOW), record);
  });

  it("corrects a map whose late events change the winner, keeping its end time", () => {
    const record = play("BO3", [0])!;
    const corrected = trackLiveMap(record, ended("g0", 1), "BO3", "2026-01-01T01:00:00.000Z")!;

    assert.deepEqual(corrected.maps, [{ ...record.maps[0]!, winningTeamId: 1 }]);
  });

  it("opens the next series when a new game starts after a decided one", () => {
    const decided = play("BO1", [0])!;
    const next = trackLiveMap(decided, running("g1"), "BO1", NOW)!;

    assert.equal(next.number, 2);
    assert.deepEqual(next.maps, []);
    assert.equal(seriesIdOf("group_1", decided), "series-group_1");
    assert.equal(seriesIdOf("group_1", next), "series-group_1-2");
  });

  it("replaces a provisional result once the game id arrives", () => {
    const provisional: LiveMap = { ...ended("g0", 0), key: "match-g0" };
    const record = trackLiveMap(null, provisional, "BO3", NOW);
    const keyed = trackLiveMap(record, ended("g0", 0), "BO3", NOW)!;

    assert.deepEqual(keyed.maps.map((map) => map.key), ["g0"]);
  });
});

describe("series snapshot view", () => {
  it("shows the live map as undecided until it is recorded", () => {
    const record = play("BO3", [0])!;
    const state = seriesState("s", record.maps, "BO3", { key: "g1", map: "Bind" });

    assert.deepEqual(state.maps, [
      { map: "map-g0", winningTeamId: 0 },
      { map: "Bind", winningTeamId: null },
    ]);
    assert.deepEqual(state.wins, [1, 0]);
  });
});
