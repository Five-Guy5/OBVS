import type { BroadcastSnapshot } from "@obvs/protocol";

import {
  agentSelectFixture,
  bo1Fixture,
  bo5Fixture,
  customTimerFixture,
  finalFixture,
  idleFixture,
  leaderboardFixture,
  liveFixture,
  plantedEndFixture,
  plantedFixture,
  roundBuyFixture,
  roundEndFixture,
  secondTimeoutFixture,
  techPauseFixture,
  timeoutFixture,
} from "./fixtures.js";

const FIXTURES: Record<string, BroadcastSnapshot> = {
  idle: idleFixture,
  live: liveFixture,
  leaderboard: leaderboardFixture,
  "agent-select": agentSelectFixture,
  timeout: timeoutFixture,
  "timeout-second": secondTimeoutFixture,
  tech: techPauseFixture,
  "custom-timer": customTimerFixture,
  final: finalFixture,
  planted: plantedFixture,
  "planted-end": plantedEndFixture,
  "round-end": roundEndFixture,
  "round-buy": roundBuyFixture,
  bo1: bo1Fixture,
  bo5: bo5Fixture,
};

export function loadFixture(name: string, flip: boolean): BroadcastSnapshot {
  const base = FIXTURES[name] ?? liveFixture;
  return { ...base, display: { ...base.display, flipSides: flip } };
}
