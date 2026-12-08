import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { ProductionConfig } from "@obvs/protocol";

import { createFixtureBackend, fixtureNeedsLogin } from "../src/admin/data/fixtures.js";
import { diffPaths } from "../src/admin/state/diff.js";
import { appendSample, linePoints } from "../src/admin/state/history.js";
import {
  clampStartingWins,
  startingWinOptions,
  overlayUrl,
  previewUrl,
  winsNeeded,
} from "../src/admin/state/urls.js";
import {
  errorSummary,
  errorsFromDetails,
  validateProduction,
} from "../src/admin/state/validation.js";
import type { StatusReport } from "../src/admin/api-types.js";

const DEFAULT_PRODUCTION: ProductionConfig = {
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

describe("admin URL builders", () => {
  it("keeps the group code in overlay URLs and uses same-origin preview routes", () => {
    assert.equal(
      overlayUrl("https://obvs.example.com", "/live", "group a"),
      "https://obvs.example.com/live?groupCode=group%20a",
    );
    assert.equal(previewUrl("/autoswitch", "group", null), "/autoswitch?groupCode=group");
    assert.equal(previewUrl("/timeout", "group", "overlays"), "/timeout?fixture=timeout");
  });

  it("limits starting wins to the format", () => {
    assert.equal(winsNeeded("BO1"), 1);
    assert.deepEqual(startingWinOptions("BO1"), [0]);
    assert.deepEqual(startingWinOptions("BO3"), [0, 1]);
    assert.deepEqual(startingWinOptions("BO5"), [0, 1, 2]);
    assert.deepEqual(clampStartingWins([2, 1], "BO1"), [0, 0]);
    assert.deepEqual(clampStartingWins([2, 1], "BO3"), [1, 1]);
  });
});

describe("admin validation", () => {
  it("flags fields and maps server paths to form keys", () => {
    const invalid: ProductionConfig = {
      ...DEFAULT_PRODUCTION,
      tournament: { ...DEFAULT_PRODUCTION.tournament, name: "" },
      teams: [
        { ...DEFAULT_PRODUCTION.teams[0], tricode: "" },
        DEFAULT_PRODUCTION.teams[1],
      ],
    };
    const errors = validateProduction(invalid);
    assert.equal(errors["tournament.name"], "Enter 1–64 characters.");
    assert.equal(errors["teams.0.tricode"], "Use 1–5 letters or digits.");
    assert.match(errorSummary(errors), /Tournament name: Enter 1/);
    assert.match(errorSummary(errors), /Team 1 tricode: Use 1/);

    assert.deepEqual(errorsFromDetails([
      "teams[0].name: must be 1-64 printable characters.",
      "teams[0].startingSide: teams must start on opposite sides.",
    ]), {
      "teams.0.name": "must be 1-64 printable characters.",
      "teams.side": "teams must start on opposite sides.",
    });
  });
});

describe("admin history and diff", () => {
  const status = {
    generatedAt: "2026-01-01T00:00:00.000Z",
    components: {
      server: { reachable: true },
      cv: {
        reachable: null,
        enabled: false,
        modelsLoaded: false,
        status: "disabled",
        framesSeen: null,
        extractionLatencyMs: null,
      },
    },
    matches: [],
    totals: {
      matches: 0,
      subscribers: 0,
      events: 0,
      eventRatePerSecond: 12,
      latency: { lastMs: 38, averageMs: 40 },
    },
    errors: [],
  } satisfies StatusReport;

  it("keeps a bounded sample history", () => {
    let history = appendSample([], status);
    for (let index = 0; index < 5; index += 1) history = appendSample(history, status, index, 3);
    assert.equal(history.length, 3);
    assert.equal(history.at(-1)?.events, 12);
  });

  it("draws line points with vertical headroom", () => {
    const points = linePoints([10, 20], 100, 100);
    const [, y] = points.split(" ")[0]!.split(",").map(Number);
    assert.ok(y !== undefined && y > 12 && y < 88);
    assert.equal(linePoints([], 100, 100), "");
  });

  it("lists changed configuration paths", () => {
    const left = { teams: [{ name: "A" }], seriesFormat: "BO1" };
    const right = { teams: [{ name: "B" }], seriesFormat: "BO1" };
    assert.deepEqual(diffPaths(left, right), ["teams.0.name"]);
  });
});

describe("admin fixtures", () => {
  it("separates login fixtures from authenticated screens", () => {
    assert.equal(fixtureNeedsLogin("login"), true);
    assert.equal(fixtureNeedsLogin("login-error"), true);
    assert.equal(fixtureNeedsLogin("monitoring-live"), false);
  });

  it("serves empty monitoring and invalid saves deterministically", async () => {
    const empty = createFixtureBackend("monitoring-empty");
    const status = await empty.getStatus();
    assert.equal(status.matches.length, 0);
    assert.equal(status.totals.eventRatePerSecond, 0);

    const invalid = createFixtureBackend("configure-invalid");
    await assert.rejects(
      () => invalid.saveConfig("mst-losr", DEFAULT_PRODUCTION),
      /production config is invalid/i,
    );
  });
});
