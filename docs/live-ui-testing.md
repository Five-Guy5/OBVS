# Live UI manual verification

All commands are Windows PowerShell, run from the repository root after `npm install`.

## 1. Build and unit checks

```powershell
npm run build -w @obvs/protocol
npm run typecheck
npm run test
```

Expected: the full workspace test suite passes, including the new `Server/test/live-ui.test.ts` and `Frontend/test/selectors.test.ts`.

## 1b. Playwright UI render tests

One-time browser install:

```powershell
npx playwright install chromium
```

Run the visual suite from the repository root:

```powershell
npm run test:ui
```

The suite starts its own Vite server on `127.0.0.1:4175`, so it can run alongside the manual dev server on 5173. It loads every fixture route and major state at 1920x1080, checks render invariants, and captures screenshots. It does not need the Server.

Open the side-by-side review gallery after a run:

```text
Frontend/test-results/ui/index.html
```

The gallery pairs current renders with the design examples in `Frontend/designs`; the references include the game background, so compare the overlay itself. It also includes native-size card, row, and panel close-ups. Individual captures and attachments are under:

- `Frontend/test-results/ui/current/`
- `Frontend/test-results/ui/cards/`
- `Frontend/playwright-report/index.html`

To watch the run, use `npm run test:ui:headed -w @obvs/frontend`.

## 2. Start the Server and Frontend

Copy the root environment template once:

```powershell
Copy-Item .env.example .env
```

Set `OBVS_ADMIN_KEY` in `.env` (the Client needs the same value). Leave `OBVS_AUTH_KEY` unset for
open local ingest.

Terminal A:

```powershell
npm run dev -w @obvs/server
```

Terminal B:

```powershell
npm run dev -w @obvs/frontend -- --host 127.0.0.1 --port 5173
```

Open the admin panel at `http://127.0.0.1:5173/admin` (any username, password from `OBVS_ADMIN_KEY`).
Admin fixtures and the full fixture catalogue are documented in `docs/admin.md`; the admin gallery is
`Frontend/test-results/admin/index.html`.

Open these URLs in a normal browser first. The page is a transparent 1920x1080 canvas; a browser shows it on white.

- `http://127.0.0.1:5173/live?fixture=live`
- `http://127.0.0.1:5173/leaderboard?fixture=leaderboard`
- `http://127.0.0.1:5173/timeout?fixture=timeout`
- `http://127.0.0.1:5173/timeout?fixture=tech`
- `http://127.0.0.1:5173/agent-select?fixture=agent-select`
- `http://127.0.0.1:5173/autoswitch?fixture=live`
- `http://127.0.0.1:5173/autoswitch?fixture=idle`
- `http://127.0.0.1:5173/live` (missing group code configuration state)

Fixture URLs are development-only: production builds ignore `?fixture` and require `groupCode`.

Add `&flip=1` to any fixture URL to preview the opposite columns.

## 2b. Raw GEP capture during a live run

Enable the optional capture before starting the Server:

```powershell
$env:OBVS_GEP_CAPTURE = '1'
$env:OBVS_GEP_CAPTURE_MAX_MB = '1024' # optional; default 512
# $env:OBVS_GEP_CAPTURE_DIR = 'C:\obvs-captures' # optional
npm run dev -w @obvs/server
```

The Server writes one JSONL file per group code per Server run under
`<OBVS_DATA_DIR>\gep-captures` (default `data\gep-captures`). It prints
`[capture] writing ...` when the first event arrives and a summary on shutdown.
Each line is an accepted ingest event; filter `type -eq 'gep.raw'` for the raw
GEP stream. The size cap closes the file instead of filling the disk. Captures
contain player names and PUUIDs; do not publish them unredacted.

## 3. OBS browser source checks

Add each route as a separate OBS Browser Source at 1920x1080:

```text
http://127.0.0.1:5173/live?groupCode=YOUR_GROUP
http://127.0.0.1:5173/leaderboard?groupCode=YOUR_GROUP
http://127.0.0.1:5173/agent-select?groupCode=YOUR_GROUP
http://127.0.0.1:5173/timeout?groupCode=YOUR_GROUP
http://127.0.0.1:5173/autoswitch?groupCode=YOUR_GROUP
```

