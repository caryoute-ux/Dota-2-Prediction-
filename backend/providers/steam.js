'use strict';
/* Steam Web API provider.
   - live():   IDOTA2Match_570/GetTopLiveGame (partner=0). This returns Valve's "top live" list.
               It does NOT by itself prove that ranked All Pick games (or ten heroes) are present;
               the response carries a warning saying so. Measured row behaviour is documented in
               backend/API.md.
   - detail(): IDOTA2MatchStats_570/GetRealtimeStats for one server_steam_id. In-game snapshot with
               heroes, kills, net worth, items and abilities.
   No data is invented: upstream errors become typed errors, empty answers become typed errors. */

const { isNum, providerError } = require('../contract');

/* Valve mixes numbers and numeric strings across endpoints (match_id is a string in GetTopLiveGame). */
function toNum(v) {
  if (isNum(v)) return v;
  if (typeof v === 'string' && /^-?\d+$/.test(v.trim())) {
    const n = Number(v);
    return isFinite(n) ? n : null;
  }
  return null;
}

function sideOf(p) {
  if (!p || typeof p !== 'object') return null;
  if (typeof p.is_radiant === 'boolean') return p.is_radiant ? 'R' : 'D';
  const slot = toNum(p.player_slot);
  if (slot !== null) return slot < 128 ? 'R' : 'D';
  const team = toNum(p.team);
  if (team === 0 || team === 1) return team === 0 ? 'R' : 'D';
  return null;
}

function mapGame(g) {
  if (!g || typeof g !== 'object') return null;
  const players = Array.isArray(g.players) ? g.players : [];
  const heroes = players
    .filter((p) => p && toNum(p.hero_id) > 0)
    .map((p) => ({ heroId: toNum(p.hero_id), side: sideOf(p) }));
  const id = g.match_id || g.lobby_id;
  if (id === undefined || id === null || id === '') return null;
  const mid = toNum(g.match_id), gt = toNum(g.game_time), rk = toNum(g.radiant_score), dk = toNum(g.dire_score);
  const mmr = toNum(g.average_mmr), lu = toNum(g.last_update_time);
  return {
    id: String(id),
    matchId: mid && mid > 0 ? mid : null,
    serverSteamId: g.server_steam_id ? String(g.server_steam_id) : null,
    heroes,
    gameTime: gt,
    radiantKills: rk,
    direKills: dk,
    averageMmr: mmr && mmr > 0 ? mmr : null,
    updatedAt: lu && lu > 0 ? lu * 1000 : null,
    source: 'steam-webapi'
  };
}

function mapRealtime(json) {
  const m = (json && json.match) || {};
  const teams = json && Array.isArray(json.teams) ? json.teams : [];
  /* Measured 2026-12-12: realtime stats use team_number 2 (Radiant) and 3 (Dire).
     Older wrappers documented 1/2, so fall back to that, then to array order. */
  const by = (n) => teams.find((t) => t && t.team_number === n);
  let tR, tD;
  if (by(2) && by(3)) { tR = by(2); tD = by(3); }
  else if (by(1) && by(2)) { tR = by(1); tD = by(2); }
  else { tR = teams[0] || {}; tD = teams[1] || {}; }
  const heroes = [];
  for (const [t, side] of [[tR, 'R'], [tD, 'D']]) {
    for (const p of (t.players || [])) {
      if (p && isNum(p.heroid) && p.heroid > 0) heroes.push({ heroId: p.heroid, side });
    }
  }
  const players = [];
  for (const [t, side] of [[tR, 'R'], [tD, 'D']]) {
    for (const p of (t.players || [])) {
      if (!p) continue;
      players.push({
        accountId: isNum(p.accountid) ? p.accountid : null,
        heroId: isNum(p.heroid) ? p.heroid : null,
        side,
        level: isNum(p.level) ? p.level : null,
        kills: isNum(p.kill_count) ? p.kill_count : null,
        deaths: isNum(p.death_count) ? p.death_count : null,
        assists: isNum(p.assists_count) ? p.assists_count : null,
        lastHits: isNum(p.lh_count) ? p.lh_count : null,
        denies: isNum(p.denies_count) ? p.denies_count : null,
        netWorth: isNum(p.net_worth) ? p.net_worth : null,
        items: Array.isArray(p.items) ? p.items : [],
        abilities: Array.isArray(p.abilities) ? p.abilities : []
      });
    }
  }
  return {
    matchId: toNum(m.match_id) || m.match_id || null,
    serverSteamId: m.server_steam_id ? String(m.server_steam_id) : null,
    gameTime: toNum(m.game_time),
    gameState: toNum(m.game_state),
    lobbyType: toNum(m.lobby_type),
    startTimestamp: toNum(m.start_timestamp),
    isPlayerDraft: !!m.is_player_draft,
    picks: Array.isArray(m.picks) ? m.picks : [],
    bans: Array.isArray(m.bans) ? m.bans : [],
    radiantKills: toNum(tR.score),
    direKills: toNum(tD.score),
    netWorth: isNum(tR.net_worth) || isNum(tD.net_worth) ? { radiant: tR.net_worth ?? null, dire: tD.net_worth ?? null } : null,
    heroes,
    players,
    goldGraph: json && json.graph_data && Array.isArray(json.graph_data.graph_gold) ? json.graph_data.graph_gold : null
  };
}

