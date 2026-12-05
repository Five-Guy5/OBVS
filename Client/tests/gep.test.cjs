const { test } = require('node:test');
const assert = require('node:assert/strict');
const { GepAdapter } = require('../dist/gep.js');

function update(adapter, key, value, kind = 'info') {
  return adapter.update(kind, 'match_info', key, value);
}

test('normalizes roster and scoreboard into the existing ingest shapes', () => {
  const adapter = new GepAdapter();
  const roster = update(adapter, 'roster_0', JSON.stringify({
    name: 'Pyrallux #NA1',
    player_id: 'p1',
    character: 'Sequoia',
    locked: true,
    local: true,
    teammate: true,
  }));

  assert.deepEqual(roster, [{
    type: 'roster',
    payload: {
      players: [{
        puuid: 'p1',
        name: 'Pyrallux',
        agent: 'Iso',
        locked: true,
        isLocal: true,
        isTeammate: true,
        teamId: 0,
        slot: 1,
      }],
    },
  }]);

  const scoreboard = update(adapter, 'scoreboard_0', JSON.stringify({
    name: 'Pyrallux #NA1',
    character: 'Sequoia',
    teammate: true,
    team: 1,
    alive: true,
    player_id: 'p1',
    shield: 2,
    weapon: 'TX_Hud_Sniper_Bolt',
    spike: true,
    ult_points: 3,
    ult_max: 7,
    kills: 4,
    deaths: 2,
    assists: 1,
    money: 3100,
    is_local: true,
  }));

  assert.equal(scoreboard[0].type, 'scoreboard');
  assert.deepEqual(scoreboard[0].payload.players[0], {
    puuid: 'p1',
    name: 'Pyrallux',
    agent: 'Iso',
    teamId: 1,
    kills: 4,
    deaths: 2,
    assists: 1,
    money: 3100,
    alive: true,
    armor: 'heavy',
    primaryWeapon: 'Marshal',
    spikeCarrier: true,
    ult: { points: 3, max: 7 },
  });
  assert.ok(scoreboard.some((event) => event.type === 'roster'), 'the roster is re-teamed');
});

test('learns team IDs from scoreboard and ignores the halftime team side', () => {
  const adapter = new GepAdapter();
  update(adapter, 'roster_0', JSON.stringify({
    name: 'Local #1', player_id: 'p1', character: 'Thorne', local: true, teammate: true,
  }));
  const beforeScoreboard = update(adapter, 'team', 'defense');
  const roster = beforeScoreboard.find((event) => event.type === 'roster');
  assert.equal(roster.payload.players[0].teamId, 1);

  update(adapter, 'scoreboard_0', JSON.stringify({
    name: 'Local #1', player_id: 'p1', character: 'Thorne', teammate: true, team: 1,
    is_local: true, alive: true, shield: 1, weapon: 'knife', spike: false,
    ult_points: 0, ult_max: 0, kills: 0, deaths: 0, assists: 0, money: 800,
  }));

  // After the side switch the player is attacking, but the team id stays 1.
  assert.deepEqual(update(adapter, 'team', 'attack'), []);
});

