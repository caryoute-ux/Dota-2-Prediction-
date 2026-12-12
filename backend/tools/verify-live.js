'use strict';
/* Phase 2 verification: measure what Valve's live endpoints actually return, without printing the key.
   Reads STEAM_API_KEY from the environment, or backend/.env when the variable is absent.
   Usage:
     node backend/tools/verify-live.js [--wait 60] [--partner 0]
   Output is a summary you can paste into the chat. It never contains the API key. */

const apiBase = 'https://api.steampowered.com';
const args = process.argv.slice(2);
function arg(name, fallback) {
  const i = args.indexOf('--' + name);
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : fallback;
}
function readKey() {
  if (process.env.STEAM_API_KEY) return process.env.STEAM_API_KEY.trim();
  try {
    const fs = require('node:fs');
    const path = require('node:path');
    const p = path.join(__dirname, '..', '.env');
    if (!fs.existsSync(p)) return '';
    const m = /^STEAM_API_KEY=(.*)$/m.exec(fs.readFileSync(p, 'utf8'));
    return m ? m[1].trim() : '';
  } catch (e) { return ''; }
}
const key = readKey();
const waitMs = Math.max(0, Math.min(600, Number(arg('wait', process.env.WAIT_SECONDS || 0)))) * 1000;
const partner = Math.max(0, Math.min(3, Number(arg('partner', '0')) || 0));

if (!key) {
  console.error('STEAM_API_KEY is not set. Get a free key at https://steamcommunity.com/dev/apikey and set it in the environment.');
  process.exit(2);
}

async function call(pathname, params) {
  const url = new URL(apiBase + pathname);
  url.searchParams.set('key', key);
  for (const [k, v] of Object.entries(params || {})) url.searchParams.set(k, String(v));
  const started = Date.now();
  let res;
  try {
    res = await fetch(url.toString(), { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(25000) });
  } catch (e) {
    throw new Error('network error calling ' + pathname + ': ' + (e && e.message ? e.message : e));
  }
  if (res.status === 401 || res.status === 403) {
    throw new Error('Steam rejected the key (HTTP ' + res.status + '). Use a valid Web API key; GetTopLiveGame is not public.');
  }
  if (!res.ok) throw new Error(pathname + ' returned HTTP ' + res.status);
  return { json: await res.json(), ms: Date.now() - started };
}

function histogram(values, label) {
  const counts = {};
  for (const v of values) counts[v] = (counts[v] || 0) + 1;
  return Object.keys(counts).sort((a, b) => counts[b] - counts[a]).map((k) => label + ' ' + k + ': ' + counts[k]);
}

function summarize(list) {
  const games = Array.isArray(list) ? list : [];
  const heroesPer = games.map((g) => (Array.isArray(g.players) ? g.players.filter((p) => p && p.hero_id > 0).length : 0));
  const rank = (n) => heroesPer.filter((x) => x === n).length;
  const mmr = games.map((g) => g.average_mmr).filter((x) => typeof x === 'number' && x > 0).sort((a, b) => a - b);
  const median = mmr.length ? (mmr.length % 2 ? mmr[(mmr.length - 1) / 2] : Math.round((mmr[mmr.length / 2 - 1] + mmr[mmr.length / 2]) / 2)) : null;
  return {
    games: games.length,
    heroesPerGame: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => n + ': ' + rank(n)).join(', '),
    gamesWithTenHeroes: rank(10),
    rankedLobby7: games.filter((g) => g.lobby_type === 7).length,
    allPickMode22: games.filter((g) => g.game_mode === 22).length,
    rankedAllPick: games.filter((g) => g.lobby_type === 7 && g.game_mode === 22).length,
    lobbyTypes: histogram(games.map((g) => g.lobby_type), 'lobby'),
    gameModes: histogram(games.map((g) => g.game_mode), 'mode'),
    averageMmr: mmr.length ? { min: mmr[0], median, max: mmr[mmr.length - 1] } : null,
    withServerSteamId: games.filter((g) => g.server_steam_id).length,
    withMatchId: games.filter((g) => g.match_id && g.match_id > 0).length
  };
}

function keyOf(g) {
  return String(g.match_id && g.match_id > 0 ? 'm' + g.match_id : 'l' + g.lobby_id);
}

