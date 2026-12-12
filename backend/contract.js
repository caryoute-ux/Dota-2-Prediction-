'use strict';
/* Shared contract for the Live Match Finder backend. The frontend and the tests use the same shapes.
   Nothing in this file talks to the network. */

const MAX_HEROES = 10;

function isNum(v) { return typeof v === 'number' && isFinite(v); }

function providerError(code, message, extra) {
  const e = new Error(message);
  e.code = code;
  if (extra) Object.assign(e, extra);
  return e;
}

function candidateErrors(c, i) {
  const at = i === undefined ? '' : 'candidates[' + i + '].';
  const errs = [];
  if (!c || typeof c !== 'object') { errs.push(at + 'not an object'); return errs; }
  if (typeof c.id !== 'string' && typeof c.id !== 'number') errs.push(at + 'id is required');
  if (c.matchId !== null && c.matchId !== undefined && typeof c.matchId !== 'string' && typeof c.matchId !== 'number') errs.push(at + 'matchId must be a string, number or null');
  if (c.serverSteamId !== null && c.serverSteamId !== undefined && typeof c.serverSteamId !== 'string') errs.push(at + 'serverSteamId must be a string or null');
  if (!Array.isArray(c.heroes)) errs.push(at + 'heroes must be an array');
  else {
    if (c.heroes.length > MAX_HEROES) errs.push(at + 'heroes has more than 10 entries');
    c.heroes.forEach((h, j) => {
      const p = at + 'heroes[' + j + '].';
      if (!h || typeof h !== 'object') { errs.push(p + 'not an object'); return; }
      if (!isNum(h.heroId) || h.heroId <= 0) errs.push(p + 'heroId must be a positive number');
      if (h.side !== null && h.side !== undefined && h.side !== 'R' && h.side !== 'D') errs.push(p + "side must be 'R', 'D' or null");
    });
  }
  for (const k of ['gameTime', 'radiantKills', 'direKills', 'averageMmr', 'updatedAt']) {
    if (c[k] !== null && c[k] !== undefined && !isNum(c[k])) errs.push(at + k + ' must be a number or null');
  }
  return errs;
}

function validateLive(payload) {
  const errs = [];
  if (!payload || typeof payload !== 'object') return ['response is not an object'];
  if (payload.source !== 'steam-webapi' && payload.source !== 'opendota') errs.push("source must be 'steam-webapi' or 'opendota'");
  if (!isNum(payload.fetchedAt)) errs.push('fetchedAt must be epoch milliseconds');
  if (payload.latencyMs !== null && payload.latencyMs !== undefined && !isNum(payload.latencyMs)) errs.push('latencyMs must be a number or null');
  if (!Array.isArray(payload.candidates)) errs.push('candidates must be an array');
  else payload.candidates.forEach((c, i) => { errs.push(...candidateErrors(c, i)); });
  if (payload.warning !== undefined && typeof payload.warning !== 'string') errs.push('warning must be a string');
  return errs;
}

function validateDetail(payload) {
  const errs = [];
  if (!payload || typeof payload !== 'object') return ['response is not an object'];
  if (!isNum(payload.fetchedAt)) errs.push('fetchedAt must be epoch milliseconds');
  const s = payload.snapshot;
  if (!s || typeof s !== 'object') return errs.concat('snapshot is required');
  for (const k of ['gameTime', 'radiantKills', 'direKills']) {
    if (s[k] !== null && s[k] !== undefined && !isNum(s[k])) errs.push('snapshot.' + k + ' must be a number or null');
  }
  if (!Array.isArray(s.heroes)) errs.push('snapshot.heroes must be an array');
  else s.heroes.forEach((h, i) => {
    if (!h || !isNum(h.heroId) || h.heroId <= 0) errs.push('snapshot.heroes[' + i + '].heroId must be a positive number');
    if (h.side !== 'R' && h.side !== 'D') errs.push("snapshot.heroes[" + i + "].side must be 'R' or 'D'");
  });
  if (!Array.isArray(s.players)) errs.push('snapshot.players must be an array');
  return errs;
}

module.exports = { MAX_HEROES, isNum, providerError, candidateErrors, validateLive, validateDetail };
