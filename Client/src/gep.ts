import type {
  ArmorTier,
  IngestPayloads,
  MatchInfoPayload,
  ObservingPayload,
  RosterPlayer,
  ScoreboardPlayer,
  ScorePayload,
  SpikePayload,
  TeamId,
} from '@obvs/protocol';

export type GepEvent =
  | { type: 'match.info'; payload: MatchInfoPayload }
  | { type: 'roster'; payload: IngestPayloads['roster'] }
  | { type: 'scoreboard'; payload: IngestPayloads['scoreboard'] }
  | { type: 'score'; payload: ScorePayload }
  | { type: 'spike'; payload: SpikePayload }
  | { type: 'observing'; payload: ObservingPayload };

interface RosterEntry {
  puuid: string;
  name: string;
  agent: string;
  slot: number;
  teammate: boolean;
  locked?: boolean;
  isLocal: boolean;
}

interface ScoreboardEntry {
  player: ScoreboardPlayer;
  name: string;
}

const AGENTS: Record<string, string> = {
  Clay: 'Raze',
  Pandemic: 'Viper',
  Wraith: 'Omen',
  Hunter: 'Sova',
  Thorne: 'Sage',
  Phoenix: 'Phoenix',
  Wushu: 'Jett',
  Gumshoe: 'Cypher',
  Sarge: 'Brimstone',
  Breach: 'Breach',
  Vampire: 'Reyna',
  Killjoy: 'Killjoy',
  Guide: 'Skye',
  Stealth: 'Yoru',
  Rift: 'Astra',
  Grenadier: 'KAY/O',
  Deadeye: 'Chamber',
  Sprinter: 'Neon',
  BountyHunter: 'Fade',
  Mage: 'Harbor',
  Aggrobot: 'Gekko',
  AggroBot: 'Gekko',
  Cable: 'Deadlock',
  Sequoia: 'Iso',
  Smonk: 'Clove',
  Nox: 'Vyse',
  Cashew: 'Tejo',
  Terra: 'Waylay',
  Pine: 'Veto',
  Iris: 'Miks',
  Paprika: 'Hush',
};

const WEAPONS: Record<string, string | null> = {
  TX_Hud_Pistol_Classic: 'Classic',
  TX_Hud_Pistol_Glock_S: 'Classic',
  TX_Hud_Pistol_Slim: 'Shorty',
  TX_Hud_Pistol_SawedOff_S: 'Shorty',
  TX_Hud_Pistol_AutoPistol: 'Frenzy',
  TX_Hud_AutoPistol: 'Frenzy',
  TX_Hud_Pistol_Luger: 'Ghost',
  TX_Hud_Pistol_Luger_S: 'Ghost',
  TX_Hud_Pistol_Sheriff: 'Sheriff',
  TX_Hud_Pistol_Revolver_S: 'Sheriff',
  TX_Hud_Pistol_Compact: 'Bandit',
  TX_Hud_Pistol_Compact_S: 'Bandit',
  TX_Hud_Shotguns_Pump: 'Bucky',
  TX_Hud_Pump: 'Bucky',
  TX_Hud_Shotguns_Persuader: 'Judge',
  TX_Hud_Shotguns_Spas12_S: 'Judge',
  TX_Hud_SMGs_Vector: 'Stinger',
  TX_Hud_Vector: 'Stinger',
  TX_Hud_SMGs_Ninja: 'Spectre',
  TX_Hud_SMG_MP5_S: 'Spectre',
  TX_Hud_Rifles_Burst: 'Bulldog',
  TX_Hud_Burst: 'Bulldog',
  TX_Hud_Rifles_DMR: 'Guardian',
  TX_Hud_Rifles_Ghost: 'Phantom',
  TX_Hud_Assault_AR10A2_S: 'Phantom',
  TX_Hud_Rifle_BattleRifle: 'Warden',
  TX_Hud_BattleRifle: 'Warden',
  TX_Hud_Rifles_Volcano: 'Vandal',
  TX_Hud_Volcano: 'Vandal',
  TX_Hud_Sniper_Bolt: 'Marshal',
  TX_Hud_Sniper_BoltAction_S: 'Marshal',
  TX_Hud_Sniper_Operater: 'Operator',
  TX_Hud_Sniper_Operator: 'Operator',
  TX_Hud_Sniper_DoubleSniper: 'Outlaw',
  TX_Hud_DoubleSniper: 'Outlaw',
  TX_Hud_LMG: 'Ares',
  TX_Hud_HMG: 'Odin',
  knife: 'Melee',
  TX_Hud_Knife_Standard_S: 'Melee',
};

