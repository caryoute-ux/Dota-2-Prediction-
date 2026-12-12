# Backend — Live Match Finder API

Dependency-free Node service (`node:http`) that keeps the Steam Web API key out of the GitHub Pages
frontend. Two read-only endpoints are exposed to the browser; see [`API.md`](API.md) for the contract.

## Why a backend

The Steam Web API key must never ship to the browser. The service also caches responses so the page
cannot burn through Valve's rate limits, and it re-validates provider output before serving it.

## Run locally

```bash
cd backend
node --version            # 20 or newer
STEAM_API_KEY=... node server.js
# or on PowerShell:
# $env:STEAM_API_KEY='...'; node server.js
```

`node server.js` also loads `backend/.env` when present (environment variables win). `ALLOWED_ORIGIN`
is the production Pages origin in `.env`; for local UI testing override it, e.g.
`$env:ALLOWED_ORIGIN='*'; node server.js`.

Open http://127.0.0.1:8787/health. Without a key, `/api/v1/live` answers `503 PROVIDER_NOT_CONFIGURED`.

Run the tests (no network, no key):

```bash
node --test test
```

### Phase 2 measurement (run this, paste the output)

With a key in the environment, this prints what Valve actually returns without ever printing the key:

```bash
STEAM_API_KEY=... node tools/verify-live.js --wait 60
# PowerShell:
# $env:STEAM_API_KEY='...'; node tools/verify-live.js --wait 60
```

It reports: games per poll, hero-count distribution, how many ranked All Pick (lobby 7 / mode 22)
games are present, MMR range, whether `game_time` and `last_update_time` advance between the two
polls, and a `GetRealtimeStats` snapshot (team scores, net worth, hero ids) for one candidate. Paste
that JSON back; it contains no secret.

## Docker on the VPS

```bash
cd backend
cp .env.example .env      # fill STEAM_API_KEY, set ALLOWED_ORIGIN
docker compose up -d --build
curl -s http://127.0.0.1:8787/health
```

The compose file binds only to `127.0.0.1:8787`. Put nginx (or Caddy) in front for TLS:

```nginx
location /dota-api/ {
    proxy_pass http://127.0.0.1:8787/;
    proxy_set_header Host $host;
}
```

Then set the Finder tab "Backend API base URL" to `https://<host>/dota-api`.

## Provider selection

`LIVE_PROVIDER` chooses the implementation behind the same contract:

- `auto` (default): Steam provider when `STEAM_API_KEY` is set, otherwise the keyless OpenDota fallback.
- `steam`: Valve `GetTopLiveGame` + `GetRealtimeStats` (needs the key).
- `opendota`: keyless `/live`; labelled diagnostic in the UI; `detail` returns `501 PROVIDER_UNSUPPORTED`.

Swapping providers never touches the frontend. A future Game Coordinator worker only has to return
the same `{name, live(), detail()}` shape.

## STRATZ readiness (tested 2026-12-12)

- A bearer token got past Cloudflare only with `User-Agent: STRATZ_API`; a browser UA received a
  Cloudflare JS challenge.
- The API then answered **403**: “You must have 100 public games played on your account to use our
  API. Once you do, log out and log back in.”
- No schema, live query, roster, freshness or MMR test could run, so **no STRATZ provider is
  implemented**. Do not assume live ranked coverage.
- After the account qualifies and is logged in again, run:

  ```bash
  node tools/stratz-check.js                    # introspects, lists live/match fields
  node tools/stratz-check.js --query live.graphql
  ```

  It reads `STRATZ_TOKEN` from the environment or `backend/.env` and never prints the token.

## Keyless endpoints (measured 2026-12-12)

