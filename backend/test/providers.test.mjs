import test from 'node:test';
import assert from 'node:assert/strict';
import steam from '../providers/steam.js';
import openDota from '../providers/opendota.js';
const { createSteamProvider, mapGame, mapRealtime } = steam;
const { createOpenDotaProvider, mapLiveGame } = openDota;

function jsonResponse(body, status) {
  return {
    ok: (status || 200) < 300,
    status: status || 200,
    json: async () => body,
    text: async () => JSON.stringify(body)
  };
}

test('refuses to call Valve without an API key', async () => {
  let called = false;
  const provider = createSteamProvider({ apiKey: '', fetchImpl: async () => { called = true; } });
  await assert.rejects(provider.live(), (e) => e.code === 'PROVIDER_NOT_CONFIGURED');
  assert.equal(called, false, 'no request may be made without a key');
});

test('maps GetTopLiveGame into the candidate contract', async () => {
  let seen = '';
  const fetchImpl = async (url) => {
    seen = url;
    return jsonResponse({
      result: {
        game_list: [{
          match_id: 123, lobby_id: 456, server_steam_id: '789',
          players: [
            { hero_id: 1, team: 0, player_slot: 0 },
            { hero_id: 2, team: 1, player_slot: 130 },
            { hero_id: 0, team: 0 }
          ],
          game_time: 600, radiant_score: 5, dire_score: 3, average_mmr: 9000, last_update_time: 1700000000
        }]
      }
    });
  };
  const provider = createSteamProvider({ apiKey: 'test-key', fetchImpl });
  const out = await provider.live();
  assert.equal(out.source, 'steam-webapi');
  assert.equal(out.candidates.length, 1);
  assert.match(seen, /partner=0/);
  assert.match(seen, /key=test-key/);
  assert.match(seen, /GetTopLiveGame/);
  const c = out.candidates[0];
  assert.equal(c.id, '123');
  assert.equal(c.matchId, 123);
  assert.equal(c.serverSteamId, '789');
  assert.deepEqual(c.heroes, [{ heroId: 1, side: 'R' }, { heroId: 2, side: 'D' }]);
  assert.equal(c.gameTime, 600);
  assert.equal(c.radiantKills, 5);
  assert.equal(c.direKills, 3);
  assert.equal(c.averageMmr, 9000);
  assert.equal(c.updatedAt, 1700000000000);
  assert.match(out.warning, /0 ranked All Pick/);
});

test('upstream HTTP errors become typed errors', async () => {
  const provider = createSteamProvider({
    apiKey: 'k',
    fetchImpl: async () => ({ ok: false, status: 500, text: async () => 'boom' })
  });
  await assert.rejects(provider.live(), (e) => e.code === 'UPSTREAM_HTTP' && e.status === 500);
});

test('timeouts become UPSTREAM_TIMEOUT', async () => {
  const provider = createSteamProvider({
    apiKey: 'k',
    fetchImpl: async () => { const e = new Error('aborted'); e.name = 'TimeoutError'; throw e; }
  });
  await assert.rejects(provider.live(), (e) => e.code === 'UPSTREAM_TIMEOUT');
});

test('network failures become UPSTREAM_UNREACHABLE', async () => {
  const provider = createSteamProvider({
    apiKey: 'k',
    fetchImpl: async () => { throw new Error('ECONNREFUSED'); }
  });
  await assert.rejects(provider.live(), (e) => e.code === 'UPSTREAM_UNREACHABLE');
});

test('detail maps GetRealtimeStats into a snapshot', async () => {
  let seen = '';
  const fetchImpl = async (url) => {
    seen = url;
    return jsonResponse({
      match: { match_id: 999, server_steam_id: '555', game_time: 1020, game_state: 5, lobby_type: 7 },
      teams: [
        {
          team_number: 1, score: 14, net_worth: 64123,
          players: [{ accountid: 1, heroid: 74, level: 12, kill_count: 4, death_count: 2, assists_count: 6, lh_count: 151, denies_count: 9, net_worth: 12034, items: [1, 2], abilities: [3] }]
        },
        {
          team_number: 2, score: 11, net_worth: 58990,
          players: [{ accountid: 2, heroid: 95, kill_count: 3, death_count: 4, assists_count: 5, net_worth: 11000 }]
        }
      ],
      graph_data: { graph_gold: [0, 1200, 2400] }
    });
  };
  const provider = createSteamProvider({ apiKey: 'k', fetchImpl });
  const out = await provider.detail('555');
  assert.match(seen, /GetRealtimeStats/);
  assert.match(seen, /server_steam_id=555/);
  const s = out.snapshot;
  assert.equal(s.matchId, 999);
  assert.equal(s.gameTime, 1020);
  assert.equal(s.radiantKills, 14);
  assert.equal(s.direKills, 11);
  assert.deepEqual(s.heroes, [{ heroId: 74, side: 'R' }, { heroId: 95, side: 'D' }]);
  assert.equal(s.players.length, 2);
  assert.equal(s.players[0].kills, 4);
  assert.equal(s.netWorth.radiant, 64123);
  assert.deepEqual(s.goldGraph, [0, 1200, 2400]);
});

test('an empty realtime answer is an explicit error, not an empty snapshot', async () => {
  const provider = createSteamProvider({ apiKey: 'k', fetchImpl: async () => jsonResponse({}) });
  await assert.rejects(provider.detail('1'), (e) => e.code === 'UPSTREAM_EMPTY');
});

test('mapGame tolerates missing fields without inventing values', () => {
  const c = mapGame({ lobby_id: 7 });
  assert.equal(c.id, '7');
  assert.equal(c.matchId, null);
  assert.equal(c.serverSteamId, null);
  assert.deepEqual(c.heroes, []);
  assert.equal(c.gameTime, null);
  assert.equal(c.radiantKills, null);
  assert.equal(c.averageMmr, null);
  assert.equal(c.updatedAt, null);
});

