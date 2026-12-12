'use strict';
/* Dota Draft Lab API. Small dependency-free HTTP service that keeps the Steam Web API key server-side
   and exposes two read-only endpoints for the GitHub Pages frontend.

   GET /health
   GET /api/v1/live?max=60&minMmr=0
   GET /api/v1/detail/:serverSteamId

   Contract and limits: see backend/API.md. This service never fabricates matches and never returns
   the API key. */

const http = require('node:http');
const { validateLive, validateDetail, isNum } = require('./contract');
const { createSteamProvider } = require('./providers/steam');
const { createOpenDotaProvider } = require('./providers/opendota');
const { GENERATED: PROVIDERS_GENERATED, PROVIDERS } = require('./providers/meta');

/* Convenience for local runs: load backend/.env if present. Existing environment variables win.
   Nothing is printed. Docker continues to use env_file. */
(function loadLocalEnv() {
  try {
    const fs = require('node:fs');
    const path = require('node:path');
    const p = path.join(__dirname, '.env');
    if (!fs.existsSync(p)) return;
    for (const raw of fs.readFileSync(p, 'utf8').split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || line.startsWith('#')) continue;
      const i = line.indexOf('=');
      if (i < 1) continue;
      const k = line.slice(0, i).trim();
      let v = line.slice(i + 1).trim();
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
      if (k && process.env[k] === undefined) process.env[k] = v;
    }
  } catch (e) { /* keep running without .env */ }
})();

const SERVICE = 'dota-draft-lab-api';
const VERSION = '0.1.0';

function numEnv(env, key, fallback) {
  const n = Number(env[key]);
  return isFinite(n) && n >= 0 ? n : fallback;
}

function baseHeaders(env) {
  const origin = env.ALLOWED_ORIGIN && env.ALLOWED_ORIGIN !== '*' ? env.ALLOWED_ORIGIN : '*';
  return {
    'access-control-allow-origin': origin,
    'access-control-allow-methods': 'GET, OPTIONS',
    'access-control-allow-headers': 'accept, content-type',
    'access-control-max-age': '600',
    'cache-control': 'no-store',
    vary: 'Origin'
  };
}

function sendJson(res, status, payload, env) {
  const body = JSON.stringify(payload);
  res.writeHead(status, Object.assign({ 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(body) }, baseHeaders(env)));
  res.end(body);
}

function sendError(res, status, code, message, env) {
  sendJson(res, status, { error: message, code, status }, env);
}

function statusFor(code) {
  switch (code) {
    case 'PROVIDER_NOT_CONFIGURED': return 503;
    case 'PROVIDER_UNSUPPORTED': return 501;
    case 'UPSTREAM_TIMEOUT': return 504;
    case 'UPSTREAM_UNREACHABLE':
    case 'UPSTREAM_HTTP':
    case 'UPSTREAM_BAD_JSON':
    case 'UPSTREAM_EMPTY': return 502;
    case 'BAD_REQUEST': return 400;
    default: return 500;
  }
}

function providerFromEnv(env) {
  const timeoutMs = numEnv(env, 'UPSTREAM_TIMEOUT_MS', 12000);
  const choice = String(env.LIVE_PROVIDER || 'auto').toLowerCase();
  const steam = () => createSteamProvider({
    apiKey: env.STEAM_API_KEY, apiBase: env.STEAM_API_BASE, timeoutMs, partner: 0
  });
  const opendota = () => createOpenDotaProvider({
    apiKey: env.OPENDOTA_API_KEY, apiBase: env.OPENDOTA_API_BASE, timeoutMs
  });
  if (choice === 'steam') return steam();
  if (choice === 'opendota' || choice === 'open-dota') return opendota();
  /* auto: use the Steam provider only when a key is present, otherwise serve the keyless fallback. */
  return env.STEAM_API_KEY ? steam() : opendota();
}

