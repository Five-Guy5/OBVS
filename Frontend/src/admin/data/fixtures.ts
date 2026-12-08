import type { ProductionConfig, TeamId } from "@obvs/protocol";

import { ApiError } from "../api.js";
import { winsNeeded } from "../state/urls.js";
import type {
  AdminBackend,
  ConfigView,
  GroupSummary,
  LogEntry,
  LogsView,
  MatchStatus,
  SeriesView,
  StatusReport,
} from "../api-types.js";

const NOW = "2026-12-08T20:00:00.000Z";
const LOGO = "/assets/teams/mst.png";
const LOGO_2 = "/assets/teams/losr.png";

const production: ProductionConfig = {
  tournament: { name: "Masters Shanghai", logoUrl: null, backdropUrl: null },
  teams: [
    { name: "Missouri S&T", tricode: "MST", logoUrl: LOGO, startingSide: "attack" },
    { name: "Loser Gaming", tricode: "LOSR", logoUrl: LOGO_2, startingSide: "defense" },
  ],
  seriesFormat: "BO3",
  timeout: { durationMs: 60_000, countsPerTeam: 2 },
  sponsors: [],
  watermark: { text: "", enabled: false },
  playerNameOverrides: {},
  toasts: [],
};

const roster: MatchStatus["roster"] = [
  { puuid: "p1", name: "Waffies", teamId: 0, slot: 1, agent: "Jett" },
  { puuid: "p2", name: "Ace", teamId: 0, slot: 2, agent: "Brimstone" },
  { puuid: "p3", name: "Recurz", teamId: 0, slot: 3, agent: "Sova" },
  { puuid: "p4", name: "TreeTops", teamId: 0, slot: 4, agent: "Omen" },
  { puuid: "p5", name: "duck", teamId: 0, slot: 5, agent: "Raze" },
  { puuid: "p6", name: "Terminator", teamId: 1, slot: 1, agent: "Reyna" },
  { puuid: "p7", name: "Pyr", teamId: 1, slot: 2, agent: "Viper" },
  { puuid: "p8", name: "RapidRare", teamId: 1, slot: 3, agent: "Killjoy" },
  { puuid: "p9", name: "waffies", teamId: 1, slot: 4, agent: "Cypher" },
  { puuid: "p10", name: "loaf", teamId: 1, slot: 5, agent: null },
];

const liveMatch: MatchStatus = {
  groupCode: "mst-losr",
  matchId: "fixture-match",
  observer: {
    name: "Pyrallux",
    clientVersion: "0.1.0",
    connectedAt: NOW,
    connected: true,
  },
  teams: production.teams.map((team, teamId) => ({
    teamId: teamId as TeamId,
    name: team.name,
    tricode: team.tricode,
    logoUrl: team.logoUrl,
  })),
  roster,
  series: { wins: [1, 1], decided: false },
  live: {
    running: true,
    ended: false,
    map: "Haven",
    gameMode: "Standard",
    round: { number: 19, phase: "combat" },
    roundsWon: [9, 10],
    winningTeamId: null,
  },
  eventCount: 1284,
  lastEventAt: NOW,
  lastActivityAt: NOW,
  eventRatePerSecond: 42,
  subscribers: 4,
  latency: { lastMs: 38, averageMs: 41 },
  clientLog: { available: true, updatedAt: NOW, bytes: 12_480 },
};

const baseLogs: LogEntry[] = [
  {
    at: "2026-12-08T19:59:58.000Z",
    level: "info",
    event: "broadcast.push",
    groupCode: "mst-losr",
    message: null,
    data: { sequence: 148, subscribers: 4 },
  },
  {
    at: "2026-12-08T19:59:56.000Z",
    level: "info",
    event: "event.count",
    groupCode: "mst-losr",
    message: null,
    data: { count: 42, total: 1284 },
  },
  {
    at: "2026-12-08T19:59:41.000Z",
    level: "warn",
    event: "broadcast.slow-subscriber",
    groupCode: "mst-losr",
    message: "A subscriber was dropped after falling behind.",
    data: { ip: "127.0.0.1" },
  },
  {
    at: "2026-12-08T19:59:12.000Z",
    level: "info",
    event: "ingest.logon",
    groupCode: "mst-losr",
    message: "Observer Pyrallux connected.",
    data: null,
  },
];

