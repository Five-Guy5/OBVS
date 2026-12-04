import type { BroadcastSnapshot } from "@obvs/protocol";

import {
  agentSelectFixture,
  idleFixture,
  leaderboardFixture,
  liveFixture,
  techPauseFixture,
  timeoutFixture,
} from "./fixtures.js";

const FIXTURES: Record<string, BroadcastSnapshot> = {
  idle: idleFixture,
  live: liveFixture,
  leaderboard: leaderboardFixture,
  "agent-select": agentSelectFixture,
  timeout: timeoutFixture,
  tech: techPauseFixture,
};

export function loadFixture(name: string, flip: boolean): BroadcastSnapshot {
  const base = FIXTURES[name] ?? liveFixture;
  return { ...base, display: { flipSides: flip } };
}
