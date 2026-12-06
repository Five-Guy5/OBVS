import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  PROTOCOL_VERSION,
  type IngestEvent,
  type IngestEventType,
  type IngestPayloads,
  type PlayerSnapshot,
} from "@obvs/protocol";

import { Broadcaster } from "../src/broadcast.js";
import { DEFAULT_CAPABILITIES, DEFAULT_PRODUCTION } from "../src/config.js";
import { MatchRegistry } from "../src/registry.js";
import { buildSnapshotContent } from "../src/snapshot.js";
import { applyEvent, initialMatchState, replay, type MatchState } from "../src/state.js";
import { GroupStore } from "../src/store.js";

let eventNumber = 0;

function event<T extends IngestEventType>(
  type: T,
  capturedAt: string,
  payload: IngestPayloads[T],
): IngestEvent {
  eventNumber += 1;
  return {
    protocolVersion: PROTOCOL_VERSION,
    eventId: `${type}-${eventNumber}`,
    type,
    capturedAt,
    payload,
  } as IngestEvent;
}

const T0 = "2026-12-04T20:00:00.000Z";
const at = (seconds: number): string => new Date(Date.parse(T0) + seconds * 1000).toISOString();

function player(puuid: string, teamId: 0 | 1, money: number, overrides: Partial<PlayerSnapshot> = {}): PlayerSnapshot {
  return {
    puuid,
    name: puuid,
    agent: "Jett",
    alive: true,
    health: null,
    shield: null,
    armor: "heavy",
    weapon: { primary: "Vandal", secondary: "Classic", equipped: "Vandal" },
    money,
    kda: { kills: 0, deaths: 0, assists: 0 },
    ult: { points: 0, max: 7 },
    spikeCarrier: false,
    observed: false,
    locked: true,
    roundSpend: 0,
    abilities: null,
    resources: null,
    availability: {},
    ...overrides,
  };
}

function scoreboard(players: PlayerSnapshot[], teamId: 0 | 1): IngestPayloads["scoreboard"] {
  return {
    players: players.map((entry) => ({
      puuid: entry.puuid,
      name: entry.name,
      agent: entry.agent ?? "Jett",
      teamId,
      kills: entry.kda?.kills ?? 0,
      deaths: entry.kda?.deaths ?? 0,
      assists: entry.kda?.assists ?? 0,
      money: entry.money ?? 0,
      alive: entry.alive ?? true,
      armor: entry.armor ?? "heavy",
      primaryWeapon: entry.weapon?.primary ?? null,
      spikeCarrier: entry.spikeCarrier ?? false,
      ult: entry.ult ?? { points: 0, max: 7 },
    })),
  };
}

function assertTime(value: string | null, seconds: number): void {
  assert.equal(value, at(seconds));
}

