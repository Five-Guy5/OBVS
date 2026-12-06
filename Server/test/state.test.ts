import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { PROTOCOL_VERSION, type IngestEvent } from "@obvs/protocol";

import { Match } from "../src/match.js";
import { applyEvent, initialMatchState, replay, type MatchState } from "../src/state.js";
import { ingestSequence } from "../../Protocol/test/fixtures/index.js";

const observer = { name: "Observer", clientVersion: "0.1.0", connectedAt: "2026-01-01T00:00:00Z" };

function event<TType extends IngestEvent["type"]>(
  eventId: string,
  type: TType,
  capturedAt: string,
  payload: Extract<IngestEvent, { type: TType }>["payload"],
): IngestEvent {
  return { protocolVersion: PROTOCOL_VERSION, eventId, type, capturedAt, payload } as IngestEvent;
}

function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null) {
    for (const child of Object.values(value)) {
      deepFreeze(child);
    }
    Object.freeze(value);
  }

  return value;
}

describe("applyEvent against the recorded ingest fixture", () => {
  const state = replay(ingestSequence);

  it("derives match info, round, spike, and result", () => {
    assert.equal(state.map, "/Game/Maps/Haven/Haven");
    assert.equal(state.gameMode, "Standard");
    assert.deepEqual(state.round, { number: 1, phase: "shopping" });
    assert.deepEqual(state.spike, { status: "planted", site: "A" });
    assert.deepEqual(state.roundsWon, [0, 0]);
    assert.equal(state.running, false);
    assert.equal(state.ended, true);
    assert.equal(state.winningTeamId, 0);
    assert.equal(state.observedPuuid, "player-1");
  });

  it("merges roster and scoreboard data per player", () => {
    const ace = state.players["player-1"];

    assert.ok(ace);
    assert.equal(ace.slot, 1);
    assert.equal(ace.agent, "Jett");
    assert.deepEqual(ace.kda, { kills: 3, deaths: 1, assists: 2 });
    assert.equal(ace.money, 3900);
    assert.deepEqual(ace.weapon, { primary: "Vandal", secondary: null, equipped: null });
    assert.equal(ace.availability.money?.updatedAt, "2026-01-01T00:00:06.000Z");
    assert.equal(state.players["player-6"]?.alive, false);
  });

  it("is deterministic and never mutates its input", () => {
    let frozen: MatchState = deepFreeze(initialMatchState());

    for (const next of ingestSequence) {
      frozen = deepFreeze(applyEvent(frozen, next));
    }

    assert.deepEqual(frozen, state);
    assert.deepEqual(replay(ingestSequence), state);
  });

  it("reaches the same state when events arrive out of capture order", () => {
    const match = new Match("group_1", observer);

    for (const next of [...ingestSequence].reverse()) {
      match.append(next);
    }

    match.append(ingestSequence[3]!);
    assert.deepEqual(match.state, state);
  });
});

