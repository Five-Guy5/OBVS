# OBVS — Open Broadcasting Valorant Software

Valorant tournament overlay system: an Observer Client, an authoritative Server, and a browser-source Frontend with a production admin panel.

## Local quick start — no Valorant or Overwolf required

This runs the real Server, the real Frontend, and the ow-electron Client settings window. The Client can log on and the admin panel can see the Observer, but GEP game data stays empty without Overwolf and Valorant.

**Prerequisites:** Windows 10/11, PowerShell, Node.js 22 or newer, npm.

```powershell
git clone https://github.com/Five-Guy5/OBVS.git
cd OBVS
npm install
Copy-Item .env.example .env
```

Edit `.env` with these local values:

```dotenv
# Server
OBVS_HOST=127.0.0.1
OBVS_PORT=3000
OBVS_BROADCAST_PORT=3001
OBVS_ADMIN_PORT=3002
OBVS_ADMIN_KEY=local-admin-key
# OBVS_AUTH_KEY=local-ingest-key
OBVS_DATA_DIR=./data
OBVS_ADMIN_ORIGINS=http://localhost:5173,http://127.0.0.1:5173
OBVS_GEP_CAPTURE=0
# OBVS_USE_CUSTOM_TIMER=1

# Client
OW_DEV_KEY=
OBVS_ALLOW_INSECURE_URL=1
OBVS_SPIKE_DETECTION=0
```

`OBVS_ADMIN_KEY` is both the Config Panel password and the Client's admin key. Leave `OBVS_AUTH_KEY` blank for open local ingest. Leaving `OW_DEV_KEY` blank is expected locally.

Build the shared protocol once, then open three PowerShell terminals from the repository root.

```powershell
npm run build -w @obvs/protocol
```

**Terminal 1 — Server:**

```powershell
npm run dev -w @obvs/server
```

Expected: ingest on `3000`, Broadcast on `3001`, admin UI/API on `3002`.

**Terminal 2 — Frontend:**

```powershell
npm run dev -w @obvs/frontend -- --host 127.0.0.1 --port 5173
```

Open the admin panel and sign in with any username and password `local-admin-key`:

```text
http://127.0.0.1:5173/admin
```

Admin fixture screens (no Server data required):

```text
http://127.0.0.1:5173/admin?fixture=login
http://127.0.0.1:5173/admin/dashboard?fixture=dashboard-live
http://127.0.0.1:5173/admin/configure?fixture=configure-saved&group=mst-losr
http://127.0.0.1:5173/admin/series?fixture=series-maps&group=mst-losr
http://127.0.0.1:5173/admin/overlays?fixture=overlays&group=mst-losr
http://127.0.0.1:5173/admin/monitoring?fixture=monitoring-live
http://127.0.0.1:5173/admin/monitoring?fixture=monitoring-disconnected
http://127.0.0.1:5173/admin/monitoring?fixture=monitoring-api-error
```

Overlay fixture screens:

```text
http://127.0.0.1:5173/live?fixture=live
http://127.0.0.1:5173/leaderboard?fixture=leaderboard
http://127.0.0.1:5173/agent-select?fixture=agent-select
http://127.0.0.1:5173/timeout?fixture=timeout
http://127.0.0.1:5173/autoswitch?fixture=live
```

Fixtures are development-only; the production build ignores `?fixture` and requires `groupCode`.

**Terminal 3 — Client settings window:**

```powershell
npm run dev -w @obvs/client
```

In the settings window:

- Server URL: `ws://127.0.0.1:3000`
- Group code: `obvs-demo`
- Display name: any name
- Auth key: blank
- Config API URL: `http://127.0.0.1:3002`
- Admin key: `local-admin-key`

Save, then click **Connect**. The Client logs on without GEP. The admin Dashboard and Monitoring show the Observer and an active Match; the overlay waits for game data. This is the expected local behavior without Overwolf.

To check the production-style same-origin hosting after building:

```powershell
npm run build
npm start -w @obvs/server
```

Open `http://127.0.0.1:3002/admin` and `http://127.0.0.1:3002/live?groupCode=obvs-demo`. The Server serves the admin panel, overlay pages, API, and `/broadcast` and `/ingest` WebSockets from one origin.

**Verification:** install the Playwright browser once:

```powershell
npx playwright install chromium
```

Then run:

```powershell
npm test
npm run typecheck
npm run typecheck:playwright -w @obvs/frontend
npm run build
npm run test:ui
npm run test:e2e
```

The admin screenshot gallery is written to `Frontend/test-results/admin/index.html`; the overlay gallery is `Frontend/test-results/ui/index.html`. The E2E suite starts its own Server on ports `3200–3202` and uses the built Frontend.

## Production — Overwolf dev key and live Observer

**Prerequisites:** Overwolf installed on the Observer PC, an Overwolf developer app and `OW_DEV_KEY`, Valorant, a Server host with Node.js 22+, OBS, and a TLS reverse proxy for remote access.

Use this `.env` on the Server host:

