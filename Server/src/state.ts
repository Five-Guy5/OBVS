import type {
  ArmorTier,
  FieldAvailabilityMap,
  IngestEvent,
  MatchField,
  PlayerField,
  PlayerKda,
  PlayerUlt,
  PlayerWeapon,
  RoundResult,
  RoundState,
  PauseState,
  Scene,
  SpikeState,
  TeamId,
  TimeoutConfig,
} from "@obvs/protocol";

import { DEFAULT_PRODUCTION } from "./config.js";

export interface PlayerState {
  puuid: string;
  name: string;
  agent: string | null;
  teamId: TeamId;
  /** Spectator slot from the roster; null until a roster event names it. */
  slot: number | null;
  alive: boolean | null;
  armor: ArmorTier | null;
  weapon: PlayerWeapon | null;
  money: number | null;
  kda: PlayerKda | null;
  ult: PlayerUlt | null;
  spikeCarrier: boolean | null;
  locked: boolean | null;
  /** Net money spent during the current buy; sells reduce it. */
  roundSpend: number | null;
  /** Money at the first scoreboard update of the current buy, used as the net baseline. */
  buyStartMoney: number | null;
  availability: FieldAvailabilityMap<PlayerField>;
}

/** Authoritative Match state, derived only from ingest events. */
export interface MatchState {
  /** GEP's id for the game on this map; a new id means the next map started. */
  gameId: string | null;
  running: boolean;
  ended: boolean;
  winningTeamId: TeamId | null;
  map: string | null;
  gameMode: string | null;
  round: RoundState;
  /** Round number shown in the topbar; advances only when shopping begins. */
  displayRound: number;
  scene: Scene | null;
  sceneStartedAt: string | null;
  /** End of the current shopping/combat/end phase. */
  phaseEndsAt: string | null;
  /** Start of the current/upcoming Round Phase (combat). */
  roundStartsAt: string | null;
  /** Start of the current/upcoming buy phase. */
  buyStartsAt: string | null;
  spike: SpikeState | null;
  /** Active manual pause; null when play is running. */
  pause: PauseState | null;
  /** Tactical timeouts used on this map, indexed by TeamId. */
  timeoutsUsed: [number, number];
  /** Indexed by TeamId. */
  roundsWon: [number, number];
  roundHistory: RoundResult[];
  /** Keyed by puuid. */
  players: Record<string, PlayerState>;
  observedPuuid: string | null;
  /** Capture time of the last observing event, for the `observed` field's availability. */
  observedAt: string | null;
  availability: FieldAvailabilityMap<MatchField>;
}

export function initialMatchState(): MatchState {
  return {
    gameId: null,
    running: false,
    ended: false,
    winningTeamId: null,
    map: null,
    gameMode: null,
    round: { number: 0, phase: "shopping" },
    displayRound: 0,
    scene: null,
    sceneStartedAt: null,
    phaseEndsAt: null,
    roundStartsAt: null,
    buyStartsAt: null,
    spike: null,
    pause: null,
    timeoutsUsed: [0, 0],
    roundsWon: [0, 0],
    roundHistory: [],
    players: {},
    observedPuuid: null,
    observedAt: null,
    availability: {},
  };
}

const DEFAULT_TIMEOUT: TimeoutConfig = DEFAULT_PRODUCTION.timeout;

/** Rebuild state from events already in capture-timestamp order. */
export function replay(
  events: readonly IngestEvent[],
  timeout: TimeoutConfig = DEFAULT_TIMEOUT,
): MatchState {
  return events.reduce((state, event) => applyEvent(state, event, timeout), initialMatchState());
}

/**
 * Pure reducer: the same state and event always give the same result, and the
 * input state is never mutated. Timestamps come from the event, not the clock.
 */
