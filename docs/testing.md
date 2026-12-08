# Testing and verification

## Full checks

From the repository root after `npm install`:

```powershell
npx playwright install chromium   # one time
npm test
npm run typecheck
npm run typecheck:playwright -w @obvs/frontend
npm run build
npm run test:ui
npm run test:e2e
```

The E2E suite starts its own Server on ports `3200–3202`, uses a temporary data directory, and serves the built Frontend. Run `npm run build` first.

Playwright is a Frontend dev dependency. If `typecheck:playwright`, `test:ui`, or `test:e2e` reports a missing `@playwright/test`, run `npm install` (without `--omit=dev`) and install the browser once with `npx playwright install chromium`.

If every Playwright test fails before rendering, check the first error in `Frontend/playwright-report/index.html` or run one spec with `--reporter=list`. The usual causes are a missing Chromium install, port `4175` already in use, or Vite failing to start; the tests themselves are not 115 independent UI failures in that case.

```powershell
npm run test:ui -w @obvs/frontend -- --reporter=list test/visual/pages.spec.ts
```

If port `4175` is occupied by a stale test server:

```powershell
Get-NetTCPConnection -LocalPort 4175 -ErrorAction SilentlyContinue
# Stop the reported owning process only after confirming it is a leftover Vite process.
Stop-Process -Id <OwningProcess>
```

## Unit and integration tests

- `Protocol/test` — protocol fixtures and version gates.
- `Server/test` — ingest, reducer, Broadcast, config/series, corrections, observability, static hosting, WebSocket gateway, status.
- `Client/tests` — GEP adapter, session/recovery, settings, log, timer detection.
- `Frontend/test` — overlay selectors and admin pure logic (URLs, validation, diff, history, fixtures).

## Visual suites

```powershell
npm run test:ui -w @obvs/frontend
```

This starts Vite on `127.0.0.1:4175` and runs:

- Overlay page/card/layout suites. Gallery: `Frontend/test-results/ui/index.html`.
- Admin fixture screens at 1920×1080, 1440×900, and 1280×800 with geometry checks. Gallery: `Frontend/test-results/admin/index.html`.
- Playwright report: `Frontend/playwright-report/index.html`.

The suite checks console errors, horizontal overflow, sidebar widths, preview 16:9 geometry, overlay fixture routes, and image/font readiness. It does not use pixel-diff baselines; screenshots are attached to the report and gallery for review against `Frontend/designs`.

## Admin E2E

```powershell
npm run test:e2e -w @obvs/frontend
```

Covers:

- unauthenticated denial and wrong-key error
- login with the admin key
- group creation, config CRUD, logo upload, two-group isolation
- validation, export, import, malformed-import rejection
- same-origin `/ingest` logon and `/broadcast` snapshots
- live preview update without restart
- Monitoring Observer/status/logs and Client-log download
- Series end-map recording, correction, deletion, Match-removal persistence, new Series with starting wins, Series deletion
- Overlays URLs/previews

## Manual admin/config/series flow (PowerShell)

Start from the repository root after `npm install` and `Copy-Item .env.example .env`, with the local values from `README.md`.

Terminal 1:

```powershell
npm run build -w @obvs/protocol
npm run dev -w @obvs/server
```

Terminal 2:

```powershell
npm run dev -w @obvs/frontend -- --host 127.0.0.1 --port 5173
```

Open `http://127.0.0.1:5173/admin`, sign in with any username and `local-admin-key`, then:

1. Create group `obvs-demo` from Dashboard; save team names/tricodes and a BO3 format in Configure.
2. Open the fixture screens listed above and check the rendered layout at 1920×1080, 1440×900, and 1280×800.
3. Start the Client settings window in Terminal 3, save `ws://127.0.0.1:3000`, `obvs-demo`, any display name, blank auth key, `http://127.0.0.1:3002`, and `local-admin-key`; click **Connect**.
4. Confirm Dashboard/Monitoring show the Observer and active Match. Without GEP, the overlay waits for game data.
5. Record a map and test Series editing:

```powershell
$headers = @{ Authorization = "Bearer local-admin-key" }
Invoke-RestMethod -Method Post `
  -Uri "http://127.0.0.1:3002/groups/obvs-demo/end-map" `
  -Headers $headers
```

Open `http://127.0.0.1:5173/admin/series?group=obvs-demo`. The recorded map row can be corrected (confirm), deleted (confirm), and used as a starting-win Series via New Series. Delete Series should clear it.

6. In Configure → Format, export JSON, create a second group `obvs-copy`, import the file, review the diff, and apply. Change a field in `obvs-copy` and confirm `obvs-demo` did not change. Import a file containing `{"format":"wrong"}` and confirm the rejection dialog and unchanged config.
7. Check the same-origin production hosting:

```powershell
npm run build
npm start -w @obvs/server
```

Open `http://127.0.0.1:3002/admin` and `http://127.0.0.1:3002/live?groupCode=obvs-demo`. The overlay uses same-origin `/broadcast`; the admin server proxies it to Broadcast. With `OBVS_ALLOW_INSECURE_URL=1`, the Client can use `ws://127.0.0.1:3002/ingest` and admin URL `http://127.0.0.1:3002`.

## Manual Windows checklist

1. Start the Server and Vite Frontend; open `/admin` and log in with any username + `OBVS_ADMIN_KEY`.
2. Open each admin fixture URL and check the layout at 1920/1440/1280.
3. Start `npm run dev -w @obvs/client` with `OW_DEV_KEY=` blank; save local settings and click Connect. Confirm the admin Monitoring shows the Observer and active Match. Confirm the overlay shows a waiting/empty state because GEP is unavailable.
4. Run the overlay fixtures and compare the live/agent-select/timeout/leaderboard/autoswitch screens.
5. In production, repeat with `OW_DEV_KEY`, Overwolf, and Valorant on the Observer PC; confirm GEP events populate the overlay and admin status.
6. Add the copied Overlay URLs to OBS at 1920×1080 and confirm transparency, no scrollbars, and live updates.

## CI

`.github/workflows/ci.yml` runs the workspace tests, builds every package, typechecks, and runs the Playwright UI suite. The admin E2E step runs after the build.