function createSteamProvider(options) {
  const opts = options || {};
  const apiKey = opts.apiKey || '';
  const fetchImpl = opts.fetchImpl || fetch;
  const apiBase = (opts.apiBase || 'https://api.steampowered.com').replace(/\/$/, '');
  const timeoutMs = opts.timeoutMs || 12000;
  const partner = isNum(opts.partner) ? opts.partner : 0;

  async function call(pathname, params) {
    if (!apiKey) {
      throw providerError('PROVIDER_NOT_CONFIGURED', 'STEAM_API_KEY is not set on the server. Configure it as an environment secret; never put it in the frontend.');
    }
    const url = new URL(apiBase + pathname);
    url.searchParams.set('key', apiKey);
    Object.keys(params || {}).forEach((k) => url.searchParams.set(k, String(params[k])));
    let res;
    try {
      res = await fetchImpl(url.toString(), {
        headers: { accept: 'application/json' },
        signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(timeoutMs) : undefined
      });
    } catch (e) {
      if (e && (e.name === 'AbortError' || e.name === 'TimeoutError')) {
        throw providerError('UPSTREAM_TIMEOUT', 'Valve did not answer within ' + Math.round(timeoutMs / 1000) + ' seconds.', { cause: e });
      }
      throw providerError('UPSTREAM_UNREACHABLE', 'Could not reach the Steam Web API: ' + (e && e.message ? e.message : 'network error'), { cause: e });
    }
    if (!res || !res.ok) {
      const status = res ? res.status : 0;
      let text = '';
      try { text = await res.text(); } catch (e) { /* ignore */ }
      throw providerError('UPSTREAM_HTTP', 'Steam Web API returned HTTP ' + status + (text ? ': ' + text.slice(0, 200) : ''), { status });
    }
    let body = null;
    try { body = await res.json(); } catch (e) { throw providerError('UPSTREAM_BAD_JSON', 'Steam Web API did not return JSON.'); }
    return body;
  }

  async function live() {
    const started = Date.now();
    const body = await call('/IDOTA2Match_570/GetTopLiveGame/v1/', { partner });
    /* Verified 2026-12-12: this endpoint returns game_list at the top level (no result wrapper). */
    const list = (body && body.result && Array.isArray(body.result.game_list))
      ? body.result.game_list
      : (body && Array.isArray(body.game_list) ? body.game_list : []);
    const candidates = list.map(mapGame).filter(Boolean);
    return {
      source: 'steam-webapi',
      fetchedAt: Date.now(),
      latencyMs: Date.now() - started,
      warning: 'Verified with a key on 2026-12-12: GetTopLiveGame returned 10 games - 8 four-player event lobbies (only 4 hero ids; GetRealtimeStats also showed 4 players) and 2 tournament games (10 hero ids); 0 ranked All Pick. The list reported delay 900 s; realtime stats advanced 1x but were ~867 s behind the list clock, so treat detail time/kills as delayed. The list\'s game_time and scores are current-ish but 3/10 rows were frozen. No pagination or filters; partner is required.',
      candidates
    };
  }

  async function detail(serverSteamId) {
    if (!serverSteamId) throw providerError('BAD_REQUEST', 'server_steam_id is required.');
    const started = Date.now();
    const body = await call('/IDOTA2MatchStats_570/GetRealtimeStats/v1/', { server_steam_id: String(serverSteamId) });
    if (!body || !Array.isArray(body.teams) || !body.teams.length) {
      throw providerError('UPSTREAM_EMPTY', 'Valve returned no realtime stats for that server id. It may have ended or not be a spectatable game.');
    }
    return {
      source: 'steam-webapi',
      fetchedAt: Date.now(),
      latencyMs: Date.now() - started,
      warning: 'Realtime stats update continuously (clock advanced 16 s in 15 s) but are delayed relative to the match: for one tournament game the top-live clock was 2010 s / 23-18 while realtime showed 1143 s / 12-8, matching the list delay field (900 s). Heroes, K/D/A, net worth, items and abilities are present; no average MMR or player rank. Team numbers are 2 (Radiant) and 3 (Dire). Available only while the game is watchable.',
      snapshot: mapRealtime(body)
    };
  }

  return { name: 'steam-webapi', live, detail };
}

module.exports = { createSteamProvider, mapGame, mapRealtime, sideOf, providerError };
