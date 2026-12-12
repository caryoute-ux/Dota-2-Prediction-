'use strict';
/* Keyless fallback provider: OpenDota /live.
   OpenDota mirrors Valve's top-live list, so this provider works without any Steam credentials but
   inherits the list's limits. Measured on 2026-12-12: 95/100 entries were event lobbies
   (lobby_type 12 / game_mode 19), 3 were tournament games, 0 were ranked All Pick; high-MMR rows
   carried 4 hero ids and a frozen game clock. The UI therefore labels this source DIAGNOSTIC and
   never treats it as the ranked Top Player Rank list.

   detail() is intentionally unsupported: OpenDota has no realtime detail endpoint. Adding
   GetRealtimeStats later requires the Steam Web API key. */

const { isNum, providerError } = require('../contract');

function mapLiveGame(g) {
  if (!g || typeof g !== 'object') return null;
  const players = Array.isArray(g.players) ? g.players : [];
  const heroes = players
    .filter((p) => p && isNum(p.hero_id) && p.hero_id > 0)
    .map((p) => ({ heroId: p.hero_id, side: p.team === 0 ? 'R' : p.team === 1 ? 'D' : null }));
  const id = g.match_id && g.match_id > 0 ? g.match_id : g.lobby_id;
  if (id === undefined || id === null || id === '') return null;
  return {
    id: String(id),
    matchId: isNum(g.match_id) && g.match_id > 0 ? g.match_id : null,
    serverSteamId: g.server_steam_id ? String(g.server_steam_id) : null,
    heroes,
    gameTime: isNum(g.game_time) ? g.game_time : null,
    radiantKills: isNum(g.radiant_score) ? g.radiant_score : null,
    direKills: isNum(g.dire_score) ? g.dire_score : null,
    averageMmr: isNum(g.average_mmr) ? g.average_mmr : null,
    updatedAt: isNum(g.last_update_time) && g.last_update_time > 0 ? g.last_update_time * 1000 : null,
    source: 'opendota'
  };
}

function createOpenDotaProvider(options) {
  const opts = options || {};
  const fetchImpl = opts.fetchImpl || fetch;
  const apiBase = (opts.apiBase || 'https://api.opendota.com/api').replace(/\/$/, '');
  const apiKey = opts.apiKey || '';
  const timeoutMs = opts.timeoutMs || 12000;

  async function call(pathname) {
    const url = new URL(apiBase + pathname);
    if (apiKey) url.searchParams.set('api_key', apiKey);
    let res;
    try {
      res = await fetchImpl(url.toString(), {
        headers: { accept: 'application/json' },
        signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(timeoutMs) : undefined
      });
    } catch (e) {
      if (e && (e.name === 'AbortError' || e.name === 'TimeoutError')) {
        throw providerError('UPSTREAM_TIMEOUT', 'OpenDota did not answer within ' + Math.round(timeoutMs / 1000) + ' seconds.', { cause: e });
      }
      throw providerError('UPSTREAM_UNREACHABLE', 'Could not reach OpenDota: ' + (e && e.message ? e.message : 'network error'), { cause: e });
    }
    if (!res || !res.ok) {
      const status = res ? res.status : 0;
      throw providerError('UPSTREAM_HTTP', 'OpenDota returned HTTP ' + status + '.', { status });
    }
    try { return await res.json(); }
    catch (e) { throw providerError('UPSTREAM_BAD_JSON', 'OpenDota did not return JSON.'); }
  }

  async function live() {
    const started = Date.now();
    const body = await call('/live');
    if (!Array.isArray(body)) throw providerError('UPSTREAM_BAD_JSON', 'OpenDota /live did not return a list.');
    return {
      source: 'opendota',
      fetchedAt: Date.now(),
      latencyMs: Date.now() - started,
      warning: 'Keyless fallback. Measured 2026-12-12: OpenDota /live mirrors Valve top-live, carrying event/tournament games instead of ranked All Pick; high-MMR rows carried 4 hero ids and froze. Use it to exercise the pipeline, not to identify a ranked match.',
      candidates: body.map(mapLiveGame).filter(Boolean)
    };
  }

  async function detail() {
    throw providerError('PROVIDER_UNSUPPORTED', 'OpenDota has no realtime detail endpoint. In-game snapshots need the Steam Web API key (GetRealtimeStats), which is not available yet.');
  }

  return { name: 'opendota', live, detail };
}

module.exports = { createOpenDotaProvider, mapLiveGame };