| Endpoint | No key | Notes |
|---|---|---|
| `api.steampowered.com/ISteamWebAPIUtil/GetServerInfo/v1/` | 200 | clock only |
| `api.steampowered.com/ISteamWebAPIUtil/GetSupportedAPIList/v1/` | 200 | method catalogue, no data |
| `api.steampowered.com/IEconDOTA2_570/GetHeroes/v1/` | 403 | key required |
| `IDOTA2Match_570/GetTopLiveGame` | 403 | key required |
| `IDOTA2Match_570/GetLiveLeagueGames` | 403 | key required |
| `IDOTA2MatchStats_570/GetRealtimeStats` | 403 | key required |
| `www.dota2.com/datafeed/herolist` | 200 | hero metadata only, no matches |
| `www.dota2.com/webapi/...` | 404 | not a public API host |
| `api.opendota.com/api/live` | 200 | mirrors Valve top-live; event/tournament games, not ranked; row freezes |
| `api.opendota.com/api/publicMatches` | 200 | finished matches |
| `api.opendota.com/api/heroStats` | 200 | picks/wins by bracket |
| `api.opendota.com/api/matches/:id` | 200 | finished matches only |
| `api.stratz.com/graphql` | 403 | token required (free account, no Steam ownership) |
| Windrun / Dota2ProTracker / Dotabuff | 403 | bot protection; not a public API |

No keyless endpoint was found that returns ranked Top Player Rank games with ten heroes.

## Source research log (2026-12-12)

All requests unauthenticated unless stated. Reproduce with `node tools/probe-sources.js`.

- **Valve**: GetTopLiveGame (partners 0/1/2), GetLiveLeagueGames, GetMatchDetails,
  GetMatchHistory, GetMatchHistoryBySequenceNum, GetTeamInfoByTeamID, GetRealtimeStats,
  stream-system broadcaster info, GetLeagueInfoList, IEconDOTA2/GetHeroes -> **403**. Unknown
  method names -> 404. No public live method was found.
- **OpenDota /live**: 200. 100 rows: 94 with 4 hero ids, 4 with ten (all league games), 2 empty;
  **0 ranked All Pick**. Two polls 12 s apart: **0 game clocks and 0 last_update_time values moved**.
- **dota2.com**: `datafeed/herolist`, `itemlist`, `patchnoteslist` -> 200 (metadata only). Match-like
  datafeed paths are empty; `/api/*` and `/esports/api/*` fall back to static HTML. No live feed.
- **TrackDota**: 200 shell, site retired ("The Aegis has found a new home, for now..."); API host
  does not resolve.
- **dota2.ru**: 200. Public `/api` strings are banners, news and DPC tournament filters; it is a
  pro/tournament ticker, not a ranked-pub roster feed.
- **Liquipedia**: public MediaWiki API -> 200; tournament data only.
- **Pro esports feeds**: SofaScore -> 403; PandaScore -> 403 "Token is missing"; Abios -> fetch
  failed; Esports Charts and Spectral -> Cloudflare 403. Professional matches only.
- **Windrun**: Cloudflare 403. Its public client/repository expose Ability Draft statistics
  (`/api/v2/abilities`, heroes, players); no live match endpoint.
- **Dota2ProTracker**: Cloudflare 403. Public examples use `/api/heroes/list`, `/api/hero-items`,
  etc.; no live-roster endpoint.
- **Dotabuff**: Cloudflare 403; no public API.
- Independent corroboration: KasterBot's data-source notes state OpenDota/STRATZ are post-match,
  Steam realtime is league/top-live, and spectator GSI is local and delayed.

**Conclusion:** no accessible legitimate source exposes ten-hero ranked public-match rosters.
Closest paths remain Valve with a key, the Game Coordinator (excluded by policy), STRATZ after its
100-public-games eligibility, or an approved high-MMR feed such as Windrun/D2PT, which we do not have.

## Provider comparison endpoint

`GET /api/v1/providers` returns the same measured table the Finder shows (`backend/providers/meta.js`):
roster completeness, freshness, MMR, update rate and access requirement per source. It contains facts
from 2026-12-12, including the 4-hero rows and frozen timestamps on the keyless OpenDota mirror.

The Finder refuses to confirm a match unless both the source roster and the Live-tab draft contain all
ten heroes. Incomplete candidates remain visible only under "filtered out" and cannot be saved as
confirmed matches.

## Frontend expectations

- `GET /api/v1/live` → `{ source, fetchedAt, latencyMs, candidates[] }`
- `GET /api/v1/detail/:serverSteamId` → `{ source, fetchedAt, snapshot }`

The frontend shows `source`, `latencyMs` and `updatedAt` for every candidate, and labels static test
data separately. It never substitutes fake candidates when the backend is down.

