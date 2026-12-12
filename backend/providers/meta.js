'use strict';
/* Provider comparison metadata. Kept in one place so the API and documentation agree.
   "implemented" means code exists in this repo, not that access is available. */

const GENERATED = '2026-12-12';

const PROVIDERS = [
  {
    id: 'steam-webapi',
    label: 'Valve Steam Web API',
    implemented: true,
    access: 'Steam Web API key (verified working 2026-12-12)',
    roster: 'Top-live: 2/10 games had ten hero ids (tournament); 8/10 were four-player event lobbies with 4 ids, confirmed by GetRealtimeStats; 0 ranked All Pick',
    freshness: 'Realtime clock advanced 16 s in 15 s but was ~867 s behind the top-live clock, consistent with delay 900 s; top-live last_update advanced on 7/10 rows, 3 frozen',
    mmr: 'average_mmr 7,889-8,902 on event rows, 0 on tournament rows; realtime players have no MMR or rank',
    update: 'Top-live ~100 s buckets; realtime updates 1x but is broadcast-delayed',
    realtime: true,
    notes: 'Verified capabilities: match IDs, server ids, ten heroes and K/D/A/net worth/items/abilities for ten-hero games. Not ranked public matchmaking and not the client Top Player Rank list. In an end-to-end test the ten-hero game was matched 10/10 (score 1.00, strong) and confirmed. Partner is required; no pagination or filters.'
  },
  {
    id: 'opendota',
    label: 'OpenDota /live (keyless)',
    implemented: true,
    access: 'None (optional OpenDota key only raises rate limits)',
    roster: '4/10 hero ids on 94% of rows on 2026-12-12; 10/10 only on 4 tournament rows out of 100',
    freshness: 'Frozen: across two polls 12 s apart, 0/100 game clocks and 0/100 last_update_time values advanced',
    mmr: 'average_mmr on most rows',
    update: 'Polled on the frontend; content was static for hours in testing',
    realtime: false,
    notes: 'Mirrors Valve top-live (partners 1/2 in the OpenDota source). Whether Valve partner 0 matches the client ranked list is untested without a key. Rows are filtered out by the complete-roster rule.'
  },
  {
    id: 'game-coordinator',
    label: 'Dota 2 Game Coordinator (client Watch list)',
    implemented: false,
    access: 'Steam account login plus the unofficial GC protocol',
    roster: '10/10 (this is the list the client shows)',
    freshness: 'Seconds',
    mmr: 'Via matchmaking metadata',
    update: 'Continuous',
    realtime: true,
    notes: 'Excluded by project policy: no Steam automation or GC access.'
  },
  {
    id: 'stratz',
    label: 'STRATZ GraphQL',
    implemented: false,
    access: 'Bearer token; account also needs 100 public games and a re-login (measured 403)',
    roster: 'Unverified: the account was blocked before any live query ran',
    freshness: 'Unverified',
    mmr: 'Unknown',
    update: 'Unknown',
    realtime: false,
    notes: '2026-12-12: with User-Agent STRATZ_API the API answered 403: "You must have 100 public games played on your account to use our API. Once you do, log out and log back in." With a browser UA, Cloudflare returned a JS challenge. No provider is implemented.'
  },
  {
    id: 'valve-datafeed',
    label: 'dota2.com datafeed',
    implemented: false,
    access: 'None',
    roster: 'None: no match feed exists there',
    freshness: 'Not applicable',
    mmr: 'No',
    update: 'Heroes/items/patches only',
    realtime: false,
    notes: 'herolist, itemlist and patchnotes return 200; other datafeed paths return empty pages.'
  },
  {
    id: 'third-party-live',
    label: 'Windrun / Dota2ProTracker / Dotabuff',
    implemented: false,
    access: 'No public live API; Cloudflare bot protection and/or provider approval/client tag',
    roster: 'Windrun is Ability Draft statistics; D2PT tracks pro-player pubs; neither exposes a public live roster feed',
    freshness: 'Not applicable',
    mmr: 'Some sites show it',
    update: 'Not applicable',
    realtime: false,
    notes: 'Automated access is blocked (403 Cloudflare). Windrun API v2 is stats-only (abilities/heroes/players); D2PT API exposes hero/item stats, no public live-roster endpoint.'
  },
  {
    id: 'trackdota',
    label: 'TrackDota',
    implemented: false,
    access: 'None',
    roster: 'None: the site is retired',
    freshness: 'Not applicable',
    mmr: 'No',
    update: 'Not applicable',
    realtime: false,
    notes: '2026-12-12: the homepage only shows "The Aegis has found a new home, for now..."; no API host resolves.'
  },
  {
    id: 'dota2ru',
    label: 'dota2.ru match ticker',
    implemented: false,
    access: 'Public pages and a socket.io client',
    roster: 'Pro/tournament match ticker; no ranked-pub roster API found',
    freshness: 'Not applicable to ranked pubs',
    mmr: 'No',
    update: 'Tournament schedule updates',
    realtime: false,
    notes: 'Page 200. Its public /api strings are banners, news and DPC tournament filters, not live ranked rosters.'
  },
  {
    id: 'liquipedia',
    label: 'Liquipedia (MediaWiki API)',
    implemented: false,
    access: 'Public MediaWiki API, no token',
    roster: 'Tournament matches and drafts; no ranked public matchmaking feed',
    freshness: 'Not applicable to ranked pubs',
    mmr: 'No',
    update: 'Wiki/tournament updates',
    realtime: false,
    notes: 'API answered 200 (siteinfo). Suitable for pro tournament data only.'
  },
  {
    id: 'pro-feeds',
    label: 'Pro esports feeds (SofaScore, PandaScore, Abios, Esports Charts, Spectral)',
    implemented: false,
    access: 'Tokens/publisher accounts; Cloudflare bot protection on several hosts',
    roster: 'Professional matches only; no ranked public matchmaking rosters',
    freshness: 'Varies for pro matches',
    mmr: 'No',
    update: 'Varies',
    realtime: false,
    notes: '2026-12-12: SofaScore 403 JSON, PandaScore 403 "Token is missing", Abios fetch failed, Esports Charts/Spectral Cloudflare 403. Not a ranked-pub source.'
  },
  {
    id: 'replay',
    label: 'Replay fixture',
    implemented: true,
    access: 'Static file in the repo',
    roster: 'Synthetic 10/10',
    freshness: 'Never live',
    mmr: 'Synthetic',
    update: 'Never',
    realtime: false,
    notes: 'Test data only; labelled TEST DATA in the UI.'
  }
];

module.exports = { GENERATED, PROVIDERS };
