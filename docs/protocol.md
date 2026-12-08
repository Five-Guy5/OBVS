# Protocol

`@obvs/protocol` is the single source of wire shapes for ingest events and Broadcast snapshots. Consumers import from the package; do not copy shapes into an app.

## Versioning

- `PROTOCOL_VERSION` is the wire version (currently `1`).
- `SUPPORTED_INGEST_VERSIONS` gates logons before event parsing.
- The Server accepts at least the previous schema version.
- Additive optional fields are allowed in v1; consumers treat missing fields as absent.
- Breaking changes add `Protocol/src/v2/`, keep the previous version supported, and re-export the current shapes.

The Server also gate-checks the Client package version; update the supported Client version list when the Client version changes.

## Ingest

The Client sends logon, typed GEP-derived events (`match.info`, `roster`, `scoreboard`, `score`, `round`, `spike`, `kill`, `observing`, `shop`, `scene`, `match.end`), manual events, raw GEP pass-through, frames, and Client log uploads. Every event has an idempotent `eventId` and a capture timestamp. The Server applies events in capture order and ignores duplicates.

## Broadcast

The Server pushes full-state snapshots on change, at most ~10 Hz per group. Snapshots include match state, series state, production config, capabilities, and display preferences. Auth keys and Match Secrets never appear in snapshots.

Overlay pages subscribe to the same-origin `/broadcast?groupCode=<code>` WebSocket.

## Admin API

The admin HTTP API is not part of the wire protocol. Its response shapes are defined by `Server/src/status.ts`, `Server/src/admin.ts`, and related modules; the admin app mirrors the needed fields in `Frontend/src/admin/api-types.ts`. Update both sides together when changing the admin contract.