test('mapRealtime keeps the team side attached to each player', () => {
  const snap = mapRealtime({
    match: { match_id: 1, game_time: 60 },
    teams: [
      { team_number: 2, players: [{ accountid: 9, heroid: 2 }] },
      { team_number: 1, players: [{ accountid: 8, heroid: 1 }] }
    ]
  });
  assert.deepEqual(snap.heroes, [{ heroId: 1, side: 'R' }, { heroId: 2, side: 'D' }]);
  assert.equal(snap.players[0].side, 'R');
});

test('parses the real top-level game_list with numeric strings', async () => {
  const fetchImpl = async () => jsonResponse({
    search_key: '', league_id: 0, hero_id: 0, start_game: 0, num_games: 0, game_list_index: 0,
    game_list: [{
      match_id: '456', lobby_id: '789', server_steam_id: '900', lobby_type: 1, game_mode: 2,
      players: [{ hero_id: '1', team: 0, team_slot: 1 }, { hero_id: '2', team: 1, team_slot: 1 }],
      game_time: '600', radiant_score: '5', dire_score: '3', average_mmr: '9000', last_update_time: '1700000000'
    }]
  });
  const provider = createSteamProvider({ apiKey: 'k', fetchImpl });
  const out = await provider.live();
  assert.equal(out.candidates.length, 1);
  const c = out.candidates[0];
  assert.equal(c.id, '456');
  assert.equal(c.matchId, 456);
  assert.equal(c.gameTime, 600);
  assert.equal(c.radiantKills, 5);
  assert.equal(c.direKills, 3);
  assert.equal(c.averageMmr, 9000);
  assert.equal(c.updatedAt, 1700000000000);
  assert.deepEqual(c.heroes, [{ heroId: 1, side: 'R' }, { heroId: 2, side: 'D' }]);
  assert.match(out.warning, /0 ranked All Pick/);
});

test('realtime maps measured team numbers 2/3 to Radiant/Dire', () => {
  const snap = mapRealtime({
    match: { match_id: '123', game_time: '900', lobby_type: 1, is_player_draft: true },
    teams: [
      { team_number: 3, score: 6, net_worth: 200, players: [{ accountid: 2, heroid: 95 }] },
      { team_number: 2, score: 9, net_worth: 300, players: [{ accountid: 1, heroid: 74 }] }
    ]
  });
  assert.deepEqual(snap.heroes, [{ heroId: 74, side: 'R' }, { heroId: 95, side: 'D' }]);
  assert.equal(snap.radiantKills, 9);
  assert.equal(snap.direKills, 6);
  assert.equal(snap.gameTime, 900);
  assert.equal(snap.matchId, 123);
  assert.equal(snap.isPlayerDraft, true);
  assert.equal(snap.players[0].side, 'R');
});

test('keyless OpenDota provider maps live rows and labels itself diagnostic', async () => {
  let seen = '';
  const fetchImpl = async (url) => {
    seen = url;
    return jsonResponse([
      {
        match_id: 1, server_steam_id: '900',
        players: [{ hero_id: 1, team: 0 }, { hero_id: 2, team: 1 }, { hero_id: 0, team: 0 }],
        game_time: 120, radiant_score: 0, dire_score: 4, average_mmr: 8000,
        last_update_time: 1700000000, lobby_type: 12, game_mode: 19
      }
    ]);
  };
  const provider = createOpenDotaProvider({ fetchImpl });
  const out = await provider.live();
  assert.equal(out.source, 'opendota');
  assert.match(out.warning, /event\/tournament/);
  assert.match(out.warning, /not to identify a ranked match/);
  assert.match(seen, /opendota\.com\/api\/live/);
  const c = out.candidates[0];
  assert.equal(c.serverSteamId, '900');
  assert.deepEqual(c.heroes, [{ heroId: 1, side: 'R' }, { heroId: 2, side: 'D' }]);
  assert.equal(c.radiantKills, 0);
  assert.equal(c.direKills, 4);
  assert.equal(c.updatedAt, 1700000000000);
  assert.equal(c.source, 'opendota');
});

test('OpenDota provider needs no credentials but forwards its own optional key', async () => {
  let seen = '';
  const fetchImpl = async (url) => { seen = url; return jsonResponse([]); };
  const provider = createOpenDotaProvider({ fetchImpl });
  await provider.live();
  assert.ok(!seen.includes('api_key'), 'no key is sent when none is configured');

  const keyed = createOpenDotaProvider({ fetchImpl, apiKey: 'od-free-key' });
  await keyed.live();
  assert.match(seen, /api_key=od-free-key/);
});

test('OpenDota realtime detail is explicitly unsupported', async () => {
  const provider = createOpenDotaProvider({ fetchImpl: async () => { throw new Error('must not be called'); } });
  await assert.rejects(provider.detail('123'), (e) => e.code === 'PROVIDER_UNSUPPORTED');
});

test('OpenDota HTTP failures are typed', async () => {
  const provider = createOpenDotaProvider({
    fetchImpl: async () => ({ ok: false, status: 502, json: async () => ({}), text: async () => '' })
  });
  await assert.rejects(provider.live(), (e) => e.code === 'UPSTREAM_HTTP' && e.status === 502);
});

test('mapLiveGame does not invent heroes or ids', () => {
  assert.equal(mapLiveGame(null), null);
  const c = mapLiveGame({ lobby_id: 7 });
  assert.equal(c.id, '7');
  assert.equal(c.matchId, null);
  assert.deepEqual(c.heroes, []);
  assert.equal(c.gameTime, null);
  assert.equal(c.updatedAt, null);
});