const errorLogs: LogEntry[] = [
  {
    at: "2026-12-08T19:58:02.000Z",
    level: "error",
    event: "broadcast.send",
    groupCode: "mst-losr",
    message: "Socket write failed.",
    data: { ip: "127.0.0.1" },
  },
  ...baseLogs,
];

interface FixtureState {
  groups: GroupSummary[];
  configs: Record<string, ConfigView>;
  series: Record<string, SeriesView>;
  status: StatusReport;
  logs: LogEntry[];
  tick: number;
  saveInvalid: boolean;
  loading: boolean;
  apiError: boolean;
}

export function fixtureNeedsLogin(name: string): boolean {
  return name === "login" || name === "login-error" || name === "login-loading";
}

export function createFixtureBackend(name: string): AdminBackend {
  const state = stateFor(name);

  return {
    async validateKey(key) {
      if (name === "login-error") throw new ApiError(401, "Wrong username or admin key.");
      if (name === "login-loading") return new Promise<void>(() => {});
      if (key.trim() === "") throw new ApiError(401, "Wrong username or admin key.");
    },

    async listGroups() {
      return clone(state.groups);
    },

    async getConfig(groupCode) {
      await settle(name);
      const config = state.configs[groupCode];
      return clone(config ?? defaultConfigView(groupCode));
    },

    async saveConfig(groupCode, next) {
      await settle(name);
      if (state.saveInvalid) {
        throw new ApiError(422, "The production config is invalid.", [
          "teams[0].name: must be 1-64 printable characters.",
          "seriesFormat: must be \"BO1\", \"BO3\", or \"BO5\".",
        ]);
      }
      state.configs[groupCode] = {
        groupCode,
        stored: true,
        updatedAt: new Date().toISOString(),
        production: clone(next),
      };
      const group = state.groups.find((entry) => entry.groupCode === groupCode);
      if (group === undefined) {
        state.groups.push({ groupCode, configUpdatedAt: new Date().toISOString(), seriesNumber: null });
      } else {
        group.configUpdatedAt = new Date().toISOString();
      }
      state.status.matches = state.status.matches.map((match) =>
        match.groupCode === groupCode
          ? {
              ...match,
              teams: next.teams.map((team, teamId) => ({
                teamId: teamId as TeamId,
                name: team.name,
                tricode: team.tricode,
                logoUrl: team.logoUrl,
              })),
            }
          : match
      );
      return clone(state.configs[groupCode]!);
    },

    async importConfig(groupCode, document) {
      await settle(name);
      const envelope = document as { production?: ProductionConfig };
      if (envelope.production === undefined) {
        throw new ApiError(422, "The production config is invalid.", [
          "export: must contain a production object.",
        ]);
      }
      return this.saveConfig(groupCode, envelope.production);
    },

    async exportConfig(groupCode) {
      await settle(name);
      const config = state.configs[groupCode] ?? defaultConfigView(groupCode);
      const body = {
        format: "obvs.production-config",
        version: 1,
        exportedAt: new Date().toISOString(),
        groupCode,
        production: config.production,
      };
      return {
        filename: `obvs-config-${groupCode}.json`,
        body: new Blob([JSON.stringify(body, null, 2)], { type: "application/json" }),
      };
    },

    async getSeries(groupCode) {
      await settle(name);
      return clone(state.series[groupCode] ?? emptySeries(groupCode));
    },

    async startSeries(groupCode, startingWins) {
      await settle(name);
      const current = state.series[groupCode] ?? emptySeries(groupCode);
      state.series[groupCode] = {
        ...current,
        number: current.number + (current.startedAt === null ? 0 : 1),
        startedAt: new Date().toISOString(),
        startingWins: [...startingWins] as [number, number],
        wins: [...startingWins] as [number, number],
        decided: false,
        maps: [],
      };
      return clone(state.series[groupCode]!);
    },

    async deleteSeries(groupCode) {
      await settle(name);
      state.series[groupCode] = emptySeries(groupCode);
    },

    async editMap(groupCode, index, winningTeamId) {
      await settle(name);
      const series = state.series[groupCode] ?? emptySeries(groupCode);
      const map = series.maps[index];
      if (map !== undefined) {
        map.winningTeamId = winningTeamId;
        series.wins = winsOf(series);
        series.decided = series.wins[0] >= winsNeeded(series.seriesFormat) ||
          series.wins[1] >= winsNeeded(series.seriesFormat);
      }
      state.series[groupCode] = series;
      return clone(series);
    },

    async deleteMap(groupCode, index) {
      await settle(name);
      const series = state.series[groupCode] ?? emptySeries(groupCode);
      series.maps.splice(index, 1);
      series.wins = winsOf(series);
      series.decided = false;
      state.series[groupCode] = series;
      return clone(series);
    },

    async getStatus() {
      if (state.loading) return new Promise<StatusReport>(() => {});
      if (state.apiError) throw new ApiError(503, "The Server is unreachable.");
      await settle(name);
      state.tick += 1;
      const status = clone(state.status);
      status.generatedAt = new Date().toISOString();
      if (status.matches.some((match) => match.observer.connected)) {
        const wave = Math.sin(state.tick / 3);
        status.totals.eventRatePerSecond = Math.max(0, 42 + wave * 8);
        status.totals.latency = {
          lastMs: Math.max(8, Math.round(38 + wave * 6)),
          averageMs: 41,
        };
        for (const match of status.matches) {
          match.eventRatePerSecond = status.totals.eventRatePerSecond;
          match.latency = status.totals.latency;
        }
      }
      return status;
    },

    async getLogs(options = {}) {
      if (state.loading) return new Promise<LogsView>(() => {});
      if (state.apiError) throw new ApiError(503, "The Server is unreachable.");
      await settle(name);
      const level = options.level;
      const logs = level === undefined ? state.logs : state.logs.filter((entry) => entry.level === level);
      return { logs: clone(logs.slice(0, options.limit ?? 100)), retention: { maxLogs: 1000 } };
    },

    async uploadLogo() {
      await settle(name);
      return "data:image/svg+xml;base64," +
        btoa(
          '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120">' +
            '<rect width="120" height="120" rx="18" fill="#131921"/>' +
            '<text x="60" y="72" text-anchor="middle" font-family="Arial" font-size="42" font-weight="700" fill="#fff">OBVS</text>' +
          "</svg>",
        );
    },

    async downloadClientLog(groupCode) {
      await settle(name);
      return {
        filename: `obvs-client-${groupCode}.log`,
        body: new Blob(
          [`2026-12-08T19:59:12Z info session.connecting\n2026-12-08T19:59:12Z info session.live\n`],
          { type: "text/plain" },
        ),
      };
    },
  };
}

