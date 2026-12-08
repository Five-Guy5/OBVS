# Admin panel

The Config Panel and monitoring dashboard live at `/admin` on the Server origin. It is framework-free TypeScript, matching the overlay's design system.

## Access

The login screen asks for a username and the admin key. The username is a display name only; the password must equal `OBVS_ADMIN_KEY`. The key is validated against `GET /groups`, kept in `sessionStorage` for the tab, and sent as `Authorization: Bearer` on every API request. There are no accounts, no signup, and no password reset; the key is set by the Server operator in `.env`. **Forgot Password?** explains that.

Leaving the page or closing the tab keeps the key for the tab's lifetime; **Log out** clears it. A `401` from any request clears the session and returns to login.

## Architecture

The admin UI and overlay pages are served by the Server from one origin. The admin app fetches the admin API same-origin and previews overlays in same-origin iframes.

```
https://<origin>/admin                         admin app
https://<origin>/live, /autoswitch, ...        overlay pages
https://<origin>/groups, /status, /logs        admin API
wss://<origin>/broadcast                      gateway -> Broadcast :3001
wss://<origin>/ingest                         gateway -> Ingest :3000
```

The overlay's default Broadcast URL is same-origin `/broadcast`; no public Broadcast URL variable is used. The Server gateway forwards only the fixed paths to the local WebSocket servers.

## Screens

### Dashboard

Group picker and overview. Lists saved groups with config/series/active-Match state, a new-group code form, and live matches. Selecting a group opens Configure; the sidebar shows the selected group. The sidebar group button opens a dropdown of saved and live groups, switches the current page to the selected group in place, and links to Dashboard for group management. The selected group is stored in `?group=` and `sessionStorage`.

### Configure

- Live preview uses `/autoswitch` over the static Summit background.
- **Teams** tab: team name, tricode, starting side, logo upload/preview/remove, and player name overrides sourced from the current live roster. Existing overrides for players not in the roster remain editable under “Saved overrides”.
- **Format** tab: tournament name, BO1/BO3/BO5, timeout count 1/2/3, timeout duration slider.
- Save/Cancel appears in a sticky footer when the form is dirty. Navigation and browser close prompt before discarding.
- Inline validation maps Server `details` paths to fields.
- Import/Export is under Format. Export downloads the Server export; import validates the envelope, shows a field-level diff, and applies after confirmation. Malformed imports are rejected and current config is preserved.
- Logo uploads are sent to `/groups/<code>/assets`; the returned path is made absolute against the admin origin before saving.

The full `ProductionConfig` fields not rendered by the current overlay (tournament logo/backdrop, sponsors, watermark, toasts) are preserved on save and round-trip through import/export, but are not exposed as form controls. Colour branding has no field in the current `ProductionConfig` and is likewise out of scope for this panel; team identities/logos and the tournament name are the editable branding surface.

### Series

- Current Series preview and summary.
- Recorded maps list with per-map winner correction and delete, both with confirmation.
- “Team 1/2 Map Wins” selects starting wins for **New Series**; “New Series” applies them, with confirmation when a Series already exists.
- “Delete Series” confirms and surfaces the Server's `409` while a Match is held.
- Recorded results survive Match removal; Series persistence is handled by the Server.

### Overlays

Cards for Live Match, Agent Select, Timeout, Leaderboard, and Autoswitch. Each shows a same-origin copy-paste URL, a click-to-copy bar, an open link, and a 16:9 real-overlay preview over the Summit background. URLs need only `groupCode`.

### Monitoring

Polls `/status` and `/logs` every ~2 seconds. Shows active Matches, Observer state, overlay subscriber count, CV disabled/loading/ready/unreachable, event-rate and latency charts from local samples, scrollable logs with a level filter, and Client log export. Empty, loading, unreachable, and API-error states are designed.

## Preview composition

The preview is the real overlay route in a 1920×1080 iframe over the static `Frontend/src/admin/assets/summit.webp` image, scaled to a 16:9 container. Configure/Series use `/autoswitch`; Overlays previews each route. Preview iframes are non-interactive.

## Fixtures

DEV-only `?fixture=<name>`; no fixture code is included in the production build. Fixtures bypass the key so screens are directly viewable. Examples:

| Fixture | State |
| --- | --- |
| `login`, `login-error`, `login-loading` | Auth screens |
| `dashboard-empty`, `dashboard-groups`, `dashboard-live` | Dashboard |
| `configure-default`, `configure-saved`, `configure-invalid`, `configure-dirty` | Configure |
| `series-empty`, `series-maps`, `series-decided` | Series |
| `overlays` | All overlay previews |
| `monitoring-empty`, `monitoring-live`, `monitoring-disconnected` | Monitoring |
| `monitoring-cv-disabled`, `monitoring-cv-ready`, `monitoring-cv-unreachable`, `monitoring-errors` | CV/log states |
| `monitoring-loading`, `monitoring-api-error` | Loading/error |

Example:

```text
http://127.0.0.1:5173/admin/configure?fixture=configure-saved&group=mst-losr
```

The visual suite captures every fixture; the gallery is `Frontend/test-results/admin/index.html`.

## Security notes

- The admin key is the Server's bearer credential; do not share it or place it in URLs.
- Use TLS for any remote admin or Client access.
- The admin API should be exposed only on a trusted production network; the key rate limiter is per client address.
- No user-supplied HTML is injected; player and config text is rendered as text.
