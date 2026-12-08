# Server

Node + TypeScript service for Client ingest, authoritative Match state, Broadcast snapshots, the admin API, and the server-hosted Frontend.

## Ports

| Port | Default | Role |
| --- | --- | --- |
| `OBVS_PORT` | `3000` | Client ingest WebSocket |
| `OBVS_BROADCAST_PORT` | `3001` | Standalone Broadcast WebSocket |
| `OBVS_ADMIN_PORT` | `3002` | Admin UI, admin API, overlay pages, uploaded logos, and the `/broadcast` / `/ingest` gateway |

The admin port is the public web origin in production. It serves `Frontend/dist` when `OBVS_ADMIN_KEY` is set. The standalone ingest and Broadcast ports remain available for direct/local use.

## Same-origin WebSocket gateway

The admin HTTP server handles upgrades on two fixed paths:

- `/broadcast` → the internal `OBVS_HOST:OBVS_BROADCAST_PORT`
- `/ingest` → the internal `OBVS_HOST:OBVS_PORT`

The overlay's default Broadcast URL is `ws(s)://<page-origin>/broadcast`. Vite development proxies the same path to `ws://127.0.0.1:3001`. This keeps overlay pages and Broadcast on one origin, avoids mixed-content failures behind TLS, and removes the need for a public Broadcast URL environment variable.

The proxy forwards only these fixed local targets; it is not a general proxy. Upgraded sockets are destroyed when the admin server closes.

## Admin server

When `OBVS_ADMIN_KEY` is set, the admin server provides:

- `/admin`, `/admin/*` → `admin.html`
- `/live`, `/leaderboard`, `/agent-select`, `/timeout`, `/autoswitch` → `index.html`
- `/static/*`, `/fonts/*`, `/assets/*` → built Frontend files
- `/groups`, `/status`, `/logs`, `/assets/<group>/<file>` → admin API
- `/` → redirect to `/admin`
- `/broadcast`, `/ingest` → WebSocket upgrades

The API requires `Authorization: Bearer <OBVS_ADMIN_KEY>`. Browser requests are accepted from the same host or from `OBVS_ADMIN_ORIGINS`. Same-origin browser writes are accepted so the bundled admin app works without CORS configuration.

If the Frontend build is missing, admin/overlay routes return `503` with a build instruction; the API still works.

## Environment

| Variable | Default | Notes |
| --- | --- | --- |
| `OBVS_HOST` | `127.0.0.1` | Bind address |
| `OBVS_PORT` | `3000` | Ingest |
| `OBVS_BROADCAST_PORT` | `3001` | Broadcast |
| `OBVS_ADMIN_PORT` | `3002` | Admin/static/gateway |
| `OBVS_ADMIN_KEY` | unset | Enables admin UI/API; bearer key |
| `OBVS_AUTH_KEY` | unset | Optional shared ingest key |
| `OBVS_DATA_DIR` | `data` | Config, Series, assets, logs |
| `OBVS_FRONTEND_DIR` | `Frontend/dist` | Built Frontend |
| `OBVS_ADMIN_ORIGINS` | unset | Optional browser origins |
| `OBVS_IDLE_TIMEOUT_MS` | `600000` | Match inactivity removal |
| `OBVS_MAX_PAYLOAD_BYTES` | `8388608` | Ingest payload cap |
| `OBVS_MAX_SUBSCRIBERS` | `256` | Broadcast subscriber cap |
| `OBVS_MAX_SERIES_ONLY_GROUPS` | `500` | Series-only group cap |
| `OBVS_GEP_CAPTURE` | `0` | JSONL capture |
| `OBVS_GEP_CAPTURE_DIR` | `<data>/gep-captures` | Capture directory |
| `OBVS_GEP_CAPTURE_MAX_MB` | `512` | Per-file capture cap |
| `OBVS_USE_CUSTOM_TIMER` | `0` | Draw the overlay timer |

## Admin API

All routes require the admin key.

| Method and path | Purpose |
| --- | --- |
| `GET /groups` | List group codes with saved config or Series |
| `GET /groups/<code>/config` | Read the config in use |
| `PUT /groups/<code>/config` | Create or replace the config; `422` lists validation errors |
| `DELETE /groups/<code>/config` | Remove saved config, reverting to the default |
| `GET /groups/<code>/config/export` | Download the import envelope |
| `POST /groups/<code>/config/import` | Import an export from any group code |
| `GET /groups/<code>/series` | Read the saved Series |
| `PATCH /groups/<code>/series/maps/<n>` | Correct the nth (1-based) map winner (`0`, `1`, or `null`) |
| `DELETE /groups/<code>/series/maps/<n>` | Remove the nth recorded map |
| `POST /groups/<code>/series/reset` | Start a new Series now |
| `POST /groups/<code>/series/start` | Start a new Series with `startingWins` |
| `DELETE /groups/<code>/series` | Forget the Series; refused while a Match is held |
| `POST /groups/<code>/end-map` | End the live Match when GEP cannot |
| `DELETE /groups/<code>/match` | Clear a stuck live Match |
| `POST /groups/<code>/assets` | Upload a logo (`png`, `jpeg`, `webp`, max 2 MB) |
| `GET /assets/<code>/<file>` | Public immutable uploaded logo |
| `GET /groups/<code>/client-logs` | Download the latest Client log |
| `GET /status` | Matches, Observer state, subscribers, event rate, latency, CV state, errors, team/roster/series data |
| `GET /logs` | Recent structured logs; `level`, `groupCode`, `limit` |

## State and persistence

- One authoritative Match per group code, memory only.
- A Match is created at the first authenticated logon and removed after `OBVS_IDLE_TIMEOUT_MS` of inactivity.
- Production config and Series are saved as JSON under `OBVS_DATA_DIR/groups`; uploaded logos under `OBVS_DATA_DIR/assets`.
- A finished map records automatically. When `match.end` names no winner, the team ahead on rounds wins; a level score records a draw.
- A Series is decided at the BO1/BO3/BO5 win count or when every map has been played.
- Corrections and deletions close the map key so a held Match cannot overwrite the edit.
- Config/series writes are atomic. A failed Series write stays in memory and is retried; shutdown makes a last attempt.

## Logs and diagnostics

The Server keeps the newest 1000 structured log lines. Auth keys and Match Secrets are redacted. `/status` reports CV as disabled unless the capability advertises it; enabled-but-silent CV is `unreachable`. Client logs are capped at 256 KiB.

`POST /groups/<code>/assets` returns the public path; the admin app stores an absolute URL. The overlay loads logos from the same origin.

## Commands

```powershell
npm run build
npm start -w @obvs/server
# development
npm run dev -w @obvs/server
# tests
npm test -w @obvs/server
```