```dotenv
# Server
OBVS_HOST=127.0.0.1
OBVS_PORT=3000
OBVS_BROADCAST_PORT=3001
OBVS_ADMIN_PORT=3002
OBVS_ADMIN_KEY=replace-with-a-long-random-admin-key
OBVS_AUTH_KEY=replace-with-a-long-random-ingest-key
OBVS_DATA_DIR=./data
# OBVS_FRONTEND_DIR=../Frontend/dist
OBVS_ADMIN_ORIGINS=https://obvs.example.com
# OBVS_GEP_CAPTURE=1
# OBVS_USE_CUSTOM_TIMER=1

# Client
OW_DEV_KEY=replace-with-your-overwolf-dev-key
# OBVS_ALLOW_INSECURE_URL is intentionally unset
OBVS_SPIKE_DETECTION=1
```

`OBVS_HOST=127.0.0.1` is correct when a reverse proxy runs on the same host. Set `OBVS_FRONTEND_DIR` only if the built Frontend is not at the default `Frontend/dist`.

Build and start the Server:

```powershell
npm run build
npm start -w @obvs/server
```

On the Observer PC, start the Client:

```powershell
npm start -w @obvs/client
```

With `OW_DEV_KEY` set and Overwolf running, the Client detects Valorant and starts relaying GEP events.

Put one TLS reverse proxy in front of the admin port and preserve WebSocket upgrades. Caddy needs only this:

```caddy
obvs.example.com {
    reverse_proxy 127.0.0.1:3002
}
```

The admin Server serves the Config Panel and overlays and proxies `/broadcast` and `/ingest`, so this is the only upstream. For nginx, see `docs/production.md`.

On the Observer PC, configure the Client:

- Server URL: `wss://obvs.example.com/ingest`
- Group code: the production group code
- Display name: the Observer name
- Auth key: the `OBVS_AUTH_KEY` value
- Config API URL: `https://obvs.example.com`
- Admin key: the `OBVS_ADMIN_KEY` value

Save and click **Connect**.

Open `https://obvs.example.com/admin`, sign in with any username and the admin key, then use **Overlays** to copy the OBS browser-source URLs. Add each URL to OBS at 1920×1080 with a transparent background. The URLs are same-origin and need no `server` parameter.

CV is off by default; every non-CV feature works without CV setup. Keep the admin key secret and use TLS for any remote Client or admin access. Rotate `OBVS_ADMIN_KEY` by editing `.env` and restarting the Server.

## Environment variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `OBVS_HOST` | `127.0.0.1` | Bind address for ingest, Broadcast, and admin/static HTTP |
| `OBVS_PORT` | `3000` | Client ingest WebSocket port |
| `OBVS_BROADCAST_PORT` | `3001` | Standalone Broadcast WebSocket port; the admin gateway mirrors it on `/broadcast` |
| `OBVS_ADMIN_PORT` | `3002` | Admin UI, admin API, overlay pages, and `/broadcast`/`/ingest` gateway |
| `OBVS_ADMIN_KEY` | unset | Enables the admin UI/API; Config Panel password and Client admin key |
| `OBVS_AUTH_KEY` | unset | Optional shared Client ingest key; unset means open ingest |
| `OBVS_DATA_DIR` | `data` | Production config, Series, logs, and uploaded logos |
| `OBVS_FRONTEND_DIR` | `Frontend/dist` | Built Frontend served by the admin port |
| `OBVS_ADMIN_ORIGINS` | unset | Optional comma-separated browser origins allowed to call the admin API |
| `OBVS_IDLE_TIMEOUT_MS` | `600000` | Match removal after Client inactivity |
| `OBVS_MAX_PAYLOAD_BYTES` | `8388608` | Maximum ingest WebSocket payload |
| `OBVS_MAX_SUBSCRIBERS` | `256` | Maximum open Broadcast subscribers |
| `OBVS_MAX_SERIES_ONLY_GROUPS` | `500` | Series kept for groups without saved config |
| `OBVS_GEP_CAPTURE` | `0` | Write accepted ingest events to JSONL |
| `OBVS_GEP_CAPTURE_DIR` | `<data>/gep-captures` | Raw GEP capture directory |
| `OBVS_GEP_CAPTURE_MAX_MB` | `512` | Per-file capture cap |
| `OBVS_USE_CUSTOM_TIMER` | `0` | Draw the overlay timer instead of leaving Riot's timer visible |
| `OW_DEV_KEY` | unset | Overwolf developer key; blank for local settings-only Client |
| `OBVS_ALLOW_INSECURE_URL` | unset | Local-only Client escape hatch for non-TLS loopback URLs |
| `OBVS_SPIKE_DETECTION` | `1` | Client timer sampling for spike detection; set `0` locally |

## Documentation

Detailed component, protocol, testing, and production material lives in `docs/`:

- `docs/server.md`
- `docs/frontend.md`
- `docs/client.md`
- `docs/admin.md`
- `docs/testing.md`
- `docs/production.md`
- `docs/protocol.md`
- `docs/live-ui-testing.md`
