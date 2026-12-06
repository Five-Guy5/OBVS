# OBVS

Open Broadcasting Valorant Software: a Valorant tournament overlay for the Missouri S&T Esports
Club. This is a greenfield, from-scratch implementation with no wire compatibility with legacy
Spectra. It is one monorepo holding the three project parts and the single shared protocol package.

| Path | Component |
| --- | --- |
| `Client` | Observer capture client — ow-electron + TypeScript settings shell |
| `Server` | Ingest, authoritative Match state, Broadcast — Node + TypeScript WebSocket service |
| `Frontend` | OBS overlay web app (Vite + TypeScript shell; UI framework undecided) |
| `Protocol` | Shared ingest event and Broadcast snapshot definitions |

`Server` is a Node + TypeScript service using `ws` for Observer ingest and frontend Broadcast;
Match state is in memory.
`Client` is an ow-electron desktop app; `Frontend` is the only web app.

## Requirements

- Node.js 22 or newer
- npm (bundled with Node)

## Environment

Copy `.env.example` to `.env` at the repository root and edit it. The Server and Client
load that file automatically; shell environment variables still win. `.env` is ignored by
git.

```powershell
Copy-Item .env.example .env
```

`OBVS_USE_CUSTOM_TIMER=1` draws the overlay timer in the score bar. By default the bar
leaves a small transparent window for Riot's built-in timer. `OBVS_GEP_CAPTURE=1` writes
the accepted ingest stream, including raw GEP updates, to `gep-captures/`.

The Client can detect a planted spike by sampling the timer text from the Valorant window
with Electron's standard screen-capture API (`desktopCapturer`); it does not inject into
the game or read game memory. Run the observer borderless/windowed, with the game on one
monitor; the sampler follows the Valorant window, scales with the game resolution, and
falls back to the window's monitor. Set `OBVS_SPIKE_DETECTION=0` to disable it.

## Commands

```sh
npm install
npm run build      # protocol, then frontend, client, and server
npm test           # protocol tests and workspace tests
npm run typecheck  # builds the protocol first, then typechecks every workspace
npm run test:ui    # Playwright page render checks; gallery in Frontend/test-results/ui
```

The first UI test run needs `npx playwright install chromium` once.

The frontend dev server runs with `npm run dev -w @obvs/frontend`.

The Server ingest endpoint runs with `npm run dev -w @obvs/server` after
`npm run build -w @obvs/protocol` (or the root `npm run build`) so the workspace dependency
resolves. It listens on `127.0.0.1:OBVS_PORT` by default (port `3000`). Set `OBVS_HOST` to bind
another interface, and `OBVS_AUTH_KEY` to require that key on logon; leave the key unset for open
ingest. The server speaks plain WebSocket, so terminate TLS in front of it for anything beyond local
development. `OBVS_MAX_PAYLOAD_BYTES` defaults to `8388608`, and `OBVS_IDLE_TIMEOUT_MS` defaults to
`600000`.

Frontends subscribe to Broadcast on a separate port, `OBVS_BROADCAST_PORT` (default `3001`), with
the group code in the query string: `ws://localhost:3001/?groupCode=obvs-demo`. Each subscriber
gets the full snapshot immediately, then a full snapshot on every change, at most 10 per second.
Broadcast needs no key, and snapshots never carry the auth key or Match Secret. It is read-only
except for two small control frames: `{"type":"display.flip"}` toggles the cosmetic left/right
overlay order, and `{"type":"ping"}` returns `{"type":"pong"}`. Control frames are rate-limited and
scoped by group code; the flip is not a security boundary. `OBVS_HOST` binds every port.
`OBVS_MAX_SUBSCRIBERS` caps open subscriber sockets (default `256`). Inbound Broadcast frames are
capped at 1 KiB, and a subscriber more than 4 MiB behind is dropped so it reconnects with a fresh
snapshot. Ingest checks
every payload field Match state reads and drops a malformed event without ending the Match. Each
endpoint logs one `[ingest]`, `[broadcast]`, or `[admin]` line per connection, logon, subscription,
push, and request, and Ctrl+C shuts down cleanly.

