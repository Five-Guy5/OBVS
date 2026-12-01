import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";

import {
  PROTOCOL_VERSION,
  type BroadcastSnapshot,
  type IngestEvent,
  type ProductionConfig,
} from "@obvs/protocol";

import { Broadcaster } from "../src/broadcast.js";
import { DEFAULT_CAPABILITIES, DEFAULT_PRODUCTION } from "../src/config.js";
import { MatchRegistry } from "../src/registry.js";
import { fileNameOf, GroupStore, StoreFullError } from "../src/store.js";
import { ingestSequence } from "../../Protocol/test/fixtures/index.js";

const observer = { name: "Observer", clientVersion: "0.1.0", connectedAt: "2026-01-01T00:00:00Z" };
const production: ProductionConfig = { ...DEFAULT_PRODUCTION, seriesFormat: "BO3" };
const NOW = "2026-01-01T00:00:00.000Z";

let dataDir: string;

function groupFiles(): string[] {
  return readdirSync(join(dataDir, "groups")).sort();
}

describe("group store", () => {
  beforeEach(() => {
    dataDir = mkdtempSync(join(tmpdir(), "obvs-store-"));
  });

  afterEach(() => {
    rmSync(dataDir, { recursive: true, force: true });
  });

  it("falls back to the default config for unconfigured groups", () => {
    const store = new GroupStore(dataDir, DEFAULT_PRODUCTION);

    assert.deepEqual(store.production("group_1"), DEFAULT_PRODUCTION);
    assert.equal(store.config("group_1"), null);
    assert.equal(store.has("group_1"), false);
  });

  it("keeps config and Series across a restart", () => {
    const first = new GroupStore(dataDir, DEFAULT_PRODUCTION);
    assert.equal(first.setProduction("group_1", production, NOW), "created");
    assert.equal(first.setProduction("group_1", production, NOW), "updated");
    first.resetSeries("group_1", NOW);

    const restarted = new GroupStore(dataDir, DEFAULT_PRODUCTION);

    assert.deepEqual(restarted.production("group_1"), production);
    assert.equal(restarted.config("group_1")?.updatedAt, NOW);
    assert.equal(restarted.series("group_1")?.number, 1);
    assert.deepEqual(restarted.groups(), [
      { groupCode: "group_1", configUpdatedAt: NOW, seriesNumber: 1 },
    ]);
  });

  it("keeps group codes that differ only by case in separate files", () => {
    const store = new GroupStore(dataDir, DEFAULT_PRODUCTION);
    store.setProduction("Team", production, NOW);
    store.setProduction("team", DEFAULT_PRODUCTION, NOW);

    assert.deepEqual(groupFiles(), [fileNameOf("Team"), fileNameOf("team")].sort());
    assert.equal(fileNameOf("Team"), "~team.json");

    const restarted = new GroupStore(dataDir, DEFAULT_PRODUCTION);
    assert.equal(restarted.production("Team").seriesFormat, "BO3");
    assert.equal(restarted.production("team").seriesFormat, "BO1");
  });

  it("deletes the file once a group has nothing saved", () => {
    const store = new GroupStore(dataDir, DEFAULT_PRODUCTION);
    store.setProduction("group_1", production, NOW);

    assert.equal(store.deleteProduction("group_1"), true);
    assert.equal(store.deleteProduction("group_1"), false);
    assert.deepEqual(groupFiles(), []);
    assert.deepEqual(store.production("group_1"), DEFAULT_PRODUCTION);
    assert.equal(store.has("group_1"), false);
    assert.deepEqual(store.groups(), []);
  });

  it("quarantines unreadable files instead of loading or deleting them", () => {
    new GroupStore(dataDir, DEFAULT_PRODUCTION);
    const groups = join(dataDir, "groups");
    writeFileSync(join(groups, "broken.json"), "{ not json");
    writeFileSync(
      join(groups, "other.json"),
      JSON.stringify({ version: 1, groupCode: "group_1", config: null, series: null }),
    );
    writeFileSync(join(groups, "group_2.json.123.tmp"), "half-written");

    const store = new GroupStore(dataDir, DEFAULT_PRODUCTION);
    const files = groupFiles();

    assert.deepEqual(store.groups(), []);
    assert.equal(files.length, 2);
    assert.ok(files.every((name) => /\.json\.corrupt-\d+$/.test(name)), files.join(", "));
  });

  it("skips an unreadable entry instead of refusing to start", () => {
    const first = new GroupStore(dataDir, DEFAULT_PRODUCTION);
    first.setProduction("group_1", production, NOW);
    mkdirSync(join(dataDir, "groups", "folder.json"));

    const store = new GroupStore(dataDir, DEFAULT_PRODUCTION);

    assert.deepEqual(store.production("group_1"), production);
  });

  it("keeps a recorded map in memory and saves it once writing works again", () => {
    const store = new GroupStore(dataDir, DEFAULT_PRODUCTION);
    const groups = join(dataDir, "groups");
    rmSync(groups, { recursive: true });

    const saved = store.updateSeries("group_1", () => ({
      number: 1,
      startedAt: NOW,
      maps: [{ key: "g0", map: "Haven", winningTeamId: 0, endedAt: NOW }],
      closedKeys: [],
    }));
    assert.equal(saved, true);
    assert.equal(store.series("group_1")?.maps.length, 1);

    mkdirSync(groups);
    store.flush();

    const restarted = new GroupStore(dataDir, DEFAULT_PRODUCTION);
    assert.equal(restarted.series("group_1")?.maps[0]?.map, "Haven");
  });

  it("deletes a group's Series", () => {
    const store = new GroupStore(dataDir, DEFAULT_PRODUCTION);
    store.resetSeries("group_1", NOW);

    assert.equal(store.deleteSeries("group_1"), true);
    assert.equal(store.deleteSeries("group_1"), false);
    assert.equal(store.has("group_1"), false);
    assert.deepEqual(groupFiles(), []);
  });

  it("leaves memory unchanged when an admin write fails", () => {
    const store = new GroupStore(dataDir, DEFAULT_PRODUCTION);
    rmSync(join(dataDir, "groups"), { recursive: true });

    assert.throws(() => store.setProduction("group_1", production, NOW));
    assert.equal(store.config("group_1"), null);
  });

  it("caps how many groups an admin can configure", () => {
    const store = new GroupStore(null, DEFAULT_PRODUCTION);

    for (let index = 0; index < 1000; index += 1) {
      store.setProduction(`group_${index}`, production, NOW);
    }

    assert.throws(() => store.setProduction("one_more", production, NOW), StoreFullError);
    assert.equal(store.setProduction("group_0", DEFAULT_PRODUCTION, NOW), "updated");
  });

  it("caps unconfigured Series without deleting any, and never caps configured groups", () => {
    const store = new GroupStore(dataDir, DEFAULT_PRODUCTION);
    const series = (key: string) => ({
      number: 1,
      startedAt: NOW,
      maps: [{ key, map: "Haven", winningTeamId: 0 as const, endedAt: NOW }],
      closedKeys: [],
    });
    store.setProduction("real_group", production, NOW);

    // Anyone can create these through open ingest by ending a map under a new group code.
    for (let index = 0; index < 500; index += 1) {
      store.updateSeries(`junk_${index}`, () => series(`g${index}`));
    }

    assert.throws(() => store.updateSeries("junk_500", () => series("g500")), StoreFullError);
    assert.equal(store.has("junk_0"), true);
    assert.ok(groupFiles().includes(fileNameOf("junk_0")));

    // An admin-configured group still records its Series and new groups can still be configured.
    assert.equal(store.updateSeries("real_group", () => series("real")), true);
    assert.equal(store.setProduction("another_group", production, NOW), "created");
  });

  it("honours a configured series-only cap", () => {
    const store = new GroupStore(null, DEFAULT_PRODUCTION, 1);
    const series = (key: string) => ({
      number: 1,
      startedAt: NOW,
      maps: [{ key, map: "Haven", winningTeamId: 0 as const, endedAt: NOW }],
      closedKeys: [],
    });

    assert.equal(store.updateSeries("first", () => series("g0")), true);
    assert.throws(() => store.updateSeries("second", () => series("g1")), StoreFullError);
  });

  it("tells listeners about every saved change", () => {
    const store = new GroupStore(null, DEFAULT_PRODUCTION);
    const changed: string[] = [];
    store.onChange((groupCode) => changed.push(groupCode));

    store.setProduction("group_1", production, NOW);
    store.resetSeries("group_2", NOW);
    store.updateSeries("group_2", (current) => current);

    assert.deepEqual(changed, ["group_1", "group_2"]);
  });

  it("resolves the winner from the score when the Client sends none", () => {
    const registry = new MatchRegistry();
    const store = new GroupStore(null, DEFAULT_PRODUCTION);
    const broadcaster = new Broadcaster(registry, { store, capabilities: DEFAULT_CAPABILITIES });
    const claim = registry.claim("group_1", observer);
    assert.ok(claim.ok);

    // What the real Client sends: GEP gives it no winner, so match.end carries null.
    const event = (eventId: string, second: number, rest: object) =>
      ({
        protocolVersion: PROTOCOL_VERSION,
        eventId,
        capturedAt: `2026-01-01T00:00:0${second}.000Z`,
        ...rest,
      }) as IngestEvent;
    const info = { matchId: "g1", map: "Bind" };
    claim.match.append(event("info", 1, { type: "match.info", payload: info }));
    claim.match.append(event("score", 2, { type: "score", payload: { rounds: [7, 13] } }));
    claim.match.append(event("end", 3, { type: "match.end", payload: { winningTeamId: null } }));

    const series = broadcaster.snapshot("group_1").series;
    assert.deepEqual(series.maps, [{ map: "Bind", winningTeamId: 1 }]);
    assert.deepEqual(series.wins, [0, 1]);
    assert.equal(series.decided, true);
    broadcaster.close();
  });

  it("keeps a reset Series clear of the ended Match that is still held", () => {
    const registry = new MatchRegistry();
    const store = new GroupStore(null, DEFAULT_PRODUCTION);
    const broadcaster = new Broadcaster(registry, { store, capabilities: DEFAULT_CAPABILITIES });
    const claim = registry.claim("group_1", observer);
    assert.ok(claim.ok);

    for (const next of ingestSequence) {
      claim.match.append(next);
    }
    store.resetSeries("group_1");
    const late = { ...ingestSequence[1]!, eventId: "late", capturedAt: "2026-01-01T00:00:30Z" };
    claim.match.append(late);

    const series = broadcaster.snapshot("group_1").series;
    assert.equal(series.seriesId, "series-group_1-2");
    assert.deepEqual(series.maps, []);
    assert.deepEqual(series.wins, [0, 0]);
    broadcaster.close();
  });

  it("keeps pushing live snapshots when the Series cannot be saved", async () => {
    class FailingStore extends GroupStore {
      override updateSeries(): boolean {
        throw new Error("disk unavailable");
      }
    }

    const registry = new MatchRegistry();
    const store = new FailingStore(null, DEFAULT_PRODUCTION);

    const broadcaster = new Broadcaster(registry, { store, capabilities: DEFAULT_CAPABILITIES });
    const received: BroadcastSnapshot[] = [];
    broadcaster.subscribe("group_1", { send: (data) => received.push(JSON.parse(data)) });
    const claim = registry.claim("group_1", observer);
    assert.ok(claim.ok);

    const waitFor = async (condition: () => boolean) => {
      for (let attempt = 0; attempt < 100 && !condition(); attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
    };

    for (const next of ingestSequence.slice(0, -1)) {
      claim.match.append(next);
    }
    await waitFor(() => received.at(-1)?.match?.map === "/Game/Maps/Haven/Haven");

    // match.end alone: the Series save fails, and the push must still go out.
    claim.match.append(ingestSequence.at(-1)!);
    const ended = () => received.at(-1)?.match?.running === false;
    await waitFor(ended);

    assert.equal(received.at(-1)?.match?.map, "/Game/Maps/Haven/Haven");
    assert.equal(ended(), true);
    assert.equal(store.has("group_1"), false);
    broadcaster.close();
  });

  it("keeps a recorded map after the Match is removed and the server restarts", () => {
    const registry = new MatchRegistry();
    const store = new GroupStore(dataDir, DEFAULT_PRODUCTION);
    const broadcaster = new Broadcaster(registry, { store, capabilities: DEFAULT_CAPABILITIES });
    const claim = registry.claim("group_1", observer);
    assert.ok(claim.ok);

    for (const next of ingestSequence) {
      claim.match.append(next);
    }
    registry.remove(claim.match);
    broadcaster.close();

    const restarted = new Broadcaster(new MatchRegistry(), {
      store: new GroupStore(dataDir, DEFAULT_PRODUCTION),
      capabilities: DEFAULT_CAPABILITIES,
    });
    const snapshot = restarted.snapshot("group_1");

    assert.equal(snapshot.match, null);
    assert.deepEqual(snapshot.series.maps, [{ map: "/Game/Maps/Haven/Haven", winningTeamId: 0 }]);
    assert.equal(snapshot.series.decided, true);
    assert.ok(existsSync(join(dataDir, "groups", fileNameOf("group_1"))));
    restarted.close();
  });
});