The overlay default is same-origin `ws(s)://<page-host>/broadcast`. Vite proxies that path to
`ws://127.0.0.1:3001`; the built Server-hosted pages use the admin server's `/broadcast` gateway.
For a static-hosted overlay on another origin, append `&server=wss://SERVER/broadcast` (or
`ws://SERVER:3001` only for local HTTP).

Check:

1. Transparent background, no scrollbars, no browser chrome.
2. `/live`: topbar sits flush at `y=0`, leaves a transparent `124×40` window at `y=22..62` for Riot's timer, keeps `ROUND X` above that window, and shows 1, 2, or 3 series pips per team for BO1/BO3/BO5. The center base color is `#0c151e`, matching the timer background. Five cards on each side; dead cards use the full-size grayscale portrait cropped at the 56px line, with no `DEAD` text label; missing agent/weapon/armor/credits/KDA/ult render as designed placeholders, never `null`/`NaN` or broken images. Set `OBVS_USE_CUSTOM_TIMER=1` to fill the window and draw the overlay timer instead. The round label advances only when `shopping` begins.
2b. Spike planted: the timer window becomes solid topbar color, the white attack spike/arrow below the bar disappears, and a red `#ff4655` spike icon appears in the timer space. As soon as `round_phase=end` arrives, the red icon is replaced by the normal timer window and white attack indicator; it does not wait for the next buy. The Client samples the game's timer text with `desktopCapturer`; the observer should be borderless/windowed. The sampler follows the Valorant window, so a secondary monitor or a different game resolution is supported; only one monitor contains the game. Automatic detection is enabled unless `OBVS_SPIKE_DETECTION=0`.
3. `/leaderboard`: five economy rows per side; net buy spend (sells refund), credits, weapon, armor, KDA, and the segmented ult ring; missing player uses `PLAYER`, `—`, and `?`. The leaderboard starts when `round_phase=shopping` begins, not at the round-win screen.
4. `/timeout`: tactical timeout shows `TIMEOUT`, the countdown, the round total, and the calling team's remaining dots. On the first timeout both orbs show and the innermost pulses; on the second one orb pulses; the pulse is 2s. Pressing the same team's timeout hotkey again ends the timeout early. A tech pause shows only `TECH PAUSE` with no timeout dots. No active pause shows `TIMEOUT` and `--:--`.
5. `/agent-select`: ten `177×410` cards in two five-card groups with a centre gap and a bottom screen gap; role badges use the supplied white circular class symbols, right-team labels align right, and card art is not mirrored between sides. Locked cards are full colour; unlocked/no-pick cards are grayscale/undecided. The topbar keeps `AGENT SELECT` with an `1:20` (80s) countdown anchored to the scene start; agent-lock updates must not restart it.
6. `/autoswitch`: starts on agent select when `scene=agent_select`/round 0; switches to timeout on a pause; keeps `/live` through the post-round screen and switches to the leaderboard when the buy phase starts; starts its 3s crossfade 13s before combat and is fully live 10s before combat. The topbar stays opaque when both pages have it. Use `?fixture=leaderboard`: the timer starts at 20s, the fade begins around 7s, and by about 10s the leaderboard is gone.
7. Press `f` in the OBS Interact window of one source. Every source subscribed to the same group flips left/right columns; colors, side labels, and the spike arrow stay tied to the actual side. Reload one source and confirm it inherits the flip from the next snapshot.
8. Stop the Server. After the socket closes, the last frame stays visible and `SIGNAL LOST // RECONNECTING` appears. Start the Server again; the next snapshot clears the banner without reloading.
9. Remove `groupCode` from the URL. The designed `GROUP CODE REQUIRED` panel appears instead of a blank page.

## 4. Server integration spot-check

Use the existing ingest test path or the Client to publish a match for the group. Confirm the Broadcast snapshot includes:

```json
{
  "match": {
    "scene": "in_game",
    "round": {
      "phaseEndsAt": "...",
      "roundStartsAt": "...",
      "buyStartsAt": "..."
    }
  },
  "display": { "flipSides": false, "customTimer": false }
}
```