function stateFor(name: string): FixtureState {
  const groups: GroupSummary[] = [
    { groupCode: "mst-losr", configUpdatedAt: NOW, seriesNumber: 2 },
    { groupCode: "practice", configUpdatedAt: null, seriesNumber: null },
  ];
  const configs: Record<string, ConfigView> = {
    "mst-losr": {
      groupCode: "mst-losr",
      stored: true,
      updatedAt: NOW,
      production: clone(production),
    },
    practice: defaultConfigView("practice"),
  };
  if (name === "configure-saved") {
    configs["mst-losr"]!.production.playerNameOverrides = { p1: "Waffles", p9: "WAFFIES" };
  }
  if (name === "configure-default") {
    configs["mst-losr"] = defaultConfigView("mst-losr");
    groups[0]!.configUpdatedAt = null;
  }
  const maps = name === "series-decided"
    ? [
        { map: "Haven", winningTeamId: 0 as TeamId, endedAt: "2026-12-08T18:10:00.000Z" },
        { map: "Ascent", winningTeamId: 1 as TeamId, endedAt: "2026-12-08T19:10:00.000Z" },
        { map: "Lotus", winningTeamId: 0 as TeamId, endedAt: "2026-12-08T20:00:00.000Z" },
      ]
    : [
        { map: "Haven", winningTeamId: 0 as TeamId, endedAt: "2026-12-08T18:10:00.000Z" },
        { map: "Ascent", winningTeamId: 1 as TeamId, endedAt: "2026-12-08T19:10:00.000Z" },
      ];
  const series: Record<string, SeriesView> = {
    "mst-losr": {
      groupCode: "mst-losr",
      seriesFormat: "BO3",
      seriesId: "series-mst-losr-2",
      number: 2,
      startedAt: name === "series-empty" ? null : "2026-12-08T17:00:00.000Z",
      startingWins: [0, 0],
      wins: name === "series-decided" ? [2, 1] : name === "series-empty" ? [0, 0] : [1, 1],
      decided: name === "series-decided",
      maps: name === "series-empty" ? [] : maps,
    },
  };
  const status = statusFor(name);
  const logs = name === "monitoring-errors" ? errorLogs : baseLogs;
  if (name === "monitoring-empty") {
    status.matches = [];
    status.totals = {
      matches: 0,
      subscribers: 0,
      events: 0,
      eventRatePerSecond: 0,
      latency: { lastMs: null, averageMs: null },
    };
  }
  if (name === "dashboard-empty") {
    groups.length = 0;
    status.matches = [];
  }
  if (name === "dashboard-groups") {
    status.matches = [];
  }
  if (name === "monitoring-disconnected") {
    status.matches = status.matches.map((match) => ({
      ...match,
      observer: { ...match.observer, connected: false },
      subscribers: 0,
    }));
    status.totals.subscribers = 0;
    status.totals.eventRatePerSecond = 0;
    status.totals.latency = { lastMs: null, averageMs: null };
  }
  if (name === "monitoring-cv-unreachable") {
    status.components.cv = {
      reachable: false,
      enabled: true,
      modelsLoaded: true,
      status: "unreachable",
      framesSeen: null,
      extractionLatencyMs: null,
    };
  }
  if (name === "monitoring-cv-ready") {
    status.components.cv = {
      reachable: true,
      enabled: true,
      modelsLoaded: true,
      status: "ready",
      framesSeen: 321,
      extractionLatencyMs: 68,
    };
  }
  if (name === "monitoring-errors") {
    status.errors = errorLogs.filter((entry) => entry.level === "error");
  }
  return {
    groups,
    configs,
    series,
    status,
    logs,
    tick: 0,
    saveInvalid: name === "configure-invalid",
    loading: name === "monitoring-loading",
    apiError: name === "monitoring-api-error",
  };
}

