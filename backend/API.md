# Live Match Finder API — contract

Read-only, no authentication on the client side. The Steam Web API key lives **only** in the server
environment (`STEAM_API_KEY`) and is never echoed in a response or log line.

Base URL is whatever you deploy (example: `https://dota-api.example.com`). The frontend stores it in
the Finder tab and calls it directly from GitHub Pages, so CORS is enabled (`ALLOWED_ORIGIN`).

## Endpoints

### `GET /health`

```json
{
  "ok": true,
  "service": "dota-draft-lab-api",
  "version": "0.1.0",
  "now": 1797075500000,
  "provider": { "name": "steam-webapi", "configured": true },
  "limits": { "live": 10000, "detail": 8000, "rate": 120 }
}
```

`configured` reflects whether `STEAM_API_KEY` is set, not the key itself.

### `GET /api/v1/providers`

No credentials. Returns the measured comparison table (also used by the Finder):

```json
{
  "generated": "2026-12-12",
  "active": "opendota",
  "activeConfigured": true,
  "providers": [
    {
      "id": "opendota",
      "label": "OpenDota /live (keyless)",
      "implemented": true,
      "access": "None (optional OpenDota key only raises rate limits)",
      "roster": "4/10 hero ids on 94% of rows on 2026-12-12; 10/10 only on 4 tournament rows out of 100",
      "freshness": "Frozen: across two polls 12 s apart, 0/100 game clocks and 0/100 last_update_time values advanced",
      "mmr": "average_mmr on most rows",
      "update": "Polled on the frontend; content was static for hours in testing",
      "realtime": false,
      "notes": "..."
    }
  ]
}
```

Rows with `implemented: true` exist in this repo; `realtime` describes whether the source is live,
not whether access is available. `game-coordinator` and `stratz` are listed for comparison only and
are not implemented.

### `GET /api/v1/live?max=60&minMmr=0`

`max` 1..100 (default 60), `minMmr` ≥ 0. Games with an unknown average MMR are kept.

`source` is `steam-webapi` when a Steam key is configured and `opendota` when the keyless fallback is
serving. The OpenDota answer carries a warning; the UI renders it as `DIAGNOSTIC`, never as live
ranked coverage.

```json
{
  "source": "steam-webapi",
  "fetchedAt": 1797075500000,
  "latencyMs": 412,
  "cacheAgeMs": 0,
  "warning": "Valve GetTopLiveGame returns the top-live list. Whether ranked All Pick games appear here, and with all ten hero IDs, is unverified ...",
  "candidates": [
    {
      "id": "9137385954",
      "matchId": 9137385954,
      "serverSteamId": "90299477692857358",
      "heroes": [
        { "heroId": 74, "side": "R" },
        { "heroId": 95, "side": "R" }
      ],
      "gameTime": 972,
      "radiantKills": 0,
      "direKills": 12,
      "averageMmr": 7357,
      "updatedAt": 1797075500000,
      "source": "steam-webapi"
    }
  ]
}
```

- `side` is `"R"`, `"D"` or `null`. The provider maps `team 0 → R`, `team 1 → D` and also accepts
  `is_radiant` / `player_slot` when present. **Verify this mapping against a live answer** before
  relying on side-aware scoring.
- `heroes` may contain fewer than ten entries; it contains only heroes the source actually returned.
- `updatedAt` is `last_update_time × 1000`. Measured 2026-12-12: this field did not advance between
  two polls 75 s apart while the rest of the row was frozen. It is therefore **not** a freshness
  guarantee. The frontend shows the raw value, never a "live" claim.
- A cached answer carries `cacheAgeMs` > 0. Caching exists to respect Valve's rate limits.

### `GET /api/v1/detail/:serverSteamId`

`serverSteamId` is the `server_steam_id` from a candidate (1..20 digits).

```json
{
  "source": "steam-webapi",
  "fetchedAt": 1797075500000,
  "latencyMs": 380,
  "warning": "Realtime stats are available only while the game is watchable.",
  "snapshot": {
    "matchId": 9137385954,
    "serverSteamId": "90299477692857358",
    "gameTime": 1020,
    "gameState": 5,
    "lobbyType": 7,
    "radiantKills": 14,
    "direKills": 11,
    "netWorth": { "radiant": 64123, "dire": 58990 },
    "heroes": [{ "heroId": 74, "side": "R" }],
    "players": [
      {
        "accountId": 885187787, "heroId": 74, "side": "R", "level": 12,
        "kills": 4, "deaths": 2, "assists": 6, "lastHits": 151, "denies": 9,
        "netWorth": 12034, "items": [], "abilities": []
      }
    ],
    "goldGraph": [0, 1200, 2400]
  }
}
```

## Errors

```json
{ "error": "human readable message", "code": "PROVIDER_NOT_CONFIGURED", "status": 503 }
```

| HTTP | `code` | Meaning |
|---|---|---|
| 400 | `BAD_REQUEST` | Bad query or server id |
| 404 | `NOT_FOUND` | Unknown route |
| 405 | `METHOD_NOT_ALLOWED` | Only GET/OPTIONS |
| 429 | `RATE_LIMITED` | Per-IP limit (`RATE_LIMIT_PER_MIN`) |
| 501 | `PROVIDER_UNSUPPORTED` | The active provider has no such operation (OpenDota cannot serve realtime detail) |
| 502 | `UPSTREAM_HTTP` / `UPSTREAM_EMPTY` / `UPSTREAM_BAD_JSON` / `UPSTREAM_UNREACHABLE` / `UPSTREAM_CONTRACT` | Valve failed or answered something outside the contract |
| 503 | `PROVIDER_NOT_CONFIGURED` | `STEAM_API_KEY` missing |
| 504 | `UPSTREAM_TIMEOUT` | Valve did not answer in `UPSTREAM_TIMEOUT_MS` |

## Provider layer

`LIVE_PROVIDER` selects the module: `auto` (Steam when `STEAM_API_KEY` is set, otherwise OpenDota),
`steam`, or `opendota`. Both providers live in `providers/` and implement the same
`{name, live(), detail()}` shape; the server validates every answer before sending it.

Measured with a Steam key on 2026-12-12: `GetTopLiveGame` returned 10 games (8 four-player event
lobbies with 4 hero ids, 2 tournament games with 10; 0 ranked All Pick), the top-level response uses
`game_list`, `match_id` is a numeric string, and `GetRealtimeStats` teams are numbered 2 (Radiant)
and 3 (Dire). List and realtime clocks/scores disagree because realtime is broadcast-delayed (list
delay 900 s; list 2010 s / 23-18 vs realtime 1143 s / 12-8). No MMR or player rank is present in
realtime stats.
`providers/steam.js` is the only module that knows Valve. To replace or add a provider (for example a
Game Coordinator worker later), keep the same two methods and payloads:

```js
{ name, live({max,minMmr}), detail(serverSteamId) }
```

The server validates every response against `contract.js` before sending it, so a broken provider
returns `UPSTREAM_CONTRACT` instead of silently passing bad data to the browser.

## Replay/test data

There is **no replay endpoint**. `tests/fixtures/live-replay.json` is a static file served by GitHub
Pages and loaded client-side; the UI labels it `TEST DATA` everywhere.
