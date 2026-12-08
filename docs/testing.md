# Testing and verification

## Full checks

From the repository root after `npm install`:

```powershell
npm test
npm run typecheck
npm run build
npm run test:ui -w @obvs/frontend
npm run test:e2e -w @obvs/frontend
```

The E2E suite starts its own Server on ports `3200–3202`, uses a temporary data directory, and serves the built Frontend. Run `npm run build` first.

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

## Manual Windows checklist

1. Start the Server and Vite Frontend; open `/admin` and log in with any username + `OBVS_ADMIN_KEY`.
2. Open each admin fixture URL and check the layout at 1920/1440/1280.
3. Start `npm run dev -w @obvs/client` with `OW_DEV_KEY=` blank; save local settings and click Connect. Confirm the admin Monitoring shows the Observer and active Match. Confirm the overlay shows a waiting/empty state because GEP is unavailable.
4. Run the overlay fixtures and compare the live/agent-select/timeout/leaderboard/autoswitch screens.
5. In production, repeat with `OW_DEV_KEY`, Overwolf, and Valorant on the Observer PC; confirm GEP events populate the overlay and admin status.
6. Add the copied Overlay URLs to OBS at 1920×1080 and confirm transparency, no scrollbars, and live updates.

## CI

`.github/workflows/ci.yml` runs the workspace tests, builds every package, typechecks, and runs the Playwright UI suite. The admin E2E step runs after the build.
