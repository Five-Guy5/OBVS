import type { BroadcastSnapshot } from "@obvs/protocol";

export const FADE_MS = 3000;
export const LEADERBOARD_LEAD_MS = 10_000;
export const LEADERBOARD_SWITCH_MS = LEADERBOARD_LEAD_MS + FADE_MS;
export const AGENT_SELECT_MS = 80_000;

export type RouteView = "live" | "leaderboard" | "timeout" | "agent-select" | "idle";

export function remainingMs(
  iso: string | null | undefined,
  snapshot: BroadcastSnapshot,
  receivedAt: number,
  now: number,
  frozen: boolean,
): number | null {
  if (iso === null || iso === undefined) {
    return null;
  }

  const atSnapshot = Date.parse(iso) - Date.parse(snapshot.generatedAt);
  if (!Number.isFinite(atSnapshot)) {
    return null;
  }

  return frozen ? atSnapshot : atSnapshot - (now - receivedAt);
}

export function isAgentSelect(snapshot: BroadcastSnapshot): boolean {
  if (snapshot.match === null) {
    return false;
  }

  if (snapshot.match.scene === "agent_select") {
    return true;
  }

  return snapshot.match.scene === null && snapshot.match.round.number === 0;
}

/** The economy board belongs to the buy phase, after players respawn. */
export function isBetweenRounds(snapshot: BroadcastSnapshot): boolean {
  if (snapshot.match === null) {
    return false;
  }

  return snapshot.match.round.phase === "shopping";
}

export function isLeaderboardWindow(
  snapshot: BroadcastSnapshot,
  receivedAt: number,
  now: number,
  frozen: boolean,
): boolean {
  if (!isBetweenRounds(snapshot) || snapshot.match === null) {
    return false;
  }

  const remaining = remainingMs(
    snapshot.match.round.roundStartsAt,
    snapshot,
    receivedAt,
    now,
    frozen,
  );

  // No clock yet: prefer the scoreboard rather than flashing the live cards.
  if (remaining === null) {
    return true;
  }

  return remaining > LEADERBOARD_SWITCH_MS;
}

export function autoswitchView(
  snapshot: BroadcastSnapshot | null,
  receivedAt: number,
  now: number,
  frozen: boolean,
): RouteView {
  if (snapshot === null || snapshot.match === null) {
    return "idle";
  }

  if (isAgentSelect(snapshot)) {
    return "agent-select";
  }

  if (snapshot.match.pause !== null) {
    return "timeout";
  }

  if (snapshot.match.round.phase === "game_end") {
    return "leaderboard";
  }

  if (isLeaderboardWindow(snapshot, receivedAt, now, frozen)) {
    return "leaderboard";
  }

  return "live";
}

export function topbarTimer(
  snapshot: BroadcastSnapshot,
  receivedAt: number,
  now: number,
  frozen: boolean,
): number | null {
  if (snapshot.match === null) {
    return null;
  }

  const round = snapshot.match.round;
  if (isAgentSelect(snapshot)) {
    const explicit = remainingMs(round.phaseEndsAt, snapshot, receivedAt, now, frozen);
    if (explicit !== null) return explicit;

    // Anchor to the scene start so roster/agent updates cannot restart the clock.
    const startedAt = Date.parse(snapshot.match.sceneStartedAt ?? "");
    const generatedAt = Date.parse(snapshot.generatedAt);
    const atSnapshot = Number.isFinite(startedAt) && Number.isFinite(generatedAt)
      ? AGENT_SELECT_MS - (generatedAt - startedAt)
      : AGENT_SELECT_MS;
    const remaining = frozen ? atSnapshot : atSnapshot - (now - receivedAt);
    return Math.max(0, remaining);
  }

  const target = round.phase === "combat" ? round.phaseEndsAt : round.roundStartsAt;

  // A pause freezes the game clock, so the topbar must stop at the moment it
  // began instead of continuing to count down behind the timeout screen.
  const pause = snapshot.match.pause;
  if (pause !== null && typeof target === "string" &&
      typeof pause.startedAt === "string") {
    const pausedAt = pause.kind === "tech"
      ? pause.startedAt
      : new Date(Date.parse(pause.startedAt) + pause.durationMs).toISOString();
    const value = Date.parse(target) - Date.parse(pausedAt);
    if (Number.isFinite(value)) return Math.max(0, value);
  }

  return remainingMs(target, snapshot, receivedAt, now, frozen);
}

export function timeoutTimer(
  snapshot: BroadcastSnapshot,
  receivedAt: number,
  now: number,
  frozen: boolean,
): number | null {
  const pause = snapshot.match?.pause;

  if (pause?.kind !== "timeout") {
    return null;
  }

  if (frozen) {
    return pause.remainingMs;
  }

  const elapsed = now - receivedAt;
  return Math.max(0, pause.remainingMs - elapsed);
}

export function displayRoundLabel(snapshot: BroadcastSnapshot): string {
  if (snapshot.match === null) {
    return "WAITING";
  }

  if (isAgentSelect(snapshot)) {
    return "AGENT SELECT";
  }

  const round = snapshot.match.round;
  if (round.phase === "game_end") {
    return "FINAL";
  }

  // displayRound advances at the buy phase, not at the round-win screen.
  return `ROUND ${snapshot.match.displayRound ?? round.number}`;
}

