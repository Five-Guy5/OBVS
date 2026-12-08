import type {
  ProductionConfig,
  RoundState,
  SeriesFormat,
  TeamId,
} from "@obvs/protocol";

export interface GroupSummary {
  groupCode: string;
  configUpdatedAt: string | null;
  seriesNumber: number | null;
}

export interface ConfigView {
  groupCode: string;
  stored: boolean;
  updatedAt: string | null;
  production: ProductionConfig;
}

export interface SeriesMapView {
  map: string;
  winningTeamId: TeamId | null;
  endedAt: string;
}

export interface SeriesView {
  groupCode: string;
  seriesFormat: SeriesFormat;
  seriesId: string;
  number: number;
  startedAt: string | null;
  startingWins: [number, number];
  wins: [number, number];
  decided: boolean;
  maps: SeriesMapView[];
}

export interface LatencyView {
  lastMs: number | null;
  averageMs: number | null;
}

export type LogLevel = "info" | "warn" | "error";

export interface LogEntry {
  at: string;
  level: LogLevel;
  event: string;
  groupCode: string | null;
  message: string | null;
  data: unknown;
}

export interface MatchStatus {
  groupCode: string;
  matchId: string;
  observer: {
    name: string;
    clientVersion: string;
    connectedAt: string;
    connected: boolean;
  };
  teams: Array<{
    teamId: TeamId;
    name: string;
    tricode: string;
    logoUrl: string | null;
  }>;
  roster: Array<{
    puuid: string;
    name: string;
    teamId: TeamId;
    slot: number | null;
    agent: string | null;
  }>;
  series: {
    wins: [number, number];
    decided: boolean;
  };
  live: {
    running: boolean;
    ended: boolean;
    map: string | null;
    gameMode: string | null;
    round: RoundState;
    roundsWon: [number, number];
    winningTeamId: TeamId | null;
  };
  eventCount: number;
  lastEventAt: string | null;
  lastActivityAt: string;
  eventRatePerSecond: number;
  subscribers: number;
  latency: LatencyView;
  clientLog: {
    available: boolean;
    updatedAt: string | null;
    bytes: number | null;
  };
}

export interface StatusReport {
  generatedAt: string;
  components: {
    server: { reachable: true };
    cv: {
      reachable: boolean | null;
      enabled: boolean;
      modelsLoaded: boolean;
      status: "disabled" | "loading" | "ready" | "unreachable";
      framesSeen: number | null;
      extractionLatencyMs: number | null;
    };
  };
  matches: MatchStatus[];
  totals: {
    matches: number;
    subscribers: number;
    events: number;
    eventRatePerSecond: number;
    latency: LatencyView;
  };
  errors: LogEntry[];
}

export interface LogsView {
  logs: LogEntry[];
  retention: { maxLogs: number };
}

export interface AdminSession {
  key: string;
  name: string;
}

/** The subset of the admin API the Config Panel needs; fixtures implement the same shape. */
export interface AdminBackend {
  validateKey(key: string): Promise<void>;
  listGroups(): Promise<GroupSummary[]>;
  getConfig(groupCode: string): Promise<ConfigView>;
  saveConfig(groupCode: string, production: ProductionConfig): Promise<ConfigView>;
  importConfig(groupCode: string, document: unknown): Promise<ConfigView>;
  exportConfig(groupCode: string): Promise<{ filename: string; body: Blob }>;
  getSeries(groupCode: string): Promise<SeriesView>;
  startSeries(groupCode: string, startingWins: [number, number]): Promise<SeriesView>;
  deleteSeries(groupCode: string): Promise<void>;
  editMap(groupCode: string, index: number, winningTeamId: TeamId | null): Promise<SeriesView>;
  deleteMap(groupCode: string, index: number): Promise<SeriesView>;
  getStatus(): Promise<StatusReport>;
  getLogs(options?: { limit?: number; level?: LogLevel }): Promise<LogsView>;
  uploadLogo(groupCode: string, file: File): Promise<string>;
  downloadClientLog(groupCode: string): Promise<{ filename: string; body: Blob }>;
}
