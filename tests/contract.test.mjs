import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const contract = require(path.join(root, 'backend', 'contract.js'));
const fixturePath = path.join(here, 'fixtures', 'live-replay.json');
const fixture = JSON.parse(fs.readFileSync(fixturePath, 'utf8'));

test('replay fixture is clearly labelled as synthetic', () => {
  assert.equal(fixture.kind, 'replay-fixture');
  assert.equal(fixture.synthetic, true);
  assert.match(fixture.disclaimer, /SYNTHETIC TEST DATA/);
  assert.match(fixture.disclaimer, /not live matches/i);
});

test('every fixture candidate satisfies the API contract', () => {
  const errors = [];
  fixture.candidates.forEach((c, i) => errors.push(...contract.candidateErrors(c, i)));
  assert.deepEqual(errors, []);
  const candidates = fixture.candidates.map((c) => ({
    id: c.id, matchId: c.matchId, serverSteamId: c.serverSteamId, heroes: c.heroes,
    gameTime: c.gameTime, radiantKills: c.radiantKills, direKills: c.direKills,
    averageMmr: c.averageMmr, updatedAt: c.updatedAt
  }));
  const payload = { source: 'steam-webapi', fetchedAt: Date.now(), latencyMs: 12, candidates };
  assert.deepEqual(contract.validateLive(payload), []);
});

test('the contract rejects malformed candidates', () => {
  const bad = [
    { id: 'x', heroes: [{ heroId: 0, side: 'R' }] },
    { id: 'x', heroes: [{ heroId: 1, side: 'X' }] },
    { id: 'x', heroes: Array.from({ length: 11 }, (_, i) => ({ heroId: i + 1, side: null })) },
    { id: 'x', heroes: [], gameTime: 'soon' }
  ];
  bad.forEach((c, i) => {
    const errs = contract.candidateErrors(c, i);
    assert.ok(errs.length > 0, 'candidate ' + i + ' should be rejected');
  });
});

test('the contract rejects a response with the wrong source or missing fetchedAt', () => {
  assert.ok(contract.validateLive({ source: 'replay', fetchedAt: Date.now(), candidates: [] }).length > 0);
  assert.ok(contract.validateLive({ source: 'steam-webapi', candidates: [] }).length > 0);
});

test('detail snapshots are validated', () => {
  const good = {
    fetchedAt: Date.now(),
    snapshot: {
      gameTime: 900, radiantKills: 4, direKills: 2,
      heroes: [{ heroId: 1, side: 'R' }], players: []
    }
  };
  assert.deepEqual(contract.validateDetail(good), []);
  const bad = { fetchedAt: Date.now(), snapshot: { gameTime: 900, heroes: [{ heroId: 1, side: 'X' }], players: [] } };
  assert.ok(contract.validateDetail(bad).length > 0);
});
