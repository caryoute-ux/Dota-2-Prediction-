import test from 'node:test';
import assert from 'node:assert/strict';
import server from '../server.js';
import steam from '../providers/steam.js';
const { createServer } = server;
const { providerError } = steam;
const ENV = {
  ALLOWED_ORIGIN: '*',
  CACHE_LIVE_MS: '0',
  CACHE_DETAIL_MS: '0',
  RATE_LIMIT_PER_MIN: '1000',
  STEAM_API_KEY: ''
};

async function withServer(provider, fn, envPatch) {
  const env = Object.assign({}, ENV, envPatch || {});
  const server = createServer({ provider, env });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + server.address().port;
  try { return await fn(base, env); }
  finally { await new Promise((resolve) => server.close(resolve)); }
}

const notConfigured = {
  name: 'stub',
  live: async () => { throw providerError('PROVIDER_NOT_CONFIGURED', 'STEAM_API_KEY is not set on the server.'); },
  detail: async () => { throw providerError('PROVIDER_NOT_CONFIGURED', 'STEAM_API_KEY is not set on the server.'); }
};

test('GET /health reports readiness without leaking the key', async () => {
  await withServer(notConfigured, async (base) => {
    const res = await fetch(base + '/health');
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.equal(body.provider.name, 'stub');
    assert.equal(body.provider.configured, true);
    const text = JSON.stringify(body);
    assert.ok(!text.includes('test-secret'), 'key must never be echoed');
  }, { STEAM_API_KEY: 'test-secret' });
});

test('unconfigured provider answers 503 with a readable error', async () => {
  await withServer(notConfigured, async (base) => {
    const res = await fetch(base + '/api/v1/live');
    assert.equal(res.status, 503);
    const body = await res.json();
    assert.equal(body.code, 'PROVIDER_NOT_CONFIGURED');
    assert.match(body.error, /STEAM_API_KEY/);
    assert.equal(res.headers.get('access-control-allow-origin'), '*');
  });
});

test('live sorts by MMR, filters, and slices to max', async () => {
  const payload = {
    source: 'steam-webapi', fetchedAt: Date.now(), latencyMs: 30,
    warning: 'unverified ranked coverage',
    candidates: [
      { id: 'a', matchId: 1, serverSteamId: '1', heroes: [{ heroId: 1, side: 'R' }], gameTime: 100, radiantKills: 1, direKills: 2, averageMmr: 8000, updatedAt: 1 },
      { id: 'b', matchId: 2, serverSteamId: '2', heroes: [{ heroId: 2, side: 'D' }], gameTime: 200, radiantKills: 3, direKills: 4, averageMmr: 9500, updatedAt: 2 },
      { id: 'c', matchId: 3, serverSteamId: '3', heroes: [], gameTime: null, radiantKills: null, direKills: null, averageMmr: null, updatedAt: null }
    ]
  };
  const provider = { name: 'stub', live: async () => payload, detail: async () => { throw new Error('unused'); } };
  await withServer(provider, async (base) => {
    const res = await fetch(base + '/api/v1/live?max=2&minMmr=8100');
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.candidates.length, 2);
    assert.deepEqual(body.candidates.map((c) => c.id), ['b', 'c'], 'high MMR first, unknown MMR kept');
  });
});

test('a provider answer outside the contract becomes 502, not bad data', async () => {
  const provider = {
    name: 'stub',
    live: async () => ({ source: 'steam-webapi', fetchedAt: Date.now(), candidates: [{ id: 'x' }] }),
    detail: async () => { throw new Error('unused'); }
  };
  await withServer(provider, async (base) => {
    const res = await fetch(base + '/api/v1/live');
    assert.equal(res.status, 502);
    const body = await res.json();
    assert.equal(body.code, 'UPSTREAM_CONTRACT');
  });
});

test('detail validates the server id and serves a snapshot', async () => {
  const provider = {
    name: 'stub',
    live: async () => ({ source: 'steam-webapi', fetchedAt: Date.now(), candidates: [] }),
    detail: async (sid) => ({
      source: 'steam-webapi', fetchedAt: Date.now(), latencyMs: 5,
      snapshot: {
        matchId: 1, serverSteamId: sid, gameTime: 500, radiantKills: 5, direKills: 2,
        netWorth: { radiant: 1, dire: 2 },
        heroes: [{ heroId: 1, side: 'R' }],
        players: []
      }
    })
  };
  await withServer(provider, async (base) => {
    const bad = await fetch(base + '/api/v1/detail/not-a-number');
    assert.equal(bad.status, 400);

    const ok = await fetch(base + '/api/v1/detail/123456');
    assert.equal(ok.status, 200);
    const body = await ok.json();
    assert.equal(body.snapshot.serverSteamId, '123456');
  });
});

test('unknown routes and wrong methods are explicit', async () => {
  await withServer(notConfigured, async (base) => {
    const missing = await fetch(base + '/nope');
    assert.equal(missing.status, 404);
    assert.equal((await missing.json()).code, 'NOT_FOUND');
    const wrong = await fetch(base + '/health', { method: 'POST' });
    assert.equal(wrong.status, 405);
    const pre = await fetch(base + '/health', { method: 'OPTIONS' });
    assert.equal(pre.status, 204);
  });
});

test('rate limiting answers 429 after the configured budget', async () => {
  await withServer(notConfigured, async (base) => {
    assert.equal((await fetch(base + '/health')).status, 200);
    assert.equal((await fetch(base + '/health')).status, 200);
    const third = await fetch(base + '/health');
    assert.equal(third.status, 429);
    assert.equal((await third.json()).code, 'RATE_LIMITED');
  }, { RATE_LIMIT_PER_MIN: '2' });
});

test('provider selection: keyless by default, Steam when a key exists', () => {
  assert.equal(server.providerFromEnv({}).name, 'opendota');
  assert.equal(server.providerFromEnv({ STEAM_API_KEY: 'k' }).name, 'steam-webapi');
  assert.equal(server.providerFromEnv({ STEAM_API_KEY: 'k', LIVE_PROVIDER: 'opendota' }).name, 'opendota');
  assert.equal(server.providerFromEnv({ LIVE_PROVIDER: 'steam' }).name, 'steam-webapi');
});

test('the keyless provider serves live but refuses realtime detail with 501', async () => {
  await withServer(null, async (base) => {
    const res = await fetch(base + '/api/v1/detail/123456');
    assert.equal(res.status, 501);
    const body = await res.json();
    assert.equal(body.code, 'PROVIDER_UNSUPPORTED');
    assert.match(body.error, /Steam Web API key/);
  }, { LIVE_PROVIDER: 'opendota', STEAM_API_KEY: '' });
});

test('the provider comparison is available without credentials', async () => {
  await withServer(notConfigured, async (base) => {
    const res = await fetch(base + '/api/v1/providers');
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.active, 'stub');
    assert.match(body.generated, /^\d{4}-\d{2}-\d{2}$/);
    const ids = body.providers.map((p) => p.id);
    for (const id of ['steam-webapi', 'opendota', 'game-coordinator', 'stratz', 'valve-datafeed', 'third-party-live', 'trackdota', 'dota2ru', 'liquipedia', 'pro-feeds', 'replay']) {
      assert.ok(ids.includes(id), 'missing provider row: ' + id);
    }
    const openDota = body.providers.find((p) => p.id === 'opendota');
    assert.match(openDota.roster, /4\/10/);
    assert.match(openDota.freshness, /Frozen/);
    assert.equal(openDota.realtime, false);
    assert.ok(body.providers.every((p) => typeof p.access === 'string' && p.access.length > 0));
  });
});