const MAPS: Record<string, string> = {
  Infinity: 'Abyss',
  Infinityy: 'Abyss',
  Triad: 'Haven',
  Duality: 'Bind',
  Bonsai: 'Split',
  Ascent: 'Ascent',
  Port: 'Icebox',
  Foxtrot: 'Breeze',
  Canyon: 'Fracture',
  Pitt: 'Pearl',
  Jam: 'Lotus',
  Juliett: 'Sunset',
  Rook: 'Corrode',
  Plummet: 'Summit',
  HURM_Alley: 'District',
  HURM_Yard: 'Piazza',
  HURM_Bowl: 'Kasbah',
  HURM_Helix: 'Drift',
};

/**
 * Turns the GEP match_info updates into the existing typed ingest events.
 * The Server owns merging and scoring; this adapter only normalizes GEP's
 * internal IDs and fills the gaps that GEP leaves in custom games.
 */
export class GepAdapter {
  #localTeam: TeamId = 0;
  #localTeamKnown = false;
  #teamByPuuid = new Map<string, TeamId>();
  #roster = new Map<string, RosterEntry>();
  #scoreboard = new Map<string, ScoreboardEntry>();
  #observingName: string | null = null;
  #observedPuuid: string | null = null;
  #matchId: string | null = null;
  #map: string | null = null;
  #gameMode: string | null = null;
  #isCustom: boolean | null = null;
  #score: ScorePayload | null = null;
  #spikePlanted = false;

  /** True when GEP itself has reported a plant for the current round. */
  get spikePlanted(): boolean {
    return this.#spikePlanted;
  }

  /** Drop all cached match data at the end of a match or on returning to a menu. */
  reset(): void {
    this.#localTeam = 0;
    this.#localTeamKnown = false;
    this.#teamByPuuid.clear();
    this.#roster.clear();
    this.#scoreboard.clear();
    this.#observingName = null;
    this.#observedPuuid = null;
    this.#matchId = null;
    this.#map = null;
    this.#gameMode = null;
    this.#isCustom = null;
    this.#score = null;
    this.#spikePlanted = false;
  }

