import type {
  CapabilityAdvertisement,
  RoundState,
  TeamId,
} from "@obvs/protocol";

import { DEFAULT_PRODUCTION } from "./config.js";
import type { LatencyView, Observability, ObservabilityLog } from "./observability.js";
import type { MatchRegistry } from "./registry.js";
import { seriesIdOf, seriesState } from "./series.js";
import type { GroupStore } from "./store.js";

/** Broadcaster methods the status view needs; kept structural to avoid a runtime cycle. */
export interface SubscriberCounter {
  subscriberCount(groupCode: string): number;
  subscriberTotal(): number;
}

export interface MatchStatusView {
  groupCode: string;
  matchId: string;
  observer: {
    name: string;
    clientVersion: string;
    connectedAt: string;
    connected: boolean;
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
    server: {
      reachable: true;
    };
    cv: {
      reachable: boolean | null;
      enabled: boolean;
      modelsLoaded: boolean;
      status: "disabled" | "loading" | "ready" | "unreachable";
      framesSeen: number | null;
      extractionLatencyMs: number | null;
    };
  };
  matches: MatchStatusView[];
  totals: {
    matches: number;
    subscribers: number;
    events: number;
    eventRatePerSecond: number;
    latency: LatencyView;
  };
  errors: ObservabilityLog[];
}

/**
 * The data F9's dashboard needs. A disabled CV pipeline is reported as disabled,
 * not unreachable; when CV is on its metrics are null until F11 supplies them.
 */
export function buildStatus(
  registry: MatchRegistry,
  observability: Observability,
  capabilities: CapabilityAdvertisement,
  subscribers?: SubscriberCounter,
  store?: GroupStore,
): StatusReport {
  const matches = registry.list().map((match) => {
    const clientLog = observability.clientLog(match.groupCode);
    const production = store?.production(match.groupCode) ?? DEFAULT_PRODUCTION;
    const record = store?.series(match.groupCode) ?? null;
    const series = seriesState(
      seriesIdOf(match.groupCode, record),
      record?.maps ?? [],
      production.seriesFormat,
      null,
      [],
      record?.startingWins ?? [0, 0],
    );

    return {
      groupCode: match.groupCode,
      matchId: match.matchId,
      observer: {
        name: match.observer.name,
        clientVersion: match.observer.clientVersion,
        connectedAt: match.observer.connectedAt,
        connected: match.isConnected,
      },
      teams: [0, 1].map((teamId) => {
        const team = production.teams[teamId as TeamId];
        return {
          teamId: teamId as TeamId,
          name: team.name,
          tricode: team.tricode,
          logoUrl: team.logoUrl,
        };
      }),
      roster: Object.values(match.state.players)
        .sort(
          (left, right) =>
            left.teamId - right.teamId ||
            (left.slot ?? Number.MAX_SAFE_INTEGER) - (right.slot ?? Number.MAX_SAFE_INTEGER) ||
            left.puuid.localeCompare(right.puuid),
        )
        .map((player) => ({
          puuid: player.puuid,
          name: player.name,
          teamId: player.teamId,
          slot: player.slot,
          agent: player.agent,
        })),
      series: { wins: series.wins, decided: series.decided },
      live: {
        running: match.state.running,
        ended: match.state.ended,
        map: match.state.map,
        gameMode: match.state.gameMode,
        round: { ...match.state.round },
        roundsWon: [...match.state.roundsWon] as [number, number],
        winningTeamId: match.state.winningTeamId,
      },
      eventCount: match.eventCount,
      lastEventAt: match.events.at(-1)?.capturedAt ?? null,
      lastActivityAt: match.lastActivityAt,
      eventRatePerSecond: observability.eventRatePerSecond(match.groupCode),
      subscribers: subscribers?.subscriberCount(match.groupCode) ?? 0,
      latency: observability.latency(match.groupCode),
      clientLog: {
        available: clientLog !== null,
        updatedAt: clientLog?.updatedAt ?? null,
        bytes: clientLog?.bytes ?? null,
      },
    };
  });

  return {
    generatedAt: new Date().toISOString(),
    components: {
      server: { reachable: true },
      cv: cvStatus(capabilities, observability),
    },
    matches,
    totals: {
      matches: matches.length,
      subscribers: subscribers?.subscriberTotal() ?? 0,
      events: matches.reduce((sum, match) => sum + match.eventCount, 0),
      eventRatePerSecond: observability.eventRatePerSecond(),
      latency: observability.latency(),
    },
    // Warn-level failures are errors from the operator's point of view.
    errors: observability.problemLogs(20),
  };
}

function cvStatus(
  capabilities: CapabilityAdvertisement,
  observability: Observability,
): StatusReport["components"]["cv"] {
  const { enabled, modelsLoaded } = capabilities.cv;
  const metrics = enabled ? observability.cvMetrics() : null;

  return {
    reachable: enabled ? (modelsLoaded ? metrics !== null : true) : null,
    enabled,
    modelsLoaded,
    status: enabled
      ? modelsLoaded
        ? metrics === null
          ? "unreachable"
          : "ready"
        : "loading"
      : "disabled",
    framesSeen: metrics?.framesSeen ?? null,
    extractionLatencyMs: metrics?.extractionLatencyMs ?? null,
  };
}