describe("applyEvent round tracking", () => {
  it("records a round result with the spike outcome or timeout as the reason", () => {
    const state = replay([
      event("r1", "round", "2026-01-01T00:00:01Z", { number: 1, phase: "combat" }),
      event("s1", "spike", "2026-01-01T00:00:02Z", { action: "planted", site: "B" }),
      event("s2", "spike", "2026-01-01T00:00:03Z", { action: "detonated" }),
      event("c1", "score", "2026-01-01T00:00:04Z", { rounds: [0, 1] }),
      event("r2", "round", "2026-01-01T00:00:05Z", { number: 2, phase: "shopping" }),
      event("c2", "score", "2026-01-01T00:00:06Z", { rounds: [1, 1] }),
    ]);

    assert.deepEqual(state.roundHistory, [
      { roundNumber: 1, winningTeamId: 1, reason: "detonated", recordedAt: "2026-01-01T00:00:04Z" },
      { roundNumber: 2, winningTeamId: 0, reason: "timeout", recordedAt: "2026-01-01T00:00:06Z" },
    ]);
    assert.equal(state.spike, null);
    assert.deepEqual(state.roundsWon, [1, 1]);
  });

  it("holds the displayed round until the next buy phase", () => {
    let state = applyEvent(
      initialMatchState(),
      event("r1", "round", "2026-01-01T00:00:01Z", { number: 1, phase: "shopping" }),
    );
    assert.equal(state.displayRound, 1);

    state = applyEvent(state, event("r2", "round", "2026-01-01T00:00:10Z", { number: 1, phase: "end" }));
    assert.equal(state.displayRound, 1);

    // GEP may already report the next number during the post-round screen.
    state = applyEvent(state, event("r3", "round", "2026-01-01T00:00:12Z", { number: 2, phase: "end" }));
    assert.equal(state.displayRound, 1);

    state = applyEvent(state, event("r4", "round", "2026-01-01T00:00:20Z", { number: 2, phase: "shopping" }));
    assert.equal(state.displayRound, 2);
  });

  it("does not invent history when the score jumps", () => {
    const state = replay([
      event("c1", "score", "2026-01-01T00:00:01Z", { rounds: [5, 3] }),
    ]);

    assert.deepEqual(state.roundsWon, [5, 3]);
    assert.deepEqual(state.roundHistory, []);
  });

  it("starts the next map fresh when GEP reports a new game id", () => {
    const state = replay([
      ...ingestSequence,
      event("next", "match.info", "2026-01-01T00:10:00.000Z", { matchId: "map-2", map: "Bind" }),
    ]);

    assert.equal(state.gameId, "map-2");
    assert.equal(state.map, "Bind");
    assert.equal(state.running, true);
    assert.equal(state.ended, false);
    assert.deepEqual(state.players, {});
  });

  it("keeps state when match.info repeats the same game id", () => {
    const state = replay([
      ...ingestSequence.slice(0, 7),
      event("again", "match.info", "2026-01-01T00:00:06.500Z", { matchId: "fixture-match" }),
    ]);

    assert.ok(state.players["player-1"]);
    assert.equal(state.map, "/Game/Maps/Haven/Haven");
  });

  it("takes the map winner from the final score when match.end has none", () => {
    const won = replay([
      event("c1", "score", "2026-01-01T00:00:01Z", { rounds: [13, 7] }),
      event("end", "match.end", "2026-01-01T00:00:02Z", { winningTeamId: null }),
    ]);
    const drawn = replay([
      event("c1", "score", "2026-01-01T00:00:01Z", { rounds: [12, 12] }),
      event("end", "match.end", "2026-01-01T00:00:02Z", { winningTeamId: null }),
    ]);
    const named = replay([
      event("c1", "score", "2026-01-01T00:00:01Z", { rounds: [13, 7] }),
      event("end", "match.end", "2026-01-01T00:00:02Z", { winningTeamId: 1 }),
    ]);

    assert.equal(won.winningTeamId, 0);
    assert.equal(drawn.winningTeamId, null);
    assert.equal(named.winningTeamId, 1);
  });

  it("records a manual spike plant with the manual source", () => {
    const state = replay([
      event("m1", "manual", "2026-01-01T00:00:01Z", { action: "spike_planted" }),
    ]);

    assert.deepEqual(state.spike, { status: "planted", site: null });
    assert.equal(state.availability.spike?.source, "manual");
  });
});

