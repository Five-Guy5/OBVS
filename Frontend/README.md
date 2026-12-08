# OBVS Frontend

Framework-free Vite + TypeScript. The build produces:

- `index.html` — transparent 1920×1080 OBS overlay routes.
- `admin.html` — the production Config Panel and monitoring dashboard at `/admin`.

## Overlay routes

| Route | Content |
| --- | --- |
| `/live` | Top scorebar plus ten live player cards |
| `/leaderboard` | Top scorebar plus the full-width economy board |
| `/agent-select` | Top scorebar plus ten agent-pick cards |
| `/timeout` | Standalone timeout/tech-pause panel |
| `/autoswitch` | Agent select, timeout, leaderboard, and live with a 3s crossfade |

Query parameters:

- `groupCode` — required production group code.
- `server` — optional Broadcast WebSocket override; defaults to same-origin `/broadcast`.
- `fixture` — development preview only (`idle`, `live`, `leaderboard`, `agent-select`, `timeout`, `tech`).
- `flip` — `1` to preview the opposite team columns.

Development Vite proxies `/broadcast` to `ws://127.0.0.1:3001` and admin API routes to `http://127.0.0.1:3002`.

## Admin

Open `/admin` in Vite development or from the Server-hosted build. Fixtures, screens, and security notes are in `docs/admin.md`.

## Commands

```powershell
npm run dev -w @obvs/frontend
npm run build -w @obvs/frontend
npm run typecheck -w @obvs/frontend
npm test -w @obvs/frontend
npm run test:ui -w @obvs/frontend
npm run test:e2e -w @obvs/frontend
```

Full run instructions are in the repository `README.md`; overlay implementation details are in `docs/frontend.md` and `docs/live-ui-testing.md`.