export function applyEvent(
  input: MatchState,
  event: IngestEvent,
  timeout: TimeoutConfig = DEFAULT_TIMEOUT,
): MatchState {
  const at = event.capturedAt;
  const atMs = Date.parse(at);
  // A tactical timeout also ends on the clock, even when no event marks the resume.
  const state =
    input.pause?.kind === "timeout" && Date.parse(input.pause.endsAt) <= atMs
      ? { ...input, pause: null }
      : input;

  switch (event.type) {
    case "match.info": {
      const { map, gameMode } = event.payload;
      const gameId = event.payload.matchId ?? event.payload.pseudoMatchId ?? null;
      // One Observer session can span a series; a new game id starts the next map fresh.
      const nextMap = gameId !== null && state.gameId !== null && gameId !== state.gameId;
      const base = nextMap ? initialMatchState() : state;

      return {
        ...base,
        gameId: gameId ?? base.gameId,
        running: !base.ended,
        map: map ?? base.map,
        gameMode: gameMode ?? base.gameMode,
        // The scene is independent of the map; a new map must not erase agent select.
        scene: state.scene,
        sceneStartedAt: state.sceneStartedAt,
        availability: {
          ...base.availability,
          ...(map === undefined ? {} : { map: { source: "gep", updatedAt: at } }),
          ...(gameMode === undefined ? {} : { gameMode: { source: "gep", updatedAt: at } }),
        },
      };
    }

    case "roster": {
      const players = { ...state.players };

      for (const entry of event.payload.players) {
        const current = players[entry.puuid] ?? emptyPlayer(entry.puuid, entry.teamId);

        players[entry.puuid] = {
          ...current,
          name: entry.name,
          agent: entry.agent,
          teamId: entry.teamId,
          slot: entry.slot,
          locked: entry.locked ?? current.locked,
          availability: { ...current.availability, agent: { source: "gep", updatedAt: at } },
        };
      }

      return { ...state, players };
    }

    case "round": {
      const round = { number: event.payload.number, phase: event.payload.phase };
      const newRound = round.number !== state.round.number;
      // A pause never outlives its round; a new one or the end phase releases it.
      const roundEnded =
        newRound || event.payload.phase === "end" || event.payload.phase === "game_end";
      const timing = roundTiming(round.number, round.phase, at);
      // The topbar label advances at the buy phase, not when the round ends.
      const displayRound = round.phase === "shopping" || state.displayRound === 0
        ? round.number
        : state.displayRound;

      return {
        ...state,
        running: !state.ended,
        round,
        displayRound,
        ...timing,
        pause: roundEnded ? null : state.pause,
        // The spike and alive flags belong to one round; a new round starts unknown.
        spike: newRound ? null : state.spike,
        players: newRound ? resetPlayersForRound(state.players) : state.players,
        availability: { ...state.availability, round: { source: "gep", updatedAt: at } },
      };
    }

    case "score": {
      const rounds = event.payload.rounds;
      const winner = singleRoundWinner(state.roundsWon, rounds);
      const roundHistory =
        winner === null
          ? state.roundHistory
          : [
              ...state.roundHistory,
              {
                roundNumber: state.round.number,
                winningTeamId: winner,
                reason: roundWinReason(state, winner),
                recordedAt: at,
              },
            ];

      return { ...state, roundsWon: [rounds[0], rounds[1]], roundHistory };
    }

    case "spike": {
      const { action, site } = event.payload;

      return {
        ...state,
        spike: { status: action, site: site ?? state.spike?.site ?? null },
        // A plant resets the round clock to the 45 s detonation window.
        ...(action === "planted" && state.round.phase === "combat"
          ? { phaseEndsAt: new Date(atMs + SPIKE_MS).toISOString() }
          : {}),
        availability: { ...state.availability, spike: { source: "gep", updatedAt: at } },
      };
    }

    case "scoreboard": {
      const players = { ...state.players };
      const fields: PlayerField[] = [
        "agent",
        "alive",
        "armor",
        "weapon",
        "money",
        "kda",
        "ult",
        "spikeCarrier",
      ];

      for (const entry of event.payload.players) {
        const current = players[entry.puuid] ?? emptyPlayer(entry.puuid, entry.teamId);
        const availability = { ...current.availability };

        for (const field of fields) {
          availability[field] = { source: "gep", updatedAt: at };
        }

        // Net spend is measured from the first buy-phase balance, so a sell
        // refunds the purchase and a buy-sell-rebuy sequence is not double counted.
        // The value freezes at combat; later kill rewards must not change it.
        const shopping = state.round.phase === "shopping";
        const buyStartMoney = shopping
          ? current.buyStartMoney ?? entry.money
          : current.buyStartMoney;
        const spent = shopping && buyStartMoney !== null
          ? Math.max(0, buyStartMoney - entry.money)
          : current.roundSpend ?? 0;

        players[entry.puuid] = {
          ...current,
          name: entry.name,
          agent: entry.agent,
          teamId: entry.teamId,
          alive: entry.alive,
          armor: entry.armor,
          weapon: {
            primary: entry.primaryWeapon,
            secondary: current.weapon?.secondary ?? null,
            equipped: current.weapon?.equipped ?? null,
          },
          money: entry.money,
          roundSpend: spent,
          buyStartMoney,
          kda: { kills: entry.kills, deaths: entry.deaths, assists: entry.assists },
          ult: { points: entry.ult.points, max: entry.ult.max },
          spikeCarrier: entry.spikeCarrier,
          availability,
        };
      }

      return { ...state, players };
    }

    case "kill": {
      // KDA stays with the scoreboard, which already counts this kill.
      const victim = state.players[event.payload.victimPuuid];

      if (victim === undefined) {
        return state;
      }

      return {
        ...state,
        players: {
          ...state.players,
          [victim.puuid]: {
            ...victim,
            alive: false,
            availability: { ...victim.availability, alive: { source: "gep", updatedAt: at } },
          },
        },
      };
    }

    case "observing":
      return { ...state, observedPuuid: event.payload.puuid, observedAt: at };

    case "manual": {
      // Manual corrections stop at the final screen; a late hotkey must not reopen a pause.
      if (state.ended) {
        return state;
      }

      switch (event.payload.action) {
        case "spike_planted":
          return {
            ...state,
            spike: { status: "planted", site: state.spike?.site ?? null },
            ...(state.round.phase === "combat"
              ? { phaseEndsAt: new Date(atMs + SPIKE_MS).toISOString() }
              : {}),
            availability: { ...state.availability, spike: { source: "manual", updatedAt: at } },
          };

        case "tech_pause_toggle": {
          if (state.pause?.kind === "tech") {
            return {
              ...shiftPhaseTimes(state, atMs - Date.parse(state.pause.startedAt), atMs),
              pause: null,
            };
          }

          // A running tactical timeout keeps its clock; the toggle only starts a tech pause.
          return state.pause === null
            ? { ...state, pause: { kind: "tech", teamId: null, startedAt: at } }
            : state;
        }

        case "timeout_left":
        case "timeout_right": {
          const teamId: TeamId = event.payload.action === "timeout_left" ? 0 : 1;

          // Pressing the same team's key while its timeout runs ends it early.
          // The timeout stays consumed; only the unused clock is given back.
          if (state.pause?.kind === "timeout" && state.pause.teamId === teamId) {
            const remaining = Math.max(0, Date.parse(state.pause.endsAt) - atMs);
            return {
              ...shiftPhaseTimes(state, -remaining, atMs),
              pause: null,
            };
          }

          // One pause at a time, and only as many timeouts as the group's config allows.
          if (state.pause !== null || state.timeoutsUsed[teamId] >= timeout.countsPerTeam) {
            return state;
          }

          const timeoutsUsed: [number, number] = [...state.timeoutsUsed];
          timeoutsUsed[teamId] += 1;

          return {
            ...shiftPhaseTimes(state, timeout.durationMs, atMs),
            pause: {
              kind: "timeout",
              teamId,
              durationMs: timeout.durationMs,
              startedAt: at,
              endsAt: new Date(atMs + timeout.durationMs).toISOString(),
            },
            timeoutsUsed,
          };
        }

        // Unknown actions must not fall through and end the Match.
        default:
          return state;
      }
    }

    case "match.end":
      return {
        ...state,
        running: false,
        ended: true,
        pause: null,
        // GEP gives the Client no winner, so it sends null (C.1); the final score decides it.
        winningTeamId: event.payload.winningTeamId ?? scoreLeader(state.roundsWon),
      };

    case "scene":
      return { ...state, scene: event.payload.scene, sceneStartedAt: at };

    // Screen toggles, raw GEP, and frames carry nothing the snapshot shows yet.
    case "shop":
    case "scoreboard.screen":
    case "gep.raw":
    case "frame":
      return state;
  }
}