Each group code's production config and Series are saved as one JSON file under `OBVS_DATA_DIR`
(default `data`, relative to where the server starts), so both survive Match removal and restarts.
A finished map is added to the Series automatically. The Client cannot read the winner from GEP,
so when `match.end` names none the team ahead on rounds wins, and a level score records a draw. A
Series is decided when a team reaches the wins its format needs (BO1 1, BO3 2, BO5 3) or every map
has been played, so draws can end a Series level. The next game after a decided Series starts a
new one, and so does lowering `seriesFormat` below the wins already recorded. Nothing is saved for
a group until one of its maps ends. If a map result cannot be written (for example a file locked by
antivirus), it is kept in memory and retried every few seconds. Files that fail validation at
startup are renamed to `*.corrupt-<time>` and skipped, never deleted.

The config API listens on `OBVS_ADMIN_PORT` (default `3002`) only when `OBVS_ADMIN_KEY` is set;
every request needs `Authorization: Bearer <OBVS_ADMIN_KEY>`, and five wrong keys from one address
lock it out for a minute (requests with no key at all are refused but not counted). A saved change
is pushed to that group's Broadcast subscribers at once. Browser pages may call the API only from
origins listed in `OBVS_ADMIN_ORIGINS` (comma-separated, such as `http://localhost:5173`); any
other origin is refused before its key is checked, so a web page cannot lock the admin out. Scripts
and `curl` send no origin and are unaffected. At most 1000 groups can have saved config. Groups
without saved config can keep a Series for at most 500 group codes by default; set
`OBVS_MAX_SERIES_ONLY_GROUPS` to change that. Past the cap, new ones are not saved (their live
Broadcast still works) and nothing already saved is ever deleted. Configure a group to guarantee
its Series is kept. `DELETE /groups/<code>/series` clears an unused Series, but is refused with
`409` while a Match is still held because a later event could re-record its ended map. Use
`PATCH /groups/<code>/series/maps/<n>` to correct the nth (1-based) map's winner, or
`DELETE /groups/<code>/series/maps/<n>` to remove that result; wins and decided state are
recomputed and the change is pushed to Broadcast. Unlike deleting the whole Series, both are
allowed while a Match is held: the map's key is closed so a later event cannot re-record it.

| Method and path | Purpose |
| --- | --- |
| `GET /groups` | List group codes with saved config or Series |
| `GET /groups/<code>/config` | Read the config in use (the server default until one is saved) |
| `PUT /groups/<code>/config` | Create or replace the config; `422` lists every validation error |
| `DELETE /groups/<code>/config` | Remove the saved config, reverting to the default |
| `GET /groups/<code>/config/export` | Download the config as an import file |
| `POST /groups/<code>/config/import` | Load an export file, from any group code |
| `GET /groups/<code>/series` | Read the saved Series |
| `PATCH /groups/<code>/series/maps/<n>` | Correct the nth (1-based) map's winner (`0`, `1`, or `null`) |
| `DELETE /groups/<code>/series/maps/<n>` | Remove the nth (1-based) recorded map result |
| `POST /groups/<code>/series/reset` | Start a new Series now |
| `POST /groups/<code>/series/start` | Start a new Series with `startingWins` seeded for each team |
| `DELETE /groups/<code>/series` | Forget the group's Series entirely; refused while a Match is held |
| `POST /groups/<code>/end-map` | End the live Match when GEP cannot (custom games); refused if none is live |
| `DELETE /groups/<code>/match` | Clear a stuck live Match without restarting the Server |
| `POST /groups/<code>/assets` | Upload a team logo (`image/png`, `image/jpeg`, or `image/webp`, max 2 MB) |
| `GET /assets/<code>/<file>` | Public, immutable team-logo bytes used by the overlay |
| `GET /status` | Live Matches, Observer connectivity, subscribers, event rate, latency, CV state, and recent errors |
| `GET /logs` | Recent structured logs; optional `level`, `groupCode`, and `limit` filters |
| `GET /groups/<code>/client-logs` | Download the latest Client log uploaded over that group's ingest socket |