function statusFor(name: string): StatusReport {
  const matches = name === "dashboard-groups" || name === "configure-default" ||
      name === "series-empty" || name === "monitoring-empty" || name === "dashboard-empty"
    ? []
    : [clone(liveMatch)];
  if (name === "monitoring-cv-disabled" || name === "monitoring-live" || name === "dashboard-live" ||
      name === "overlays" || name === "monitoring-cv-unreachable" || name === "monitoring-errors" ||
      name === "monitoring-disconnected") {
    matches[0] = clone(liveMatch);
  }
  if (name === "series-empty" || name === "configure-default" || name === "dashboard-groups") {
    matches.length = 0;
  }
  return {
    generatedAt: NOW,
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
    matches,
    totals: {
      matches: matches.length,
      subscribers: 4,
      events: matches.reduce((sum, match) => sum + match.eventCount, 0),
      eventRatePerSecond: 42,
      latency: { lastMs: 38, averageMs: 41 },
    },
    errors: [],
  };
}

function defaultConfigView(groupCode: string): ConfigView {
  return {
    groupCode,
    stored: false,
    updatedAt: null,
    production: clone(production),
  };
}

function emptySeries(groupCode: string): SeriesView {
  return {
    groupCode,
    seriesFormat: "BO3",
    seriesId: `series-${groupCode}`,
    number: 1,
    startedAt: null,
    startingWins: [0, 0],
    wins: [0, 0],
    decided: false,
    maps: [],
  };
}

function winsOf(series: SeriesView): [number, number] {
  const wins: [number, number] = [...series.startingWins] as [number, number];
  for (const map of series.maps) {
    if (map.winningTeamId !== null) wins[map.winningTeamId] += 1;
  }
  return wins;
}

async function settle(name: string): Promise<void> {
  if (name === "monitoring-loading" || name === "login-loading") return;
  await new Promise((resolve) => setTimeout(resolve, 20));
}

function clone<T>(value: T): T {
  return structuredClone(value);
}