The server computes phase times from `round`/`spike` events (30s buy, 45s first buy of a half, 99s combat, 45s after a plant, 7s post-round), shifts them for tactical timeouts and tech pauses, derives net per-player buy spend from the first buy-phase balance (sells refund, combat freezes it), and accepts `display.flip` and `ping` control frames on the Broadcast socket.

### Team identity and custom-game end

Set `OBVS_ADMIN_KEY` in the Server environment (and optionally `OBVS_ADMIN_PORT`). In the Client
settings window, enter the same admin key and the config API URL, save, then use **Team identity**
to load, edit, and save each team's name, tricode, and logo. The logo button uploads a local
PNG/JPEG/WebP under 2 MB; the Server returns a public immutable URL that the overlay loads. The
**Series** section saves BO1/BO3/BO5 and can start a new Series with each team's existing map wins;
the format controls whether the topbar shows 1, 2, or 3 pips per team.

For a custom game, let GEP run through `round_phase=game_end`. The Client waits two seconds for
the final `match_score`, then records the map. If the final screen is reached without an automatic
end, press the **End map** hotkey (default `Control+Shift+5`) or call
`POST /groups/<code>/end-map` with the admin key. Confirm the Series records the map and the next
map starts a fresh Match.

## 4b. Ten-player custom BO3 checklist

Run one complete BO3 with ten players and record the result:

1. Agent select: all ten names appear, agents update from unlocked to locked, teammates and
   opponents are on opposite sides. The topbar countdown starts at `1:20` from the scene start
   and must not restart when an agent locks. GEP roster entries do not carry a team ID, so the
   local team starts on the default side until the first scoreboard/team update corrects it.
2. In game: five cards per side; KDA, credits, armor, weapon, ultimate points, alive/dead, and
   spike carrier update from GEP. Round wins and the topbar score match the game. The topbar
   leaves Riot's timer visible by default; set `OBVS_USE_CUSTOM_TIMER=1` to draw the overlay one.
3. After a round win, `/live` stays visible through the post-round screen; `/leaderboard` starts
   only when the buy phase starts. Buy spend is net: buying, selling, and rebuying must not
   accumulate the sold item. After round 12 sides swap, but Team 1/Team 2 and scores do not.
4. Combat timer: compare the topbar with the in-game clock; it should match within a second
   (99-second GEP combat window). A manual tech pause or timeout should freeze the topbar;
   GEP itself provides no pause signal, so the hotkey is required. The first timeout shows both
   orbs with the innermost pulsing; the second shows one. Pressing the same team's hotkey again
   ends the timeout early.
5. Spike plant: when the Riot timer text disappears during combat, the Client should send
   `spike_planted` after about one second. Confirm the topbar fills the timer window, hides the
   white attack indicator, and shows the red spike; at `round_phase=end` the timer window and
   white attack indicator return immediately, without waiting for the next buy. Repeat with the
   game on a secondary monitor and at a different resolution; the sampler follows the Valorant
   window and scales the timer area.
6. End of map: `round_phase=game_end` waits two seconds for the final score (for example,
   `13-5`), then records the map. If it does not, press the End map hotkey or use
   `POST /groups/<code>/end-map`. Confirm the Series shows the map winner and the next map starts
   with a fresh Match.
7. After map 2 or 3, confirm the Series wins, `decided` state, and 1/2/3 topbar pips for
   BO1/BO3/BO5. If the automatic `game_end` stop is missed, press End map while the final score
   is still visible.
8. Restart the Server mid-match. The Client should recover without restarting: it retries a
   stale secret, or use **Clear stuck match** if an old Client still holds the group code.

## 5. Title-safe and exclusion rectangles

The approved design uses full-bleed side cards and a full-width bottom scoreboard, so the global 5%
inset is intentionally not applied to those elements. Keep these zones clear when placing the
overlay over a game feed:

- top-left `0..480 x 0..240` — minimap
- top-right `1440..1920 x 0..240` — kill feed
- top-center `520..1400 x 0..180` — scorebar

Text and icons inside the cards, rows, and panels carry internal padding; do not place additional
content tighter than 16px to the card/panel edge.

## 6. Known deferred items

Per the approved plan, tournament backdrop, sponsor rotation, watermark, toasts, live round-win
banners, map veto, playercams, and CV layouts remain extension points.
