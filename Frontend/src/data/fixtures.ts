import { PROTOCOL_VERSION, type BroadcastSnapshot, type PlayerSnapshot, type TeamSnapshot } from "@obvs/protocol";

const T0 = "2026-12-04T20:00:00.000Z";
const NOW = "2026-12-04T20:00:30.000Z";

const FIXTURE_LOGOS: Record<string, string> = {
  MST: "/assets/teams/mst.png",
  LOSR: "/assets/teams/losr.png",
};

function player(puuid: string, name: string, agent: string | null, patch: Partial<PlayerSnapshot> = {}): PlayerSnapshot {
  return {
    puuid,
    name,
    agent,
    alive: true,
    health: null,
    shield: null,
    armor: "heavy",
    weapon: { primary: "Vandal", secondary: "Classic", equipped: "Vandal" },
    money: 2900,
    kda: { kills: 3, deaths: 14, assists: 15 },
    ult: { points: 4, max: 7 },
    spikeCarrier: false,
    observed: false,
    locked: true,
    roundSpend: 1900,
    abilities: null,
    resources: null,
    availability: {},
    ...patch,
  };
}

function team(teamId: 0 | 1, name: string, tricode: string, side: "attack" | "defense", players: TeamSnapshot["players"]): TeamSnapshot {
  return {
    teamId,
    name,
    tricode,
    logoUrl: FIXTURE_LOGOS[tricode] ?? null,
    side,
    roundsWon: teamId === 0 ? 12 : 0,
    roundHistory: [],
    roundSpend: null,
    players,
  };
}

const production: BroadcastSnapshot["production"] = {
  tournament: { name: "OBVS", logoUrl: null, backdropUrl: null },
  teams: [
    { name: "Missouri S&T", tricode: "MST", logoUrl: FIXTURE_LOGOS.MST ?? null, startingSide: "defense" },
    { name: "Loser Gaming", tricode: "LOSR", logoUrl: FIXTURE_LOGOS.LOSR ?? null, startingSide: "attack" },
  ],
  seriesFormat: "BO3",
  timeout: { durationMs: 60_000, countsPerTeam: 2 },
  sponsors: [],
  watermark: { text: "", enabled: false },
  playerNameOverrides: {},
  toasts: [],
};

const capabilities: BroadcastSnapshot["capabilities"] = {
  gep: true,
  cv: { enabled: false, modelsLoaded: false },
  fields: {},
};

function base(patch: Partial<BroadcastSnapshot> = {}): BroadcastSnapshot {
  return {
    protocolVersion: PROTOCOL_VERSION,
    sequence: 1,
    generatedAt: NOW,
    groupCode: "obvs-demo",
    matchId: "fixture-match",
    match: null,
    series: { seriesId: "fixture-series", wins: [1, 1], maps: [], decided: false },
    production,
    capabilities,
    display: { flipSides: false, customTimer: false },
    ...patch,
  };
}

const leftPlayers = [
  player("p1", "Waffles", "Neon", { ult: { points: 3, max: 7 } }),
  player("p2", "Pyr", "Brimstone", { money: 0, kda: { kills: 6, deaths: 7, assists: 0 }, armor: "light", ult: { points: 0, max: 6 } }),
  player("p3", "Rapid Rare", "Killjoy", { money: 6700, kda: { kills: 1, deaths: 2, assists: 3 }, armor: "none", ult: { points: 2, max: 8 } }),
  player("p4", "LoafofToast", "Raze", { money: 200, kda: { kills: 300, deaths: 0, assists: 1 }, ult: { points: 8, max: 8 }, spikeCarrier: true }),
  player("p5", "Terminator", "Sova", { alive: false, money: 2900, kda: { kills: 0, deaths: 0, assists: 67 }, weapon: null, armor: null, ult: { points: 0, max: 7 } }),
] as TeamSnapshot["players"];

const rightPlayers = [
  player("p6", "Recurz", "Chamber", { money: 300, kda: { kills: 30, deaths: 2, assists: 4 }, armor: "regen", ult: { points: 7, max: 7 } }),
  player("p7", "aooga", "Omen", { money: 500, kda: { kills: 5, deaths: 0, assists: 0 }, ult: { points: 3, max: 7 } }),
  player("p8", "TreeTops", "Viper", { money: 500, kda: { kills: 5, deaths: 7, assists: 3 }, ult: { points: 1, max: 8 } }),
  player("p9", "mizu", "Jett", { alive: false, money: 2900, kda: { kills: 0, deaths: 0, assists: 67 }, weapon: null, armor: null, ult: { points: 0, max: 7 } }),
  player("p10", "", null, { agent: null, money: null, kda: null, ult: null, weapon: null, armor: null, locked: false, roundSpend: null }),
] as TeamSnapshot["players"];

export const idleFixture: BroadcastSnapshot = base({ matchId: null, match: null, series: { seriesId: "fixture-series", wins: [0, 0], maps: [], decided: false } });

export const liveFixture: BroadcastSnapshot = base({
  series: { seriesId: "fixture-series", wins: [2, 1], maps: [], decided: false },
  match: {
    running: true,
    map: "Haven",
    gameMode: "Standard",
    scene: "in_game",
    round: {
      number: 6,
      phase: "combat",
      phaseEndsAt: "2026-12-04T20:01:10.000Z",
      roundStartsAt: "2026-12-04T19:59:50.000Z",
      buyStartsAt: null,
    },
    spike: null,
    thresholds: { switchAfterRound: 12, overtimeFromRound: 25 },
    pause: null,
    timeoutsUsed: [1, 0],
    teams: [team(0, "Missouri S&T", "MST", "defense", leftPlayers), team(1, "Loser Gaming", "LOSR", "attack", rightPlayers)],
    availability: {},
  },
});

