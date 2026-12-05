# OBVS Frontend

Framework-free Vite + TypeScript OBS browser source. The overlay is a fixed 1920x1080 transparent canvas.

## Routes

| Route | Content |
| --- | --- |
| `/live` | Top scorebar plus the ten live player cards |
| `/leaderboard` | Top scorebar plus the full-width economy board |
| `/agent-select` | Top scorebar plus the ten-card pick strip |
| `/timeout` | Standalone timeout/tech-pause panel |
| `/autoswitch` | Agent select, timeout, leaderboard, and live with a 3s crossfade |

Query parameters:

- `groupCode` — required production group code.
- `server` — optional Broadcast WebSocket URL, default `ws://<page-host>:3001`.
- `fixture` — development preview (`idle`, `live`, `leaderboard`, `agent-select`, `timeout`, `tech`).
- `flip` — `1` to preview the opposite team columns.

Example: `http://localhost:5173/live?groupCode=obvs-demo`

The production path never uses fixture data. Press `f` in the focused browser source to flip the displayed team columns; the server broadcasts the authoritative flip to every source.

## Commands

```sh
npm install
npm run dev -w @obvs/frontend
npm run build -w @obvs/frontend
npm run typecheck -w @obvs/frontend
npm run test -w @obvs/frontend
```

Normalized assets live in `public/assets`; see its README. Design references remain in `designs/` and are not imported at runtime.

## Test fixtures

`?fixture=live` covers full, dead, missing-agent, missing-weapon, missing-armor, missing-credits, missing-KDA, and missing-ult states. `?fixture=agent-select` covers locked, unlocked, no-pick, unknown-agent, and the Sage splash. `?fixture=timeout` and `?fixture=tech` cover tactical and tech pauses. `?fixture=idle` and `/live` without `groupCode` cover the waiting and configuration states.