test('maps scores, maps, modes, agents, armor, weapons, and observing', () => {
  const adapter = new GepAdapter();
  update(adapter, 'map', 'Triad');
  update(adapter, 'game_mode', JSON.stringify({ mode: 'bomb', custom: true, ranked: '2' }));
  update(adapter, 'match_id', 'match-1');
  update(adapter, 'roster_2', JSON.stringify({
    name: 'Observed #EUW', player_id: 'p2', character: 'Sarge', local: false, teammate: true,
  }));
  update(adapter, 'scoreboard_2', JSON.stringify({
    name: 'Observed #EUW', player_id: 'p2', character: 'Sarge', teammate: true, team: 0,
    is_local: false, alive: true, shield: 4, weapon: 'TX_Hud_Pistol_Compact',
    spike: 'TX_Hud_Bomb_S', ult_points: 1, ult_max: 8, kills: 2, deaths: 3, assists: 0,
    money: 450,
  }));

  assert.deepEqual(update(adapter, 'match_score', JSON.stringify({ team_0: 5, team_1: 3 })), [{
    type: 'score',
    payload: { rounds: [5, 3] },
  }]);

  const observing = update(adapter, 'observing', 'Observed #EUW');
  assert.deepEqual(observing, [{ type: 'observing', payload: { puuid: 'p2' } }]);

  const replay = adapter.replay();
  assert.deepEqual(replay[0], {
    type: 'match.info',
    payload: { matchId: 'match-1', map: 'Haven', gameMode: 'bomb', isCustom: true },
  });
  const player = replay.find((event) => event.type === 'scoreboard').payload.players[0];
  assert.equal(player.armor, 'regen');
  assert.equal(player.primaryWeapon, 'Bandit');
  assert.equal(player.spikeCarrier, true);
});

test('keeps a roster name when the agent is not unlocked yet and merges later', () => {
  const adapter = new GepAdapter();
  const first = update(adapter, 'roster_0', JSON.stringify({
    name: 'Player #1', player_id: 'p1', character: '', locked: false, teammate: true,
  }));
  assert.equal(first[0].payload.players[0].agent, '');
  assert.equal(first[0].payload.players[0].locked, false);

  const second = update(adapter, 'roster_0', JSON.stringify({
    name: 'Player #1', player_id: 'p1', character: 'Clay', locked: true, teammate: true,
  }));
  assert.equal(second[0].payload.players[0].agent, 'Raze');
  assert.equal(second[0].payload.players[0].locked, true);
});

test('assigns a ten-player roster to the local team once the side is known', () => {
  const adapter = new GepAdapter();
  for (let index = 0; index < 10; index += 1) {
    update(adapter, `roster_${index}`, JSON.stringify({
      name: `Player ${index} #NA1`,
      player_id: `p${index}`,
      character: 'Sarge',
      local: index === 0,
      teammate: index < 5,
    }));
  }

  const local = update(adapter, 'scoreboard_0', JSON.stringify({
    name: 'Player 0 #NA1',
    player_id: 'p0',
    character: 'Sarge',
    teammate: true,
    team: 1,
    is_local: true,
    alive: true,
    shield: 0,
    weapon: 'knife',
    spike: false,
    ult_points: 0,
    ult_max: 0,
    kills: 0,
    deaths: 0,
    assists: 0,
    money: 800,
  }));
  const reteam = local.filter((event) => event.type === 'roster');
  assert.equal(reteam.length, 10);

  const players = adapter.replay().filter((event) => event.type === 'roster');
  assert.deepEqual(players.map((event) => event.payload.players[0].teamId),
    [1, 1, 1, 1, 1, 0, 0, 0, 0, 0]);
  assert.deepEqual(players.map((event) => event.payload.players[0].slot),
    [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
});

test('does not turn a post-detonation site update into a planted spike', () => {
  const adapter = new GepAdapter();
  assert.deepEqual(
    update(adapter, 'spike_detonated', null, 'event'),
    [{ type: 'spike', payload: { action: 'detonated' } }],
  );
  assert.deepEqual(update(adapter, 'planted_location', 'B'), []);

  update(adapter, 'spike_planted', null, 'event');
  assert.deepEqual(update(adapter, 'planted_location', 'B'), [
    { type: 'spike', payload: { action: 'planted', site: 'B' } },
  ]);
});

test('resets cached state between matches', () => {
  const adapter = new GepAdapter();
  update(adapter, 'map', 'Ascent');
  update(adapter, 'roster_0', JSON.stringify({
    name: 'Player #1', player_id: 'p1', character: 'Sarge', teammate: true,
  }));
  assert.ok(adapter.replay().length > 0);
  adapter.reset();
  assert.deepEqual(adapter.replay(), []);
});
