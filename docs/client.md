# Client

ow-electron desktop app for the Observer. Captures GEP events, logs on to the Server, relays events with an outbox, and stores connection secrets in the OS credential store.

## Settings

- Server URL — `ws://127.0.0.1:3000` locally, `wss://obvs.example.com/ingest` in production.
- Group code — links the Client, Server, and Frontend.
- Display name — Observer identity in Monitoring.
- Auth key — optional shared ingest key (`OBVS_AUTH_KEY`); stored in the OS credential store.
- Config API URL — admin Server origin, e.g. `http://127.0.0.1:3002` or `https://obvs.example.com`.
- Admin key — `OBVS_ADMIN_KEY`; stored in the OS credential store.
- Manual hotkeys — tech pause, left/right timeout, spike planted, end map.

Team identity, Series, and production configuration are edited in the browser Config Panel at `/admin`. The settings window keeps the Config API URL and admin key only for Match recovery (**Clear stuck match**).

## Local without Overwolf

`OW_DEV_KEY` may be blank locally. The ow-electron settings window opens without a dev key; GEP is unavailable, but the **Connect** button still performs a real logon. The Server creates a Match, the admin Dashboard/Monitoring shows the Observer, and the overlay waits for GEP data. This is the credential-free local demonstration.

`OBVS_ALLOW_INSECURE_URL=1` permits non-TLS loopback Server/admin URLs in development. Packaged builds ignore it.

## GEP and session lifecycle

- GEP is the sanctioned Valorant event source; subscribed features are `match_info`, `me`, `game_info`, `kill`, and `death`.
- The Client logs on at agent select / match start and stops at match end. The Server owns state and scoring.
- A Match Secret is stored with the outbox; reconnect resumes the same Match. A stale secret falls back to a new logon, and **Clear stuck match** can clear an old Match with the admin key.
- The outbox keeps the last 10 minutes / 10,000 events; reconnect replays them.
- Custom games do not emit `match_end`; the End map hotkey or `POST /groups/<code>/end-map` records the map.
- Spike detection samples the Valorant timer text with Electron `desktopCapturer`; set `OBVS_SPIKE_DETECTION=0` to disable.

## Logs

The Client writes bounded, redacted JSON Lines to `obvs-client.log` in Electron's user-data directory, uploads a snapshot in each logon, and uploads again when a match stops. The admin Monitoring page can download the latest log. The Server caps uploads at 256 KiB; the local file at 128 KiB.

## Production

- Create an Overwolf developer app and set `OW_DEV_KEY`.
- Install Overwolf and run the Client on the Observer PC with Valorant.
- Use TLS URLs; the Client rejects non-TLS remote URLs.
- Use the same `OBVS_AUTH_KEY` and `OBVS_ADMIN_KEY` as the Server. The Client's Server URL is `wss://<host>/ingest`; the admin URL is the public origin.

## Commands

```powershell
npm run dev -w @obvs/client
npm start -w @obvs/client
npm test -w @obvs/client
npm run typecheck -w @obvs/client
```
