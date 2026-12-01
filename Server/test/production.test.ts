import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { ProductionConfig } from "@obvs/protocol";

import { DEFAULT_PRODUCTION } from "../src/config.js";
import {
  EXPORT_FORMAT,
  exportProduction,
  parseProductionConfig,
  parseProductionExport,
} from "../src/production.js";
import { idleSnapshot } from "../../Protocol/test/fixtures/index.js";

function errorsFor(patch: Record<string, unknown>): string[] {
  const result = parseProductionConfig({ ...DEFAULT_PRODUCTION, ...patch });

  return result.ok ? [] : result.errors;
}

function teamsWith(patch: Record<string, unknown>, index = 0): unknown[] {
  return DEFAULT_PRODUCTION.teams.map((team, position) =>
    position === index ? { ...team, ...patch } : team,
  );
}

describe("production config validation", () => {
  it("accepts the server default and the protocol fixture", () => {
    assert.equal(parseProductionConfig(DEFAULT_PRODUCTION).ok, true);
    assert.equal(parseProductionConfig(idleSnapshot.production).ok, true);
  });

  it("returns a copy, not the caller's object", () => {
    const result = parseProductionConfig(DEFAULT_PRODUCTION);

    assert.ok(result.ok);
    assert.notEqual(result.production, DEFAULT_PRODUCTION);
    assert.deepEqual(result.production, DEFAULT_PRODUCTION);
  });

  it("rejects unknown and missing fields", () => {
    assert.match(errorsFor({ seriesFromat: "BO3" })[0]!, /seriesFromat: is not a known field/);

    const { toasts: _toasts, ...withoutToasts } = DEFAULT_PRODUCTION;
    const result = parseProductionConfig(withoutToasts);
    assert.ok(!result.ok);
    assert.ok(result.errors.some((error) => /config\.toasts: is required/.test(error)));
  });

  it("checks teams", () => {
    assert.match(errorsFor({ teams: [DEFAULT_PRODUCTION.teams[0]] })[0]!, /exactly two teams/);
    assert.match(errorsFor({ teams: teamsWith({ tricode: "TOOLONG" }) })[0]!, /tricode/);
    assert.match(errorsFor({ teams: teamsWith({ name: "  " }) })[0]!, /teams\[0\]\.name/);
    const sameSides = teamsWith({ startingSide: "defense" });
    assert.match(errorsFor({ teams: sameSides })[0]!, /opposite sides/);
  });

  it("allows only plain http(s) URLs", () => {
    const tournament = (logoUrl: unknown) => ({ ...DEFAULT_PRODUCTION.tournament, logoUrl });

    assert.deepEqual(errorsFor({ tournament: tournament("https://cdn.example.com/a.png") }), []);
    assert.match(errorsFor({ tournament: tournament("javascript:alert(1)") })[0]!, /http\(s\) URL/);
    assert.match(errorsFor({ tournament: tournament("not a url") })[0]!, /http\(s\) URL/);
    assert.match(
      errorsFor({ tournament: tournament("https://user:pass@cdn.example.com/a.png") })[0]!,
      /credentials/,
    );
  });

  it("checks formats, numbers, and lists", () => {
    assert.match(errorsFor({ seriesFormat: "BO7" })[0]!, /seriesFormat/);
    assert.match(errorsFor({ timeout: { durationMs: 10, countsPerTeam: 2 } })[0]!, /durationMs/);
    const halfCount = { durationMs: 60_000, countsPerTeam: 1.5 };
    assert.match(errorsFor({ timeout: halfCount })[0]!, /countsPerTeam/);
    assert.match(errorsFor({ watermark: { text: "OBVS", enabled: "yes" } })[0]!, /enabled/);
    const badOverride = { p1: "bad\u0001name" };
    assert.match(errorsFor({ playerNameOverrides: badOverride })[0]!, /playerNameOverrides\.p1/);
    assert.match(
      errorsFor({ toasts: [{ id: "a", text: "One" }, { id: "a", text: "Two" }] })[0]!,
      /already used/,
    );
    assert.match(
      errorsFor({ sponsors: [{ name: "S", logoUrl: null, durationMs: 15_000 }] })[0]!,
      /sponsors\[0\]\.logoUrl/,
    );
  });

  it("reports every problem at once", () => {
    const errors = errorsFor({ seriesFormat: "BO7", watermark: null, toasts: "none" });

    assert.equal(errors.length, 3);
  });

  it("rejects non-object input", () => {
    assert.equal(parseProductionConfig(null).ok, false);
    assert.equal(parseProductionConfig([]).ok, false);
  });
});

describe("production config export", () => {
  const production: ProductionConfig = { ...DEFAULT_PRODUCTION, seriesFormat: "BO5" };

  it("round-trips through JSON", () => {
    const exported = JSON.parse(JSON.stringify(exportProduction("group_1", production)));
    const result = parseProductionExport(exported);

    assert.equal(exported.format, EXPORT_FORMAT);
    assert.equal(exported.groupCode, "group_1");
    assert.ok(result.ok);
    assert.deepEqual(result.production, production);
  });

  it("rejects other formats and versions", () => {
    const exported = exportProduction("group_1", production);

    assert.deepEqual(parseProductionExport({ ...exported, format: "other" }), {
      ok: false,
      errors: [`export.format: must be "${EXPORT_FORMAT}".`],
    });
    assert.deepEqual(parseProductionExport({ ...exported, version: 2 }), {
      ok: false,
      errors: ["export.version: only version 1 is supported."],
    });
    assert.equal(parseProductionExport(production).ok, false);
  });

  it("validates the config inside the envelope", () => {
    const exported = exportProduction("group_1", production);
    const result = parseProductionExport({
      ...exported,
      production: { ...production, seriesFormat: "BO7" },
    });

    assert.ok(!result.ok);
    assert.match(result.errors[0]!, /seriesFormat/);
  });
});
