# Frontend

Framework-free Vite + TypeScript. The build has two entries:

- `index.html` — transparent 1920×1080 OBS overlay pages
- `admin.html` — the Config Panel and monitoring dashboard

Both build into `Frontend/dist`; bundled JS/CSS go under `Frontend/dist/static`, while overlay images and fonts stay under `assets/` and `fonts/`.

## Overlay routes

| Route | Content |
| --- | --- |
| `/live` | Scorebar and ten live player cards |
| `/leaderboard` | Scorebar and full-width economy board |
| `/agent-select` | Scorebar and ten agent-pick cards |
| `/timeout` | Timeout / tech-pause panel |
| `/autoswitch` | Agent select, timeout, leaderboard, and live with a 3s crossfade |

Query parameters:

- `groupCode` — required for live data.
- `server` — optional Broadcast WebSocket override. Defaults to same-origin `/broadcast`.
- `fixture` — development preview only (`idle`, `live`, `leaderboard`, `agent-select`, `timeout`, `tech`).
- `flip` — `1` to preview the opposite team columns.

The overlay default is `ws(s)://<page-origin>/broadcast`. Production uses the admin server gateway; Vite development proxies `/broadcast` to `ws://127.0.0.1:3001`.

Example: `http://localhost:5173/live?groupCode=obvs-demo`

## Admin entry

`/admin` serves `admin.html`. The admin app lives under `Frontend/src/admin`. See `docs/admin.md`.

The Vite dev server rewrites `/admin` and `/admin/*` to `admin.html`, proxies API paths to `http://127.0.0.1:3002`, and proxies uploaded logo paths under `/assets/<group>/<uuid>.<ext>` to the Server. The production Server serves the built entries directly.

## Design assets

- Overlay references: `Frontend/designs/live match`, `Frontend/designs/agent select`.
- Admin references: `Frontend/designs/admin` (login, configure teams/format, series, overlays, monitoring).
- Runtime overlay assets: `Frontend/public/assets`.
- Summit preview background and admin logo/mask: `Frontend/src/admin/assets`.
- Fonts: `Frontend/public/fonts` (Barlow Condensed + Inter).

## Fixtures

Overlay fixtures are selected with `?fixture=` in Vite development. They cover idle/live/leaderboard/agent select/timeout/tech and missing fields. They do not require the Server.

Admin fixtures are selected with `?fixture=` on any admin route and simulate Server/game connection states, configuration, series, and error/loading states. They bypass the admin key in development. See `docs/admin.md` for the full catalogue.

## Commands

```powershell
npm run dev -w @obvs/frontend
npm run build -w @obvs/frontend
npm run typecheck -w @obvs/frontend
npm test -w @obvs/frontend
npm run test:ui -w @obvs/frontend
npm run test:e2e -w @obvs/frontend
```

The overlay visual suite starts Vite on `127.0.0.1:4175` and captures a gallery at `Frontend/test-results/ui/index.html`. The admin gallery is `Frontend/test-results/admin/index.html`.
