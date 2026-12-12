import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');

function loadCore() {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const scripts = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  const src = scripts.find((s) => s.includes('const Core='));
  assert.ok(src, 'core script found in index.html');
  const context = { module: { exports: {} }, console };
  vm.createContext(context);
  vm.runInContext(src, context, { filename: 'core.js' });
  return context.module.exports;
}

function loadHeroTemplates() {
  const src = fs.readFileSync(path.join(root, 'hero-templates.js'), 'utf8');
  const context = {};
  vm.createContext(context);
  vm.runInContext(src, context, { filename: 'hero-templates.js' });
  return context.HERO_TPL;
}

const Core = loadCore();
const HERO_TPL = loadHeroTemplates();

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function shuffle(a, r) {
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

function syntheticTrainingSet() {
  const ids = Array.from({ length: 24 }, (_, i) => i + 1);
  const heroes = ids.map((id) => ({ id, name: 'Hero ' + id }));
  const rnd = mulberry32(1234);
  const now = Math.floor(Date.now() / 1000);
  const matches = [];
  for (let n = 0; n < 420; n++) {
    const pool = shuffle(ids.slice(), rnd);
    const r = pool.slice(0, 5);
    const d = pool.slice(5, 10);
    const edge = r.reduce((s, id) => s + (id % 5), 0) - d.reduce((s, id) => s + (id % 5), 0);
    const w = rnd() < 1 / (1 + Math.exp(-edge / 3)) ? 1 : 0;
    matches.push({
      i: n, t: now - n * 900, u: 2100 + Math.round(rnd() * 900), b: Math.floor(rnd() * 6),
      w, r, d, k: Math.max(5, 40 + Math.round(rnd() * 40) + edge * 2), c: 111
    });
  }
  return { heroes, matches };
}

test('training and prediction produce a usable, finite forecast', () => {
  const { heroes, matches } = syntheticTrainingSet();
  const model = Core.train(heroes, matches, {
    now: Math.floor(Date.now() / 1000), patchTs: 0, halfLife: 21, prePatchW: 0.35, line: 80
  });
  assert.ok(model, 'model trained');
  assert.equal(model.H, heroes.length);
  assert.ok(model.win && model.dur && model.kill, 'win, duration and kill models exist');

  const pr = Core.predict(model, [1, 2, 3, 4, 5], [6, 7, 8, 9, 10], { band: 'auto', fb: null, line: 80, stz: null });
  assert.ok(pr.p > 0 && pr.p < 1, 'win probability in (0,1)');
  assert.ok(isFinite(pr.mu) && pr.mu > 0, 'kill mean is finite');
  assert.ok(isFinite(pr.over) && isFinite(pr.under) && isFinite(pr.push), 'over/under/push finite');
  assert.ok(Math.abs(pr.over + pr.under + pr.push - 1) < 1e-6, 'kill probabilities add up');
  const mass = pr.pmf.reduce((s, v) => s + v, 0);
  assert.ok(Math.abs(mass - 1) < 1e-6, 'kill pmf sums to one');
  assert.equal(pr.picks, 10);
  assert.ok(pr.mmr.length === 6);
});

test('distribution helpers are monotone and consistent', () => {
  const mu = 72, size = 40;
  const cdf = [];
  for (let x = 40; x <= 120; x += 10) cdf.push(Core.nbCdf(x, mu, size));
  for (let i = 1; i < cdf.length; i++) assert.ok(cdf[i] >= cdf[i - 1], 'cdf is monotone');
  const pmf = Core.nbPmf(170, mu, size);
  let mass = 0; for (const v of pmf) mass += v;
  assert.ok(Math.abs(mass - 1) < 1e-6, 'negative-binomial pmf sums to one');
  assert.ok(Core.poisCdf(120, mu) > Core.poisCdf(40, mu));
});

test('hero overlap scores a perfect match as 1 and a wrong roster lower', () => {
  const obs = {
    heroes: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
    sides: { R: [1, 2, 3, 4, 5], D: [6, 7, 8, 9, 10] },
    gameTime: 1500, radiantKills: 20, direKills: 15
  };
  const exact = { heroes: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], gameTime: 1500, radiantKills: 20, direKills: 15 };
  const s = Core.match.scoreCandidate(obs, exact, { maxTimeDelta: 600 });
  assert.ok(Math.abs(s.hero - 1) < 1e-9, 'hero score 1');
  assert.ok(Math.abs(s.time - 1) < 1e-9, 'time score 1');
  assert.ok(Math.abs(s.kill - 1) < 1e-9, 'kill score 1');
  assert.ok(Math.abs(s.score - 1) < 1e-9, 'combined score 1');
  assert.ok(Math.abs(s.weights.hero + s.weights.time + s.weights.kill - 1) < 1e-9, 'weights add up');

  const wrong = { heroes: [1, 2, 3, 4, 11, 6, 7, 8, 9, 12], gameTime: 1500, radiantKills: 20, direKills: 15 };
  const w = Core.match.scoreCandidate(obs, wrong, { maxTimeDelta: 600 });
  assert.ok(w.hero < 0.9 && w.hero > 0.6, 'partial overlap scores between 0.6 and 0.9');
  assert.ok(w.score < s.score);
});