const BUY_MS = 30_000;
const BUY_FIRST_OF_HALF_MS = 45_000;
// GEP reports the phase transition about a second after the game clock starts;
// 99s aligns the overlay with the in-game round timer (same as Spectra).
const COMBAT_MS = 99_000;
const SPIKE_MS = 45_000;
const POST_ROUND_MS = 7_000;

/** Standard-mode phase timing; buy is longer for the first round of each half. */
function roundTiming(
  roundNumber: number,
  phase: RoundState["phase"],
  at: string,
): Pick<MatchState, "phaseEndsAt" | "roundStartsAt" | "buyStartsAt"> {
  const atMs = Date.parse(at);

  if (phase === "shopping") {
    const buyMs = buyDuration(roundNumber);
    return {
      buyStartsAt: at,
      phaseEndsAt: new Date(atMs + buyMs).toISOString(),
      roundStartsAt: new Date(atMs + buyMs).toISOString(),
    };
  }

  if (phase === "combat") {
    return {
      buyStartsAt: null,
      phaseEndsAt: new Date(atMs + COMBAT_MS).toISOString(),
      roundStartsAt: at,
    };
  }

  if (phase === "end") {
    const nextBuy = new Date(atMs + POST_ROUND_MS);
    return {
      buyStartsAt: nextBuy.toISOString(),
      phaseEndsAt: nextBuy.toISOString(),
      roundStartsAt: new Date(nextBuy.getTime() + buyDuration(roundNumber + 1)).toISOString(),
    };
  }

  return { buyStartsAt: null, phaseEndsAt: null, roundStartsAt: null };
}

