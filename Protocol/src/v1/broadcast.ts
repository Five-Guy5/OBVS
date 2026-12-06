import type {
  ArmorTier,
  CapabilityAdvertisement,
  FieldAvailabilityMap,
  MatchField,
  PlayerField,
  PlayerKda,
  PlayerUlt,
  ProductionConfig,
  RoundResult,
  RoundState,
  Scene,
  SeriesState,
  SpikeSite,
  SpikeStatus,
  TeamId,
  TeamIdentity,
  TeamSide,
  V1ProtocolVersion,
} from "./common.js";

export interface PlayerWeapon {
  primary: string | null;
  secondary: string | null;
  equipped: string | null;
}

export interface AbilityCharge {
  slot: "C" | "Q" | "E" | "X";
  charges: number | null;
}

/** Agent-specific meter such as Viper fuel or Neon energy (V.2.4). */
export interface AgentResource {
  name: string;
  /** Level/state, not an exact cooldown. */
  value: number | null;
}

export interface PlayerSnapshot {
  puuid: string;
  name: string;
  agent: string | null;
  alive: boolean | null;
  health: number | null;
  shield: number | null;
  armor: ArmorTier | null;
  weapon: PlayerWeapon | null;
  money: number | null;
  kda: PlayerKda | null;
  ult: PlayerUlt | null;
  spikeCarrier: boolean | null;
  observed: boolean | null;
  locked?: boolean | null;
  roundSpend?: number | null;
  abilities: AbilityCharge[] | null;
  resources: AgentResource[] | null;
  availability: FieldAvailabilityMap<PlayerField>;
}

export type PlayerTuple = [
  PlayerSnapshot,
  PlayerSnapshot,
  PlayerSnapshot,
  PlayerSnapshot,
  PlayerSnapshot,
];

export interface TeamSnapshot extends TeamIdentity {
  teamId: TeamId;
  side: TeamSide;
  roundsWon: number;
  roundHistory: RoundResult[];
  roundSpend: number | null;
  players: PlayerTuple;
}

export type TeamTuple = [TeamSnapshot, TeamSnapshot];

export interface RoundSnapshot extends RoundState {
  /** End of the current phase (buy, combat, or post-round). */
  phaseEndsAt?: string | null;
  /** Start of the current/upcoming Round Phase (combat). */
  roundStartsAt?: string | null;
  /** Start of the current/upcoming buy phase. */
  buyStartsAt?: string | null;
}

export interface SpikeState {
  status: SpikeStatus;
  site: SpikeSite | null;
}

export interface MatchThresholds {
  switchAfterRound: number;
  /** Null when the mode has no overtime. */
  overtimeFromRound: number | null;
}

/** An active tactical timeout, counted against the calling team. */
export interface TacticalTimeoutPause {
  kind: "timeout";
  teamId: TeamId;
  /** production.timeout.durationMs when the timeout started. */
  durationMs: number;
  startedAt: string;
  endsAt: string;
  /** Milliseconds left when the snapshot was generated; expired pauses are absent. */
  remainingMs: number;
}

/** A tech pause has no timer; it ends on toggle, round end, or match end. */
export interface TechPause {
  kind: "tech";
  /** A tech pause belongs to no team. */
  teamId: null;
  startedAt: string;
}

export type MatchPause = TacticalTimeoutPause | TechPause;

/** Match state before the snapshot computes the remaining time (server-side only). */
export type PauseState = Omit<TacticalTimeoutPause, "remainingMs"> | TechPause;

export interface MatchSnapshot {
  running: boolean;
  map: string | null;
  gameMode: string | null;
  scene?: Scene | null;
  /** When the current scene began; anchors the agent-select countdown. */
  sceneStartedAt?: string | null;
  /** Last round number seen at a buy phase; the label must not advance earlier. */
  displayRound?: number;
  round: RoundSnapshot;
  spike: SpikeState | null;
  thresholds: MatchThresholds;
  /** Active timeout or tech pause; null when play is not paused. */
  pause: MatchPause | null;
  /** Tactical timeouts used on this map, indexed by TeamId. */
  timeoutsUsed: [number, number];
  teams: TeamTuple;
  availability: FieldAvailabilityMap<MatchField>;
}

/** Full-state push to every subscribed frontend on change (S.3, ADR-0007). */
export interface BroadcastSnapshot {
  protocolVersion: V1ProtocolVersion;
  /** Monotonic while matchId stays the same; a new Match restarts it. */
  sequence: number;
  generatedAt: string;
  groupCode: string;
  /** Stable id of the live Match; null while idle. */
  matchId: string | null;
  /** Null while no Match is live; pages render placeholders (F.3). */
  match: MatchSnapshot | null;
  /** Survives Match removal (S.4, ADR-0009). */
  series: SeriesState;
  production: ProductionConfig;
  capabilities: CapabilityAdvertisement;
  /** Production display preference; all OBS sources render the same order. */
  display?: {
    flipSides: boolean;
    /** Draw the overlay timer instead of leaving Riot's timer visible. */
    customTimer?: boolean;
  };
}
