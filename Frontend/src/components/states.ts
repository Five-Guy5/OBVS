import { div, span } from "../ui/dom.js";
import { signalIcon } from "../ui/icons.js";
import type { ConnectionState } from "../data/store.js";

export function waitingPanel(title: string, detail: string): HTMLElement {
  return div(
    "state-panel",
    span("state-kicker", "OBVS // OVERLAY"),
    span("state-title", title),
    span("state-detail", detail),
  );
}

export function configPanel(): HTMLElement {
  return div(
    "state-panel config-panel",
    span("state-kicker", "OBVS // OVERLAY"),
    span("state-title", "GROUP CODE REQUIRED"),
    span("state-detail", "Add ?groupCode=<your-group> to this browser source URL."),
    span("state-detail muted", "Optional: &server=ws://127.0.0.1:3001"),
  );
}

export function connectionBadge(state: ConnectionState): HTMLElement {
  const visible = state === "stale";
  const badge = div(`connection-badge${visible ? " visible" : ""}`);
  badge.append(signalIcon("connection-icon"), span("connection-text", "SIGNAL LOST // RECONNECTING"));
  return badge;
}