export const agentSelectFixture: BroadcastSnapshot = base({
  match: {
    running: true,
    map: null,
    gameMode: "Standard",
    scene: "agent_select",
    sceneStartedAt: NOW,
    round: { number: 0, phase: "shopping", phaseEndsAt: null, roundStartsAt: null, buyStartsAt: null },
    spike: null,
    thresholds: { switchAfterRound: 12, overtimeFromRound: 25 },
    pause: null,
    timeoutsUsed: [0, 0],
    teams: [
      { ...team(0, "Missouri S&T", "MST", "defense", [
        player("p1", "Waffles", "Neon", { locked: true }),
        player("p2", "Pyr", "Brimstone", { locked: false, ult: null, roundSpend: null }),
        player("p3", "Rapid Rare", "Killjoy", { locked: true }),
        player("p4", "LoafofToast", "Raze", { locked: false, agent: null, ult: null }),
        player("p5", "Terminator", "Sova", { locked: true }),
      ] as TeamSnapshot["players"]), roundsWon: 0 },
      { ...team(1, "Loser Gaming", "LOSR", "attack", [
        player("p6", "Recurz", "Chamber", { locked: true }),
        player("p7", "aooga", "Omen", { locked: true }),
        player("p8", "TreeTops", "Viper", { locked: false }),
        player("p9", "mizu", "Jett", { locked: true }),
        player("p10", "Rut", "Sage", { locked: false }),
      ] as TeamSnapshot["players"]), roundsWon: 0 },
    ],
    availability: {},
  },
});

export const leaderboardFixture: BroadcastSnapshot = base({
  match: {
    running: true,
    map: "Haven",
    gameMode: "Standard",
    scene: "in_game",
    round: {
      number: 6,
      phase: "shopping",
      phaseEndsAt: "2026-12-04T20:00:50.000Z",
      roundStartsAt: "2026-12-04T20:00:50.000Z",
      buyStartsAt: "2026-12-04T20:00:20.000Z",
    },
    spike: null,
    thresholds: { switchAfterRound: 12, overtimeFromRound: 25 },
    pause: null,
    timeoutsUsed: [1, 0],
    teams: [team(0, "Missouri S&T", "MST", "defense", leftPlayers), team(1, "Loser Gaming", "LOSR", "attack", rightPlayers)],
    availability: {},
  },
});

export const timeoutFixture: BroadcastSnapshot = base({
  match: {
    ...liveFixture.match!,
    round: { ...liveFixture.match!.round, phase: "combat" },
    pause: { kind: "timeout", teamId: 1, durationMs: 60_000, startedAt: T0, endsAt: "2026-12-04T20:01:00.000Z", remainingMs: 45_000 },
  },
});

export const techPauseFixture: BroadcastSnapshot = base({
  match: {
    ...liveFixture.match!,
    pause: { kind: "tech", teamId: null, startedAt: T0 },
  },
});

export const secondTimeoutFixture: BroadcastSnapshot = base({
  match: {
    ...liveFixture.match!,
    round: { ...liveFixture.match!.round, phase: "combat" },
    timeoutsUsed: [2, 0],
    pause: {
      kind: "timeout",
      teamId: 0,
      durationMs: 60_000,
      startedAt: T0,
      endsAt: "2026-12-04T20:01:00.000Z",
      remainingMs: 45_000,
    },
  },
});

export const customTimerFixture: BroadcastSnapshot = {
  ...liveFixture,
  display: { flipSides: liveFixture.display?.flipSides ?? false, customTimer: true },
};

export const bo1Fixture: BroadcastSnapshot = {
  ...liveFixture,
  production: { ...production, seriesFormat: "BO1" },
  series: { ...liveFixture.series, wins: [1, 0] },
};

export const bo5Fixture: BroadcastSnapshot = {
  ...liveFixture,
  production: { ...production, seriesFormat: "BO5" },
  series: { ...liveFixture.series, wins: [1, 2] },
};

export const finalFixture: BroadcastSnapshot = {
  ...liveFixture,
  series: { ...liveFixture.series, wins: [2, 1], decided: true },
  match: {
    ...liveFixture.match!,
    displayRound: 18,
    round: { ...liveFixture.match!.round, number: 18, phase: "game_end" },
    teams: [
      { ...liveFixture.match!.teams[0], roundsWon: 13 },
      { ...liveFixture.match!.teams[1], roundsWon: 5 },
    ],
  },
};

export const plantedFixture: BroadcastSnapshot = {
  ...liveFixture,
  match: {
    ...liveFixture.match!,
    displayRound: 19,
    round: { ...liveFixture.match!.round, number: 19, phase: "combat" },
    spike: { status: "planted", site: "A" },
  },
};

export const plantedEndFixture: BroadcastSnapshot = {
  ...plantedFixture,
  match: {
    ...plantedFixture.match!,
    round: { ...plantedFixture.match!.round, phase: "end" },
  },
};

export const roundEndFixture: BroadcastSnapshot = {
  ...liveFixture,
  match: {
    ...liveFixture.match!,
    displayRound: 6,
    round: { ...liveFixture.match!.round, number: 7, phase: "end" },
  },
};

export const roundBuyFixture: BroadcastSnapshot = {
  ...liveFixture,
  match: {
    ...liveFixture.match!,
    displayRound: 7,
    round: { ...liveFixture.match!.round, number: 7, phase: "shopping" },
  },
};