test('side-aware roster matching counts only same-side heroes', () => {
  const obs = { heroes: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], sides: { R: [1, 2, 3, 4, 5], D: [6, 7, 8, 9, 10] } };
  const same = { heroes: obs.heroes.map((id, i) => ({ heroId: id, side: i < 5 ? 'R' : 'D' })) };
  const swapped = { heroes: obs.heroes.map((id, i) => ({ heroId: id, side: i < 5 ? 'D' : 'R' })) };
  const a = Core.match.scoreCandidate(obs, same, {});
  const b = Core.match.scoreCandidate(obs, swapped, {});
  assert.equal(a.parts.matched, 10, 'side-aware matched heroes');
  assert.equal(a.rankHero, 10);
  assert.equal(a.parts.order, 'same sides');
  assert.equal(b.parts.matched, 0, 'swapped sides match no side-specific picks');
  assert.equal(b.rankHero, 0);
  assert.equal(b.parts.overlapAll, 10, 'set overlap still reports 10');
  assert.equal(b.parts.order, 'swapped sides');
  assert.equal(b.parts.overlap, 0, 'side-aware overlap is zero when everything is swapped');
});

test('game-time gap filters and missing observations renormalise', () => {
  const obs = { heroes: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], gameTime: 1500, radiantKills: 20, direKills: 15 };
  const far = { heroes: obs.heroes.slice(), gameTime: 2400 };
  const s = Core.match.scoreCandidate(obs, far, { maxTimeDelta: 600 });
  assert.equal(s.filtered, 'time');

  const noKills = { heroes: obs.heroes.slice(), gameTime: 1500 };
  const pr = Core.match.scoreCandidate({ heroes: obs.heroes.slice(), gameTime: 1500 }, noKills, { maxTimeDelta: 600 });
  assert.equal(pr.kill, null);
  assert.ok(Math.abs(pr.weights.hero + pr.weights.time + pr.weights.kill - 1) < 1e-9);
  assert.ok(pr.weights.hero > 0.7, 'hero weight grows when kills are unknown');
});

test('absolute game-time range filters, and unknown times are excluded', () => {
  const obs = { heroes: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], timeFrom: 0, timeTo: 600 };
  const inside = Core.match.scoreCandidate(obs, { heroes: obs.heroes.slice(), gameTime: 0 }, {});
  assert.equal(inside.filtered, undefined);
  assert.equal(inside.time, 1);
  const inside2 = Core.match.scoreCandidate(obs, { heroes: obs.heroes.slice(), gameTime: 600 }, {});
  assert.equal(inside2.filtered, undefined, 'range is inclusive');
  const outside = Core.match.scoreCandidate(obs, { heroes: obs.heroes.slice(), gameTime: 601 }, {});
  assert.equal(outside.filtered, 'time');
  const unknown = Core.match.scoreCandidate(obs, { heroes: obs.heroes.slice(), gameTime: null }, {});
  assert.equal(unknown.filtered, 'timeUnknown');
});

test('rarity ranks the least-picked hero first and unknowns last', () => {
  const counts = { 1: 100, 2: 5, 3: 50 };
  const rows = Core.match.rarityRank([1, 2, 3, 4], counts);
  assert.deepEqual(Array.from(rows.map((r) => r.id)), [2, 3, 1, 4]);
  assert.equal(rows[0].count, 5);
  assert.equal(rows[3].count, null);
});

test('ranking filters by rarest hero and MMR, and flags ambiguity', () => {
  const obs = {
    heroes: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], sides: { R: [1, 2, 3, 4, 5], D: [6, 7, 8, 9, 10] },
    gameTime: 1500, radiantKills: 20, direKills: 15
  };
  const base = { gameTime: 1500, radiantKills: 20, direKills: 15, averageMmr: 9000 };
  const a = Object.assign({ id: 'a', heroes: obs.heroes.slice() }, base);
  const b = Object.assign({ id: 'b', heroes: obs.heroes.slice() }, base);
  const noRare = Object.assign({ id: 'c', heroes: [11, 12, 13, 14, 15, 16, 17, 18, 19, 20] }, base);
  const lowMmr = Object.assign({ id: 'd', heroes: obs.heroes.slice() }, base, { averageMmr: 3000 });

  const r = Core.match.rankCandidates(obs, [a, b, noRare, lowMmr], {
    maxTimeDelta: 600, requireRarest: true, rarestId: 1, minMmr: 7000
  });
  assert.equal(r.items.length, 2, 'only the two full matches survive');
  assert.equal(r.label, 'partial', 'candidates without side data are partial, never full');
  assert.equal(r.ambiguous, true, 'identical match counts are ambiguous');
  assert.ok(r.margin === 0);
  assert.deepEqual(Object.assign({}, r.drop), { time: 0, timeUnknown: 0, rarest: 1, mmr: 1, incomplete: 0, noHero: 0 });

  const onlyOne = Core.match.rankCandidates(obs, [a], { maxTimeDelta: 600, requireRarest: true, rarestId: 1 });
  assert.equal(onlyOne.ambiguous, false);
  assert.equal(onlyOne.label, 'partial');

  const sided = { id: 'sided', heroes: obs.heroes.map((id, i) => ({ heroId: id, side: i < 5 ? 'R' : 'D' })), gameTime: 1500, radiantKills: 20, direKills: 15 };
  const full = Core.match.rankCandidates(obs, [sided], { maxTimeDelta: 600 });
  assert.equal(full.label, 'full');
  assert.equal(full.best.parts.matched, 10);

  const partial = { heroes: [1, 2, 3, 4], gameTime: 1500, radiantKills: 20, direKills: 15 };
  const p = Core.match.rankCandidates({ heroes: [1, 2, 3, 4], gameTime: 1500 }, [partial], { maxTimeDelta: 600 });
  assert.equal(p.label, 'partial', 'fewer than ten heroes is never a full match');
});