describe("live UI state", () => {
  it("derives the buy, combat, post-round, and next-round times", () => {
    let state = applyEvent(initialMatchState(), event("round", T0, { number: 1, phase: "shopping" }));
    assertTime(state.buyStartsAt, 0);
    assertTime(state.phaseEndsAt, 45);
    assertTime(state.roundStartsAt, 45);

    state = applyEvent(state, event("round", at(45), { number: 1, phase: "combat" }));
    assert.equal(state.buyStartsAt, null);
    assertTime(state.phaseEndsAt, 144);
    assertTime(state.roundStartsAt, 45);

    state = applyEvent(state, event("spike", at(50), { action: "planted", site: "A" }));
    assertTime(state.phaseEndsAt, 95);

    state = applyEvent(state, event("round", at(95), { number: 1, phase: "end" }));
    assertTime(state.phaseEndsAt, 102);
    assertTime(state.buyStartsAt, 102);
    assertTime(state.roundStartsAt, 132);

    state = applyEvent(state, event("round", at(102), { number: 2, phase: "shopping" }));
    assertTime(state.phaseEndsAt, 132);
    assertTime(state.roundStartsAt, 132);
  });

  it("shifts a tactical timeout and a tech pause without moving past phase starts", () => {
    let state = replay([event("round", T0, { number: 1, phase: "combat" })]);
    const combatStart = state.roundStartsAt;
    state = applyEvent(state, event("manual", at(10), { action: "timeout_left" }));
    assertTime(state.phaseEndsAt, 159);
    assert.equal(state.roundStartsAt, combatStart);
    assert.equal(state.pause?.kind, "timeout");

    state = replay([event("round", T0, { number: 1, phase: "combat" })]);
    state = applyEvent(state, event("manual", at(10), { action: "tech_pause_toggle" }));
    state = applyEvent(state, event("manual", at(25), { action: "tech_pause_toggle" }));
    assertTime(state.phaseEndsAt, 114);
    assert.equal(state.pause, null);
  });

  it("derives per-player buy spend and resets it on the next round", () => {
    const roster = {
      players: [
        { puuid: "p1", name: "One", agent: "Jett", teamId: 0 as const, slot: 1, locked: true },
        { puuid: "p2", name: "Two", agent: "Omen", teamId: 1 as const, slot: 6, locked: false },
      ],
    };
    let state = replay([
      event("roster", T0, roster),
      event("round", at(1), { number: 1, phase: "shopping" }),
      event("scoreboard", at(2), scoreboard([player("p1", 0, 8000), player("p2", 1, 8000)], 0)),
    ]);

    assert.equal(state.players.p1?.roundSpend, 0);
    assert.equal(state.players.p2?.roundSpend, 0);

    state = applyEvent(state, event("scoreboard", at(3), scoreboard([player("p1", 0, 6100), player("p2", 1, 8000)], 0)));
    assert.equal(state.players.p1?.roundSpend, 1900);
    // Selling the purchase refunds the spend instead of adding a second purchase.
    state = applyEvent(state, event("scoreboard", at(4), scoreboard([player("p1", 0, 8000), player("p2", 1, 8000)], 0)));
    assert.equal(state.players.p1?.roundSpend, 0);

    // Rebuying after the refund counts only the item that stayed bought.
    state = applyEvent(state, event("scoreboard", at(4.5), scoreboard([player("p1", 0, 5000), player("p2", 1, 8000)], 0)));
    assert.equal(state.players.p1?.roundSpend, 3000);

    state = applyEvent(state, event("round", at(5), { number: 2, phase: "shopping" }));
    assert.equal(state.players.p1?.roundSpend, 0);
    assert.equal(state.players.p2?.roundSpend, 0);

    // The first shopping scoreboard of the new buy is the balance after rewards.
    state = applyEvent(state, event("scoreboard", at(5.5), scoreboard([player("p1", 0, 8000), player("p2", 1, 8000)], 0)));
    state = applyEvent(state, event("scoreboard", at(6), scoreboard([player("p1", 0, 7000), player("p2", 1, 7000)], 0)));
    assert.equal(state.players.p1?.roundSpend, 1000);
    assert.equal(state.players.p2?.roundSpend, 1000);
  });

  it("keeps the scene, lock state, and snapshot timing visible to frontends", () => {
    const state = replay([
      event("scene", T0, { scene: "agent_select" }),
      event("roster", at(1), {
        players: [
          { puuid: "p1", name: "One", agent: "Jett", teamId: 0 as const, slot: 1, locked: true },
          { puuid: "p2", name: "Two", agent: "Omen", teamId: 0 as const, slot: 2, locked: false },
        ],
      }),
      event("round", at(2), { number: 0, phase: "shopping" }),
    ]);
    const content = buildSnapshotContent({
      groupCode: "group",
      match: { matchId: "match", state },
      seriesId: "series",
      seriesResults: [],
      production: DEFAULT_PRODUCTION,
      capabilities: DEFAULT_CAPABILITIES,
      display: { flipSides: true },
    });

    assert.equal(content.match?.scene, "agent_select");
    assertTime(content.match?.round.phaseEndsAt ?? null, 32);
    assert.equal(content.match?.round.roundStartsAt, at(32));
    assert.equal(content.display?.flipSides, true);
    const player = content.match?.teams[0].players[0];
    assert.equal(player?.locked, true);
    assert.equal(player?.roundSpend, null);
  });

  it("toggles the server-authoritative display flip in the next snapshot", () => {
    const registry = new MatchRegistry();
    const broadcaster = new Broadcaster(registry, {
      store: new GroupStore(null, DEFAULT_PRODUCTION),
      capabilities: DEFAULT_CAPABILITIES,
    });

    const before = broadcaster.snapshot("group");
    assert.equal(before.display?.flipSides, false);
    broadcaster.toggleFlip("group");
    const after = broadcaster.snapshot("group");
    assert.equal(after.display?.flipSides, true);
    assert.ok(after.sequence > before.sequence);
  });
});