  /** The latest known state, replayed after a fresh logon so a Server restart is seamless. */
  replay(): GepEvent[] {
    const events: GepEvent[] = [];
    const info = this.#matchInfo();
    if (info !== null) events.push({ type: 'match.info', payload: info });
    for (const entry of this.#roster.values()) {
      events.push({ type: 'roster', payload: { players: [this.#rosterPlayer(entry)] } });
    }
    for (const entry of this.#scoreboard.values()) {
      events.push({ type: 'scoreboard', payload: { players: [entry.player] } });
    }
    if (this.#score !== null) events.push({ type: 'score', payload: this.#score });
    if (this.#observedPuuid !== null) {
      events.push({ type: 'observing', payload: { puuid: this.#observedPuuid } });
    }
    return events;
  }

  update(kind: 'info' | 'event', feature: string, key: string, value: unknown): GepEvent[] {
    if (feature !== 'match_info') return [];

    // Spike events are documented as GEP events, but some GEP builds expose the
    // same keys as info updates. Accept either.
    if (key === 'spike_planted') {
      this.#spikePlanted = true;
      return [{ type: 'spike', payload: { action: 'planted' } }];
    }
    if (key === 'spike_defused') {
      this.#spikePlanted = false;
      return [{ type: 'spike', payload: { action: 'defused' } }];
    }
    if (key === 'spike_detonated') {
      this.#spikePlanted = false;
      return [{ type: 'spike', payload: { action: 'detonated' } }];
    }
    if (kind === 'event') return [];

    const roster = /^roster_(\d{1,2})$/.exec(key);
    if (roster !== null) return this.#rosterUpdate(value, Number(roster[1]));

    const scoreboard = /^scoreboard_(\d{1,2})$/.exec(key);
    if (scoreboard !== null) return this.#scoreboardUpdate(value);

    switch (key) {
      case 'match_score':
        return this.#scoreUpdate(value);
      case 'map':
        return this.#mapUpdate(value);
      case 'game_mode':
        return this.#modeUpdate(value);
      case 'match_id':
        return this.#matchIdUpdate(value);
      case 'team':
        return this.#teamUpdate(value);
      case 'observing':
        return this.#observingUpdate(value);
      case 'planted_location':
        return this.#plantedLocation(value);
      default:
        return [];
    }
  }

  #rosterUpdate(value: unknown, index: number): GepEvent[] {
    const raw = parseObject(value);
    if (raw === null) return [];

    const puuid = text(raw.player_id);
    const name = displayName(text(raw.name));
    if (puuid === null || name === null) return [];

    const teammate = bool(raw.teammate) ?? false;
    const local = bool(raw.local) ?? bool(raw.is_local) ?? false;
    const reportedTeam = teamId(raw.team);
    const cachedAgent = this.#scoreboard.get(puuid)?.player.agent;
    const agent = agentName(text(raw.character)) || cachedAgent || '';
    const locked = bool(raw.locked);

    if (reportedTeam !== null) this.#teamByPuuid.set(puuid, reportedTeam);
    const learnedLocalTeam = local && reportedTeam !== null &&
      (!this.#localTeamKnown || this.#localTeam !== reportedTeam);
    if (learnedLocalTeam) {
      this.#localTeam = reportedTeam;
      this.#localTeamKnown = true;
    }

    const entry: RosterEntry = {
      puuid,
      name,
      agent,
      slot: Math.min(10, index + 1),
      teammate,
      ...(locked === null ? {} : { locked }),
      isLocal: local,
    };
    this.#roster.set(puuid, entry);

    const events: GepEvent[] = [{ type: 'roster', payload: { players: [this.#rosterPlayer(entry)] } }];
    if (learnedLocalTeam) events.push(...this.#reteamRoster());
    const observing = this.#resolveObserving(name);
    if (observing !== null) events.push(observing);
    return events;
  }

  #scoreboardUpdate(value: unknown): GepEvent[] {
    const raw = parseObject(value);
    if (raw === null) return [];

    const puuid = text(raw.player_id);
    const name = displayName(text(raw.name));
    if (puuid === null || name === null) return [];

    const teammate = bool(raw.teammate) ?? false;
    const reportedTeam = teamId(raw.team);
    const knownTeam = this.#teamByPuuid.get(puuid);
    const team = reportedTeam ?? knownTeam ?? (teammate ? this.#localTeam : otherTeam(this.#localTeam));
    const agent = agentName(text(raw.character)) || this.#roster.get(puuid)?.agent || '';
    const current = this.#scoreboard.get(puuid)?.player;
    const rawWeapon = text(raw.weapon);
    const player: ScoreboardPlayer = {
      puuid,
      name,
      agent,
      teamId: team,
      kills: count(raw.kills),
      deaths: count(raw.deaths),
      assists: count(raw.assists),
      money: count(raw.money),
      alive: bool(raw.alive) ?? current?.alive ?? true,
      armor: armorTier(raw.shield ?? raw.armor) ?? current?.armor ?? 'none',
      primaryWeapon: rawWeapon === null ? current?.primaryWeapon ?? null : weaponName(rawWeapon),
      spikeCarrier: spikeCarrier(raw.spike),
      ult: {
        points: count(raw.ult_points),
        max: count(raw.ult_max),
      },
    };
    this.#scoreboard.set(puuid, { player, name });
    this.#teamByPuuid.set(puuid, team);

    const events: GepEvent[] = [
      { type: 'scoreboard', payload: { players: [player] } },
    ];

    // GEP does not put a team on roster entries; learn the local side from the
    // scoreboard and correct every cached teammate to the real team IDs.
    const isLocal = bool(raw.is_local) ?? false;
    if (isLocal) {
      const changed = !this.#localTeamKnown || this.#localTeam !== team;
      this.#localTeamKnown = true;
      if (changed) {
        this.#localTeam = team;
        events.push(...this.#reteamRoster());
      }
    }

    const observing = this.#resolveObserving(name);
    if (observing !== null) events.push(observing);
    return events;
  }

  #scoreUpdate(value: unknown): GepEvent[] {
    const raw = parseObject(value);
    if (raw === null) return [];

    const rounds: [number, number] = [count(raw.team_0), count(raw.team_1)];
    const score: ScorePayload = { rounds };
    this.#score = score;
    return [{ type: 'score', payload: score }];
  }

  #mapUpdate(value: unknown): GepEvent[] {
    const raw = text(value);
    if (raw === null) return [];

    this.#map = MAPS[raw] ?? raw;
    return [{ type: 'match.info', payload: { map: this.#map } }];
  }

  #modeUpdate(value: unknown): GepEvent[] {
    const raw = parseObject(value);
    if (raw === null) return [];
    const mode = text(raw.mode);
    if (mode === null) return [];

    this.#gameMode = mode;
    this.#isCustom = bool(raw.custom);
    return [{
      type: 'match.info',
      payload: {
        gameMode: mode,
        ...(this.#isCustom === null ? {} : { isCustom: this.#isCustom }),
      },
    }];
  }

  #matchIdUpdate(value: unknown): GepEvent[] {
    const raw = text(value);
    if (raw === null) return [];

    this.#matchId = raw;
    const info = this.#matchInfo();
    return info === null ? [] : [{ type: 'match.info', payload: info }];
  }

  #teamUpdate(value: unknown): GepEvent[] {
    if (this.#localTeamKnown) return [];
    const side = text(value)?.toLowerCase();
    if (side !== 'attack' && side !== 'defense') return [];

    // GEP team 0 starts attack and team 1 starts defense. After a side switch
    // this key changes while the team IDs do not, so only use it before the
    // scoreboard has told us the local team.
    const team: TeamId = side === 'defense' ? 1 : 0;
    if (team === this.#localTeam) return [];
    this.#localTeam = team;
    return this.#reteamRoster();
  }

  #observingUpdate(value: unknown): GepEvent[] {
    const name = displayName(text(value));
    if (name === null) return [];
    this.#observingName = name;
    const event = this.#resolveObserving(name);
    return event === null ? [] : [event];
  }

  #plantedLocation(value: unknown): GepEvent[] {
    if (!this.#spikePlanted) return [];
    const site = text(value)?.toUpperCase();
    if (site !== 'A' && site !== 'B' && site !== 'C') return [];
    return [{ type: 'spike', payload: { action: 'planted', site } }];
  }

  #matchInfo(): MatchInfoPayload | null {
    const info: MatchInfoPayload = {
      ...(this.#matchId === null ? {} : { matchId: this.#matchId }),
      ...(this.#map === null ? {} : { map: this.#map }),
      ...(this.#gameMode === null ? {} : { gameMode: this.#gameMode }),
      ...(this.#isCustom === null ? {} : { isCustom: this.#isCustom }),
    };
    return Object.keys(info).length === 0 ? null : info;
  }

  #rosterPlayer(entry: RosterEntry): RosterPlayer {
    const team = this.#teamByPuuid.get(entry.puuid) ??
      (entry.teammate ? this.#localTeam : otherTeam(this.#localTeam));

    return {
      puuid: entry.puuid,
      name: entry.name,
      agent: entry.agent,
      ...(entry.locked === undefined ? {} : { locked: entry.locked }),
      isLocal: entry.isLocal,
      isTeammate: entry.teammate,
      teamId: team,
      slot: entry.slot,
    };
  }

  #reteamRoster(): GepEvent[] {
    return [...this.#roster.values()].map((entry) => ({
      type: 'roster' as const,
      payload: { players: [this.#rosterPlayer(entry)] },
    }));
  }

  #resolveObserving(name: string): GepEvent | null {
    if (this.#observingName === null) return null;
    if (this.#observingName !== name) return null;
    const puuid = [...this.#roster.values()].find((entry) => entry.name === name)?.puuid ??
      [...this.#scoreboard.values()].find((entry) => entry.name === name)?.player.puuid;
    if (puuid === undefined || puuid === this.#observedPuuid) return null;
    this.#observedPuuid = puuid;
    return { type: 'observing', payload: { puuid } };
  }
}

function parseObject(value: unknown): Record<string, unknown> | null {
  let parsed = value;
  if (typeof value === 'string') {
    try {
      parsed = JSON.parse(value);
    } catch {
      return null;
    }
  }
  return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
    ? parsed as Record<string, unknown>
    : null;
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

function displayName(value: string | null): string | null {
  if (value === null) return null;
  const name = value.split(' #')[0]?.trim() ?? '';
  return name.length > 0 ? name : value;
}

function bool(value: unknown): boolean | null {
  if (typeof value === 'boolean') return value;
  if (value === 'true') return true;
  if (value === 'false') return false;
  return null;
}

function count(value: unknown): number {
  const number = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(number) && number >= 0 ? Math.trunc(number) : 0;
}

function teamId(value: unknown): TeamId | null {
  const number = typeof value === 'number' ? value : Number(value);
  return number === 0 || number === 1 ? number : null;
}

function otherTeam(team: TeamId): TeamId {
  return team === 0 ? 1 : 0;
}

function agentName(raw: string | null): string | null {
  if (raw === null) return null;
  const base = raw.replace(/_PC_C$/i, '');
  return AGENTS[base] ?? AGENTS[raw] ?? raw;
}

function weaponName(raw: string | null): string | null {
  if (raw === null) return null;
  const mapped = WEAPONS[raw];
  if (mapped !== undefined) return mapped;
  if (raw.startsWith('TX_') || raw.toLowerCase() === 'unknown') return null;
  return raw;
}

function armorTier(raw: unknown): ArmorTier | null {
  const value = typeof raw === 'number' ? raw : Number(raw);
  if (value === 0) return 'none';
  if (value === 1) return 'light';
  if (value === 2) return 'heavy';
  if (value === 4) return 'regen';
  return raw === undefined || raw === null ? null : 'none';
}

function spikeCarrier(raw: unknown): boolean {
  if (typeof raw === 'boolean') return raw;
  return typeof raw === 'string' && (raw === 'true' || raw.includes('Bomb'));
}