test('any side-matching hero qualifies, and the count drives ranking', () => {
  const obs = { heroes: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], sides: { R: [1, 2, 3, 4, 5], D: [6, 7, 8, 9, 10] }, gameTime: 300 };
  const one = { id: 'one', heroes: [{ heroId: 1, side: 'R' }], gameTime: 300 };
  const two = { id: 'two', heroes: [{ heroId: 1, side: 'R' }, { heroId: 6, side: 'D' }], gameTime: 300 };
  const none = { id: 'none', heroes: [{ heroId: 11, side: 'R' }], gameTime: 300 };
  const r = Core.match.rankCandidates(obs, [one, two, none], { maxTimeDelta: 600, minHeroMatches: 1 });
  assert.equal(r.items.length, 2, 'one-hit and two-hit candidates are shown');
  assert.equal(r.best.cand.id, 'two');
  assert.equal(r.best.rankHero, 2);
  assert.equal(r.items[1].rankHero, 1);
  assert.equal(r.drop.noHero, 1);
  assert.equal(r.excluded[0].reason, 'noHero');
});

test('a full-roster filter excludes candidates with fewer than ten heroes', () => {
  const obs = { heroes: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], gameTime: 1450, radiantKills: 18, direKills: 12 };
  const four = { id: 'four', heroes: [1, 2, 3, 4], gameTime: 1450, radiantKills: 18, direKills: 12, averageMmr: 9000 };
  const full = { id: 'full', heroes: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], gameTime: 1450, radiantKills: 18, direKills: 12, averageMmr: 9000 };
  const off = Core.match.rankCandidates(obs, [four, full], { maxTimeDelta: 600 });
  assert.equal(off.items.length, 2, 'incomplete rosters are allowed when the filter is off');
  const on = Core.match.rankCandidates(obs, [four, full], { maxTimeDelta: 600, requireFullRoster: true });
  assert.equal(on.items.length, 1);
  assert.equal(on.drop.incomplete, 1);
  assert.equal(on.excluded[0].reason, 'incomplete');
  assert.equal(on.excluded[0].count, 4);
});

test('fingerprints: identity scores 1, different heroes score lower, ranking picks the right hero', () => {
  const t1 = HERO_TPL.heroes['1'].t;
  assert.equal(Core.vision.hamming16(t1[0], t1[0]), 0);
  assert.equal(Core.vision.fpScore(t1[0], t1[0]), 1);
  assert.ok(Core.vision.hamming16(t1[0], HERO_TPL.heroes['2'].t[0]) > 8);

  const ranked = Core.vision.rankFp(HERO_TPL.heroes['5'].t[1], HERO_TPL.heroes, 5);
  assert.equal(ranked[0].id, 5, 'wide fingerprint ranks its own hero first');
  assert.ok(ranked[0].score > 0.99);

  const flipped = t1[0].slice(0, 15) + ((parseInt(t1[0][15], 16) ^ 1).toString(16)) + t1[0].slice(16);
  const near = Core.vision.fpScore(flipped, t1[0]);
  assert.ok(near < 1 && near > 0.9, 'one-bit damage keeps the score high');
  assert.equal(Core.vision.rankFp(flipped, { 1: HERO_TPL.heroes['1'] }, 1)[0].id, 1);
});

test('insights run on the same matches', () => {
  const { heroes, matches } = syntheticTrainingSet();
  const model = Core.train(heroes, matches, { now: Math.floor(Date.now() / 1000), patchTs: 0, halfLife: 21, prePatchW: 0.35, line: 80 });
  const I = Core.insights(heroes, matches, model, { group: 'all', line: 80, since: 0 });
  assert.ok(I.games > 0);
  assert.equal(I.heroes.length, heroes.length);
  assert.ok(I.meanK >= 0);
});