function compare(a, b) {
  const mapA = new Map(a.map((g) => [keyOf(g), g]));
  const common = [];
  let clockAdvanced = 0;
  let scoreChanged = 0;
  let luAdvanced = 0;
  for (const g of b) {
    const prev = mapA.get(keyOf(g));
    if (!prev) continue;
    const dGt = typeof prev.game_time === 'number' && typeof g.game_time === 'number' ? g.game_time - prev.game_time : null;
    const dLu = typeof prev.last_update_time === 'number' && typeof g.last_update_time === 'number' ? g.last_update_time - prev.last_update_time : null;
    if (dGt !== null && dGt > 0) clockAdvanced++;
    if (dLu !== null && dLu > 0) luAdvanced++;
    if (prev.radiant_score !== g.radiant_score || prev.dire_score !== g.dire_score) scoreChanged++;
    common.push({ prev, now: g, dGt, dLu });
  }
  return { common: common.length, clockAdvanced, luAdvanced, scoreChanged, samples: common.slice(0, 5).map((x) => ({
    match: keyOf(x.now),
    gameTime: (x.prev.game_time || 0) + ' -> ' + (x.now.game_time || 0) + ' (delta ' + x.dGt + ')',
    lastUpdate: x.prev.last_update_time + ' -> ' + x.now.last_update_time + ' (delta ' + x.dLu + ')',
    score: x.prev.radiant_score + '-' + x.prev.dire_score + ' -> ' + x.now.radiant_score + '-' + x.now.dire_score,
    heroes: (x.prev.players || []).filter((p) => p.hero_id > 0).length + ' -> ' + (x.now.players || []).filter((p) => p.hero_id > 0).length
  })) };
}

async function detailFor(games) {
  const pick = games
    .filter((g) => Array.isArray(g.players) && g.players.filter((p) => p.hero_id > 0).length === 10 && g.server_steam_id)
    .sort((a, b) => (b.average_mmr || 0) - (a.average_mmr || 0))[0]
    || games.filter((g) => g.server_steam_id).sort((a, b) => (b.average_mmr || 0) - (a.average_mmr || 0))[0];
  if (!pick) return { note: 'no game with a server_steam_id to query' };
  const out = { serverSteamId: String(pick.server_steam_id), gameTimeFromList: pick.game_time || null, averageMmr: pick.average_mmr || null };
  try {
    const { json, ms } = await call('/IDOTA2MatchStats_570/GetRealtimeStats/v1/', { server_steam_id: pick.server_steam_id });
    out.latencyMs = ms;
    out.teamsReturned = Array.isArray(json.teams) ? json.teams.length : 0;
    out.match = json.match ? { matchId: json.match.match_id, gameTime: json.match.game_time, gameState: json.match.game_state, lobbyType: json.match.lobby_type } : null;
    out.teams = (json.teams || []).map((t) => ({
      team: t.team_number,
      score: t.score,
      netWorth: t.net_worth,
      players: (t.players || []).length,
      heroes: (t.players || []).filter((p) => p && p.heroid > 0).length,
      firstPlayerKeys: t.players && t.players[0] ? Object.keys(t.players[0]).slice(0, 12) : []
    }));
    out.heroIds = (json.teams || []).flatMap((t) => (t.players || []).map((p) => p.heroid)).filter((h) => h > 0);
  } catch (e) {
    out.error = e.message;
  }
  return out;
}

(async () => {
  const first = await call('/IDOTA2Match_570/GetTopLiveGame/v1/', { partner });
  const a = (first.json.result && first.json.result.game_list) || first.json.game_list || [];
  const report = {
    partner,
    responseMs: first.ms,
    firstPoll: summarize(a)
  };
  let b = a;
  if (waitMs) {
    console.log('Waiting ' + Math.round(waitMs / 1000) + ' s for the second poll...');
    await new Promise((r) => setTimeout(r, waitMs));
    const second = await call('/IDOTA2Match_570/GetTopLiveGame/v1/', { partner });
    b = (second.json.result && second.json.result.game_list) || second.json.game_list || [];
    report.secondPoll = summarize(b);
    report.betweenPolls = compare(a, b);
  }
  report.realtimeStats = await detailFor(b);
  report.verdict = {
    rankedAllPickVisibleInTopLive: report.secondPoll ? report.secondPoll.rankedAllPick : report.firstPoll.rankedAllPick,
    gamesWithTenHeroes: report.secondPoll ? report.secondPoll.gamesWithTenHeroes : report.firstPoll.gamesWithTenHeroes,
    clockAdvancedBetweenPolls: report.betweenPolls ? report.betweenPolls.clockAdvanced : null,
    lastUpdateTimeAdvanced: report.betweenPolls ? report.betweenPolls.luAdvanced : null
  };
  console.log(JSON.stringify(report, null, 2));
})().catch((e) => {
  console.error('Verification failed: ' + e.message);
  process.exit(1);
});