function buyDuration(roundNumber: number): number {
  return roundNumber === 1 || roundNumber === 13 ? BUY_FIRST_OF_HALF_MS : BUY_MS;
}

/** A tactical timeout or tech pause freezes the game clock for its full duration. */
function shiftPhaseTimes(state: MatchState, deltaMs: number, afterMs: number): MatchState {
  const shift = (value: string | null): string | null =>
    value === null || Date.parse(value) <= afterMs
      ? value
      : new Date(Date.parse(value) + deltaMs).toISOString();

  return {
    ...state,
    phaseEndsAt: shift(state.phaseEndsAt),
    roundStartsAt: shift(state.roundStartsAt),
    buyStartsAt: shift(state.buyStartsAt),
  };
}

function emptyPlayer(puuid: string, teamId: TeamId): PlayerState {
  return {
    puuid,
    name: "",
    agent: null,
    teamId,
    slot: null,
    alive: null,
    armor: null,
    weapon: null,
    money: null,
    kda: null,
    ult: null,
    spikeCarrier: null,
    locked: null,
    roundSpend: null,
    buyStartMoney: null,
    availability: {},
  };
}

/** The team ahead on rounds; null for a level score, which records a draw. */
function scoreLeader([zero, one]: [number, number]): TeamId | null {
  if (zero === one) {
    return null;
  }

  return zero > one ? 0 : 1;
}

/** A round result is recorded only when exactly one team's score rises by one. */
function singleRoundWinner(
  previous: [number, number],
  next: [number, number],
): TeamId | null {
  const zeroWon = next[0] === previous[0] + 1 && next[1] === previous[1];
  const oneWon = next[1] === previous[1] + 1 && next[0] === previous[0];

  if (zeroWon) {
    return 0;
  }

  return oneWon ? 1 : null;
}

function roundWinReason(state: MatchState, winner: TeamId): RoundResult["reason"] {
  if (state.spike?.status === "detonated" || state.spike?.status === "defused") {
    return state.spike.status;
  }

  if (teamEliminated(state, winner === 0 ? 1 : 0)) {
    return "elimination";
  }

  // A planted spike that never resolved means its detonation/defuse event is missing.
  if (state.spike?.status === "planted") {
    return "unknown";
  }

  // With no spike outcome and nobody eliminated, the only remaining round end is
  // the round clock expiring (S.1.2).
  return "timeout";
}

/** All five players must be known and dead; incomplete roster data must not fake an elimination. */
function teamEliminated(state: MatchState, teamId: TeamId): boolean {
  const players = Object.values(state.players).filter((player) => player.teamId === teamId);

  return players.length >= 5 && players.every((player) => player.alive === false);
}

/** A new round clears stale kills from the previous round. */
function resetPlayersForRound(players: Record<string, PlayerState>): Record<string, PlayerState> {
  const reset: Record<string, PlayerState> = {};

  for (const [puuid, player] of Object.entries(players)) {
    const availability = { ...player.availability };
    delete availability.alive;
    reset[puuid] = {
      ...player,
      alive: null,
      roundSpend: 0,
      buyStartMoney: null,
      availability,
    };
  }

  return reset;
}
