# T5 recovery and hotkey verification

Manual checks for US.6 (#7) and task T5 (#30). The automated suite covers the
Client state machine, outbox, backoff, replay, and status text; this checklist
covers the two things it cannot prove: Electron global hotkeys while Valorant
has OS focus, and the visible 250 ms confirmation.

## Prerequisites

- Windows with Valorant installed.
- Node.js 22 or newer and npm.
- A second terminal for the Server.
- Run everything from the repository root in PowerShell.

## Automated checks

```powershell
git fetch origin
git switch fix/t5-recovery-verification
git pull --ff-only
npm ci
npm run build
npm test
npm run typecheck
```

Expected: all workspace tests pass, including all Client tests on Windows. The
outbox file-mode assertion is skipped on Windows because Windows does not expose
POSIX mode bits; the per-user profile ACL guards the file there.

## Start the Server and Client

Terminal A (Server):

```powershell
npm run dev -w @obvs/server
```

If port 3000 is busy, set a different port and use it in the Client URL:

```powershell
$env:OBVS_PORT = '3100'
npm run dev -w @obvs/server
```

Terminal B (Client):

```powershell
$env:OBVS_ALLOW_INSECURE_URL = '1'
npm run dev -w @obvs/client
```

In the Client settings window:

- Server URL: `http://127.0.0.1:3000` (or your `OBVS_PORT`).
- Group code: `t5-manual`.
- Display name: your name.
- Leave the auth key blank unless you set `OBVS_AUTH_KEY` on the Server; if you
  did, enter the same value here.
- Keep the default hotkeys for the first run:
  `Control+Shift+1` (tech pause), `Control+Shift+2` (left timeout),
  `Control+Shift+3` (right timeout), `Control+Shift+4` (spike planted),
  `Control+Shift+5` (end map).

Save, then connect. Start a custom game and enter agent select or a live round
so the session status is **Live**.

## Hotkeys while Valorant has focus

1. Bring Valorant to the foreground.
2. Press each of the five hotkeys.
3. Confirm the toast appears in the bottom-right corner and the game keeps
   focus. The expected text is:
   - Tech pause: `Tech pause toggled`
   - Left timeout: `Left timeout sent`
   - Right timeout: `Right timeout sent`
   - Spike planted: `Spike planted sent`
   - End map: `Map ended` (only with a live match)
4. Confirm the Server terminal logs a `manual` event for the first four presses
   and a `match.end` event for End map.
5. Confirm the toast is visible immediately. The automated test proves the
   callback and toast wiring, not on-screen latency. If you need hard evidence
   for the 250 ms requirement, record the screen at 120/240 fps and check that
   the first toast frame is within 250 ms of the keypress.

Optional conflict check: bind one hotkey to an accelerator already held by
another application, save, and confirm the Client rejects the save and keeps the
previous bindings active.

## No-active-match handling

1. Disconnect in the Client, or end the match and return to the main menu.
2. Confirm the session status is **Idle**.
3. Focus Valorant and press each hotkey.
4. Expected: the toast says `No active match`; no Server connection or event is
   created.

## Recovery

### 60-second outage

1. With the session **Live**, produce a few events (round changes or hotkey
   presses).
2. Simulate the outage:
   - Pure network blip: disable the active network adapter (admin PowerShell),
     wait 60 seconds, then enable it.
   - Harder case: stop the Server with `Ctrl+C`, wait 60 seconds, then start it
     again. This also exercises 4b (memory-only Server state).
3. While disconnected, confirm the Client shows **Reconnecting…** with text and
   an icon (open the settings window if it is behind the game).
4. Restore the connection and wait for the next retry (1 s, 2 s, 4 s, 8 s, then
   every 10 s).
5. Expected: status returns to **Live**; the buffered events reach the Server in
   capture order with no duplicates. If the Server restarted, it has no Match
   state; the Client resumes with its stored secret, the Server claims a fresh
   Match with a new secret, and the Client replays the outbox into it.
6. Check the Server log for the re-logon and the replayed events.

### Client crash and restart (AC.3)

1. With the session **Live**, kill the Client process (Task Manager or
   `Stop-Process`).
2. Start the Client again within 15 seconds:
   ```powershell
   $env:OBVS_ALLOW_INSECURE_URL = '1'
   npm run dev -w @obvs/client
   ```
3. Do not click Connect.
4. Expected: the Client restores the outbox, resumes with the stored Match
   Secret, and returns to **Live** within 15 seconds. Buffered events are
   replayed in order with no duplicates.

### Match ends during an outage

1. While disconnected from the Server, end the match in Valorant.
2. Expected: the Client stops retrying, returns to **Idle**, and discards the
   Match Secret and outbox. No further reconnection attempts appear in the
   Client or Server logs. The outbox is `outbox.json` in the Electron userData
   folder, next to `settings.json` (on Windows usually under `%APPDATA%`).

## Starting the next match

After a match ends, the same group code is reusable. The Client discards the
old secret at match end, and the next logon replaces the ended Match with a
fresh one. No Server restart or new group code is needed.

## Evidence

Record the date, Windows version, Valorant build, Client commit, and result.

| Check | Expected | Result |
| --- | --- | --- |
| `npm test` on Windows | all pass | |
| Four hotkeys with Valorant focused | toast text + manual event, focus retained | |
| 250 ms confirmation | toast visible within 250 ms | |
| No active match | `No active match`, no event | |
| 60 s outage | Reconnecting text/icon, ordered replay, no duplicates | |
| Client restart | auto-resume within 15 s | |
| Server restart | fresh Match, new secret, outbox replay | |
| Match end during outage | stops retrying, secret discarded | |
| Hotkey conflict | save rejected, old bindings kept | |