## Steam verification (2026-12-12, key supplied locally)

Actual responses:

- `IEconDOTA2_570/GetHeroes` -> 200, 128 heroes; `GetLiveLeagueGames` -> 200, 20 league games;
  `GetTopLiveGame` -> 200, 10 games. `partner` is required (400 without it).
- Top-live composition: **8 four-player event lobbies** (`lobby_type=12`, `game_mode=19`) with only
  4 hero ids, and **2 tournament games** (`lobby_type=1`, `game_mode=2`) with 10 hero ids;
  **0 ranked All Pick** (`lobby_type=7`, `game_mode=22`).
- No pagination or filters: the response stayed at 10 games for `num_games`, `game_list_index`,
  `hero_id`, `league_id`, `start_game` and `search_key` variants.
- `GetRealtimeStats` -> 200: clock advanced 16 s in 15 s; teams are numbered **2 (Radiant) and
  3 (Dire)**; a ten-hero tournament game returned both teams, 10 hero ids, team scores, K/D/A,
  net worth, items, abilities and account ids. **No average MMR or player rank** is present.
- Delay explains the clock gap: the top-live row reported `delay: 900` and was at 2010 s / 23-18
  while realtime showed 1143 s / 12-8. Realtime updates 1x but is broadcast-delayed; heroes are
  stable, time/kills are not current. `last_update_time` moved on 7/10 rows, 3/10 frozen, in roughly
  100 s buckets.
- End-to-end: using the realtime ten heroes for match 9138528739, the Finder ranked that game 10/10
  (score 1.00, "strong") and confirmation succeeded; the other nine top-live rows were excluded as
  incomplete. Observation time/kills were left empty because list and realtime disagree.
- `GetMatchDetails` for a live match -> HTTP 500 (not available until the match finishes).
- `GetLiveLeagueGames` contains league games only, with no `server_steam_id` field in the response.

Conclusion: the key works, and `providers/steam.js` now parses the top-level `game_list`, numeric
strings and team numbers 2/3 correctly. But the public Valve endpoints expose **top-live tournaments
and four-player event lobbies, not ranked All Pick**. The client Top Player Rank list is not
available through them (Game Coordinator only). The Finder filters four-player rows as incomplete
and never allows an incomplete match to be confirmed.

Do not infer ranked coverage from `GetTopLiveGame`; it was not present in the measured sample.

## Exact lookup and per-player MMR (verified 2026-12-12)

The Finder now supports the simple workflow: pick five Radiant and five Dire heroes, optionally enter
an inclusive game-time range, and it ranks candidates by **same-side hero matches** (your Radiant vs
the candidate's Radiant, your Dire vs Dire). Any candidate with at least one matching hero is shown;
10/10 is the strongest. Partial and incomplete candidates are clearly labelled and cannot be
confirmed; only a full 10/10 side match can be confirmed. The result shows the match ID, game time and
match count. It never presents a match-average MMR.

**Highest individual player MMR is not available from any verified source:**

- Valve `GetTopLiveGame` player fields: `account_id`, `hero_id`, `team_slot`, `team`. No MMR/rank.
- Valve `GetRealtimeStats` player fields: account id, name, team, hero, level, K/D/A, last hits,
  denies, gold, net worth, abilities, items. No MMR/rank.
- Valve only has a match-level `average_mmr` (and 0 on tournament rows), which the lookup deliberately
  does not use.
- `ISteamWebAPIUtil/GetSupportedAPIList` has no Dota leaderboard/MMR interface.
- OpenDota player profiles return `rank_tier` and `leaderboard_rank` (examples: Immortal, leaderboard
  ranks 46/94/28); `mmr_estimate` and `competitive_rank` were absent, and `computed_mmr` was missing
  or implausible (e.g. 4811 for a leaderboard player), so it is not used.
- The official Dota 2 leaderboard data rows contain `rank`, `name`, `team`, `country`, `player_key`;
  no MMR. The leaderboard page requires Steam OAuth.
- `/api/leaderboards` on OpenDota is 404.

Closest available per-player metric is `leaderboard_rank` (or `rank_tier`), not MMR. The lookup
reports MMR as unavailable rather than guessing or substituting an average.