describe("applyEvent pause state", () => {
  const timeout = { durationMs: 30_000, countsPerTeam: 2 };

  it("starts a tech pause and clears it with the next toggle", () => {
    const started = replay(
      [event("p1", "manual", "2026-01-01T00:00:10Z", { action: "tech_pause_toggle" })],
      timeout,
    );
    const cleared = applyEvent(
      started,
      event("p2", "manual", "2026-01-01T00:00:11Z", { action: "tech_pause_toggle" }),
      timeout,
    );

    assert.deepEqual(started.pause, {
      kind: "tech",
      teamId: null,
      startedAt: "2026-01-01T00:00:10Z",
    });
    assert.deepEqual(started.timeoutsUsed, [0, 0]);
    assert.equal(cleared.pause, null);
  });

  it("keeps a tech pause running past the timeout duration", () => {
    const state = replay(
      [
        event("p1", "manual", "2026-01-01T00:00:10Z", { action: "tech_pause_toggle" }),
        event("o1", "observing", "2026-01-01T01:00:00Z", { puuid: "player-1" }),
      ],
      timeout,
    );

    assert.equal(state.pause?.kind, "tech");
  });

  it("starts a tactical timeout for the side the action names", () => {
    const left = replay(
      [event("p1", "manual", "2026-01-01T00:00:10Z", { action: "timeout_left" })],
      timeout,
    );
    const right = replay(
      [event("p2", "manual", "2026-01-01T00:00:10Z", { action: "timeout_right" })],
      timeout,
    );

    assert.deepEqual(left.pause, {
      kind: "timeout",
      teamId: 0,
      durationMs: 30_000,
      startedAt: "2026-01-01T00:00:10Z",
      endsAt: "2026-01-01T00:00:40.000Z",
    });
    assert.deepEqual(left.timeoutsUsed, [1, 0]);
    assert.equal(right.pause?.kind === "timeout" && right.pause.teamId, 1);
    assert.deepEqual(right.timeoutsUsed, [0, 1]);
  });

  it("ends the same team's timeout on the next hotkey and keeps it consumed", () => {
    const state = replay(
      [
        event("r1", "round", "2026-01-01T00:00:00Z", { number: 1, phase: "combat" }),
        event("p1", "manual", "2026-01-01T00:00:10Z", { action: "timeout_left" }),
        event("p2", "manual", "2026-01-01T00:00:20Z", { action: "timeout_left" }),
      ],
      timeout,
    );

    assert.equal(state.pause, null);
    assert.deepEqual(state.timeoutsUsed, [1, 0]);
    assert.equal(Date.parse(state.phaseEndsAt ?? ""), Date.parse("2026-01-01T00:01:49Z"));

    const otherTeam = replay(
      [
        event("r1", "round", "2026-01-01T00:00:00Z", { number: 1, phase: "combat" }),
        event("p1", "manual", "2026-01-01T00:00:10Z", { action: "timeout_left" }),
        event("p2", "manual", "2026-01-01T00:00:20Z", { action: "timeout_right" }),
      ],
      timeout,
    );
    assert.equal(otherTeam.pause?.kind, "timeout");
    assert.equal(otherTeam.pause?.teamId, 0);
    assert.deepEqual(otherTeam.timeoutsUsed, [1, 0]);
  });

  it("enforces countsPerTeam", () => {
    const state = replay(
      [
        event("p1", "manual", "2026-01-01T00:00:10Z", { action: "timeout_left" }),
        event("r1", "round", "2026-01-01T00:00:11Z", { number: 1, phase: "end" }),
        event("p2", "manual", "2026-01-01T00:00:12Z", { action: "timeout_left" }),
        event("r2", "round", "2026-01-01T00:00:13Z", { number: 2, phase: "shopping" }),
        event("p3", "manual", "2026-01-01T00:00:14Z", { action: "timeout_left" }),
      ],
      timeout,
    );

    assert.deepEqual(state.timeoutsUsed, [2, 0]);
    assert.equal(state.pause, null);
  });

  it("expires a tactical timeout at its deadline", () => {
    const start = event("p1", "manual", "2026-01-01T00:00:10Z", { action: "timeout_left" });
    const before = replay(
      [start, event("o1", "observing", "2026-01-01T00:00:39.999Z", { puuid: "player-1" })],
      timeout,
    );
    const atEnd = replay(
      [start, event("o2", "observing", "2026-01-01T00:00:40.000Z", { puuid: "player-1" })],
      timeout,
    );

    assert.equal(before.pause?.kind, "timeout");
    assert.equal(atEnd.pause, null);
    assert.deepEqual(atEnd.timeoutsUsed, [1, 0]);
  });

  it("clears an active pause at round end and match end", () => {
    const roundEnd = replay(
      [
        event("r1", "round", "2026-01-01T00:00:01Z", { number: 1, phase: "combat" }),
        event("p1", "manual", "2026-01-01T00:00:10Z", { action: "timeout_right" }),
        event("r2", "round", "2026-01-01T00:00:11Z", { number: 1, phase: "end" }),
      ],
      timeout,
    );
    const matchEnd = replay(
      [
        event("p1", "manual", "2026-01-01T00:00:10Z", { action: "tech_pause_toggle" }),
        event("end", "match.end", "2026-01-01T00:00:11Z", { winningTeamId: 0 }),
      ],
      timeout,
    );

    assert.equal(roundEnd.pause, null);
    assert.equal(matchEnd.pause, null);
  });

  it("resets pause state and timeout counts on the next map", () => {
    const state = replay(
      [
        event("m1", "match.info", "2026-01-01T00:00:01Z", { matchId: "map-1", map: "Haven" }),
        event("p1", "manual", "2026-01-01T00:00:10Z", { action: "timeout_left" }),
        event("m2", "match.info", "2026-01-01T00:10:00Z", { matchId: "map-2", map: "Bind" }),
      ],
      timeout,
    );

    assert.equal(state.pause, null);
    assert.deepEqual(state.timeoutsUsed, [0, 0]);
  });

  it("ignores manual pauses after the Match has ended", () => {
    const state = replay(
      [
        event("end", "match.end", "2026-01-01T00:00:10Z", { winningTeamId: 0 }),
        event("p1", "manual", "2026-01-01T00:00:11Z", { action: "tech_pause_toggle" }),
        event("p2", "manual", "2026-01-01T00:00:12Z", { action: "timeout_left" }),
      ],
      timeout,
    );

    assert.equal(state.pause, null);
    assert.deepEqual(state.timeoutsUsed, [0, 0]);
  });

  it("ignores an unknown manual action instead of ending the Match", () => {
    const unknown = {
      protocolVersion: PROTOCOL_VERSION,
      eventId: "p-unknown",
      type: "manual",
      capturedAt: "2026-01-01T00:00:10Z",
      payload: { action: "future_action" },
    } as unknown as IngestEvent;
    const state = replay([unknown], timeout);

    assert.equal(state.ended, false);
    assert.equal(state.pause, null);
  });

  it("leaves a running timeout alone when tech pause is toggled", () => {
    const state = replay(
      [
        event("p1", "manual", "2026-01-01T00:00:10Z", { action: "timeout_left" }),
        event("p2", "manual", "2026-01-01T00:00:11Z", { action: "tech_pause_toggle" }),
      ],
      timeout,
    );

    assert.equal(state.pause?.kind, "timeout");
    assert.deepEqual(state.timeoutsUsed, [1, 0]);
  });
});