The Client settings window includes a **Team identity** and **Series** section for each group.
It loads the current config through the admin API, saves team names, tricodes, logos, and the
BO1/BO3/BO5 format, and can start a Series with existing map wins for each team. Set
`OBVS_ADMIN_KEY` on the Server, save the same key in the Client, and keep the default config URL
(`http://127.0.0.1:3002`) for a local OBS setup. Uploaded logos are
served by the admin HTTP server at an immutable `/assets/...` URL; the overlay only stores that
URL in the config, so snapshots stay small. Team 1 is fixed to the attack side and Team 2 to
defense, matching GEP `team 0`/`team 1`. If a Match Secret is rejected because an old Client
instance still holds the group code, the Client retries a stale stored secret and then tries
to clear the Match once using the saved admin key. **Clear stuck match** in the same section is
the manual fallback; do not restart the Server.

Custom games do not emit `match_end`. The Client waits two seconds after
`round_phase=game_end` for GEP's final `match_score`, then sends `match.end`; if the final screen
does not end the map, use the **End map** hotkey (default `Control+Shift+5`) or
`POST /groups/<code>/end-map`. GEP has no pause or tactical-timeout signal, so the overlay can
only freeze its clock when the operator presses the tech-pause or timeout hotkey. Pressing a
team's timeout hotkey again while that timeout is running ends it early.

The Server keeps the newest 1000 structured log lines in memory; connection events, errors, and
event counts are recorded there, and auth keys and Match Secrets are redacted before storage.
`/status` reports CV as disabled unless the capability advertises it, and reports enabled-but-silent
CV as unreachable until the pipeline supplies frames/latency. The Client writes bounded JSON Lines
to `obvs-client.log` under its Electron user-data directory and uploads a redacted snapshot in each
logon (so failed connections are still diagnosable) and once more when a match ends. A Client log is
capped at 256 KiB.

```sh
# PowerShell
$env:OBVS_AUTH_KEY = 'change-me'
$env:OBVS_ADMIN_KEY = 'change-me-too'
npm run dev -w @obvs/server
```

The Client settings window runs with `npm run dev -w @obvs/client`. The auth key is optional; leave
it blank for an open-ingest server, and use "Remove saved key" to clear a stored key. The Client
rejects non-TLS server URLs by default. For local development only, set
`OBVS_ALLOW_INSECURE_URL=1` and use a loopback host (`localhost`, `127.0.0.1`, or `::1`); packaged
builds ignore the flag.

```sh
# PowerShell
$env:OBVS_ALLOW_INSECURE_URL = '1'
npm run dev -w @obvs/client
```

## Scaffold boundaries

This step only establishes the repository, the component folders, and the shared protocol
contract. The frontend is a plain Vite + TypeScript shell, so React, Svelte, Vue, or a no-framework
implementation can be adopted without changing the monorepo shape.

## Protocol versioning

Every ingest event and Broadcast snapshot shape is defined once in `Protocol/src/v1`. Consumers
import those shapes from `@obvs/protocol`; do not copy them into an app. A protocol change therefore
breaks every TypeScript consumer that uses the changed shape in the same build.

- `PROTOCOL_VERSION` is the wire version (currently `1`), separate from the package version.
- `SUPPORTED_INGEST_VERSIONS` lists the schema versions the server accepts. The chosen server stack
  must gate logons on that list before parsing an event.
- Additive optional fields are allowed within a wire version; consumers must treat them as absent
  when an older producer omits them. The live UI additions (`display`, `scene`, optional round
  timing, `locked`, `roundSpend`, and `regen` armor) follow that rule and remain v1.
- When a wire format change is breaking, add `Protocol/src/v2/`, keep the previous version in the
  supported list, and let `@obvs/protocol` re-export the current shapes. Older schemas stay reachable
  as `@obvs/protocol/v1`, `@obvs/protocol/v2`, and so on. The event format is versioned, and the
  server must keep accepting at least the previous schema version.

CI (`.github/workflows/ci.yml`) verifies the component layout, runs the protocol and workspace
tests, and builds protocol, frontend, client, and server.