function createApp(options) {
  const opts = options || {};
  const env = opts.env || process.env;
  const provider = opts.provider || providerFromEnv(env);
  const now = opts.now || Date.now;
  const limits = {
    live: numEnv(env, 'CACHE_LIVE_MS', 10000),
    detail: numEnv(env, 'CACHE_DETAIL_MS', 8000),
    rate: numEnv(env, 'RATE_LIMIT_PER_MIN', 120)
  };
  const cache = new Map();
  const hits = new Map();

  function allowed(req) {
    if (!limits.rate) return true;
    const ip = (req.socket && req.socket.remoteAddress) || 'unknown';
    const t = now();
    let rec = hits.get(ip);
    if (!rec || t >= rec.reset) { rec = { count: 0, reset: t + 60000 }; hits.set(ip, rec); }
    rec.count += 1;
    return rec.count <= limits.rate;
  }

  function cached(key, maxAgeMs) {
    const rec = cache.get(key);
    if (!rec) return null;
    const age = now() - rec.at;
    return age <= maxAgeMs ? Object.assign({ cacheAgeMs: age }, rec.payload) : null;
  }

  function sortedFiltered(payload, max, minMmr) {
    let list = payload.candidates.slice();
    if (minMmr > 0) list = list.filter((c) => !(isNum(c.averageMmr) && c.averageMmr > 0) || c.averageMmr >= minMmr);
    list.sort((a, b) => (b.averageMmr || 0) - (a.averageMmr || 0) || (b.updatedAt || 0) - (a.updatedAt || 0));
    if (max > 0) list = list.slice(0, max);
    return Object.assign({}, payload, { candidates: list });
  }

  return async function handler(req, res) {
    const method = req.method || 'GET';
    if (method === 'OPTIONS') {
      res.writeHead(204, baseHeaders(env));
      res.end();
      return;
    }
    if (method !== 'GET') {
      sendError(res, 405, 'METHOD_NOT_ALLOWED', 'Only GET is supported.', env);
      return;
    }
    if (!allowed(req)) {
      res.setHeader('retry-after', '10');
      sendError(res, 429, 'RATE_LIMITED', 'Too many requests from this address. Wait a few seconds.', env);
      return;
    }

    let url;
    try { url = new URL(req.url || '/', 'http://localhost'); } catch (e) {
      sendError(res, 400, 'BAD_REQUEST', 'Malformed URL.', env);
      return;
    }
    const pathname = url.pathname.replace(/\/+$/, '') || '/';

    try {
      if (pathname === '/health') {
        sendJson(res, 200, {
          ok: true,
          service: SERVICE,
          version: VERSION,
          now: now(),
          provider: {
            name: provider.name,
            configured: provider.name === 'opendota' ? true : !!env.STEAM_API_KEY,
            steamKeyPresent: !!env.STEAM_API_KEY,
            choice: String(env.LIVE_PROVIDER || 'auto').toLowerCase()
          },
          limits
        }, env);
        return;
      }

      if (pathname === '/api/v1/providers') {
        sendJson(res, 200, {
          generated: PROVIDERS_GENERATED,
          active: provider.name,
          activeConfigured: provider.name === 'opendota' ? true : !!env.STEAM_API_KEY,
          providers: PROVIDERS
        }, env);
        return;
      }

      if (pathname === '/api/v1/live') {
        const max = Math.max(1, Math.min(100, Number(url.searchParams.get('max')) || 60));
        const minMmr = Math.max(0, Number(url.searchParams.get('minMmr')) || 0);
        const key = 'live:' + max + ':' + minMmr;
        const hit = cached(key, limits.live);
        if (hit) { sendJson(res, 200, hit, env); return; }
        const payload = await provider.live();
        const errors = validateLive(payload);
        if (errors.length) {
          sendError(res, 502, 'UPSTREAM_CONTRACT', 'The provider answer did not match the API contract: ' + errors.slice(0, 3).join('; '), env);
          return;
        }
        const out = sortedFiltered(payload, max, minMmr);
        cache.set(key, { at: now(), payload: out });
        sendJson(res, 200, out, env);
        return;
      }

      const detailMatch = /^\/api\/v1\/detail\/([^/]+)$/.exec(pathname);
      if (detailMatch) {
        const sid = decodeURIComponent(detailMatch[1]);
        if (!/^\d{1,20}$/.test(sid)) { sendError(res, 400, 'BAD_REQUEST', 'serverSteamId must be a numeric server id.', env); return; }
        const key = 'detail:' + sid;
        const hit = cached(key, limits.detail);
        if (hit) { sendJson(res, 200, hit, env); return; }
        const payload = await provider.detail(sid);
        const errors = validateDetail(payload);
        if (errors.length) {
          sendError(res, 502, 'UPSTREAM_CONTRACT', 'The provider answer did not match the API contract: ' + errors.slice(0, 3).join('; '), env);
          return;
        }
        cache.set(key, { at: now(), payload });
        sendJson(res, 200, payload, env);
        return;
      }

      sendError(res, 404, 'NOT_FOUND', 'Unknown route. See backend/API.md.', env);
    } catch (err) {
      const code = (err && err.code) || 'INTERNAL';
      const status = statusFor(code);
      if (status >= 500 && code !== 'PROVIDER_NOT_CONFIGURED' && code !== 'PROVIDER_UNSUPPORTED') console.error('[' + code + ']', err && err.message ? err.message : err);
      sendError(res, status, code, (err && err.message) || 'Unexpected server error.', env);
    }
  };
}

function createServer(options) {
  return http.createServer(createApp(options));
}

if (require.main === module) {
  const env = process.env;
  const port = Number(env.PORT) || 8787;
  const host = env.HOST || '0.0.0.0';
  const server = createServer({ env });
  server.listen(port, host, () => {
    console.log(SERVICE + ' ' + VERSION + ' listening on ' + host + ':' + port);
    if (!env.STEAM_API_KEY) console.warn('STEAM_API_KEY is not set: /api/v1/live and /api/v1/detail will answer 503.');
  });
  const stop = () => server.close(() => process.exit(0));
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

module.exports = { createApp, createServer, providerFromEnv, SERVICE, VERSION };