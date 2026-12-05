import type { BroadcastSnapshot } from "@obvs/protocol";

import type { SnapshotStore } from "../data/store.js";
import { div, span } from "../ui/dom.js";
import { formatTimer } from "../state/format.js";
import { timeoutTimer, topbarTimer, type RouteView } from "../state/timing.js";
import { waitingPanel } from "../components/states.js";
import { buildLive } from "./live.js";
import { buildLeaderboard } from "./leaderboard.js";
import { buildTimeout } from "./timeout.js";
import { buildAgentSelect } from "./agent-select.js";

export type PageType = RouteView;

export class Page {
  readonly el = div("page-layer");
  #snapshot: BroadcastSnapshot | null = null;

  constructor(
    readonly type: PageType,
    private readonly store: SnapshotStore,
  ) {}

  update(snapshot: BroadcastSnapshot | null, now: number): void {
    this.#snapshot = snapshot;
    this.el.replaceChildren(renderPage(this.type, snapshot, this.store, now));
  }

  updateTimers(now: number): void {
    if (this.#snapshot === null) {
      return;
    }

    const snapshot = this.#snapshot;
    for (const node of this.el.querySelectorAll<HTMLElement>("[data-timer]")) {
      const kind = node.dataset.timer;
      if (kind === "topbar") {
        node.textContent = formatTimer(topbarTimer(snapshot, this.store.receivedAt, now, this.store.stale));
      } else if (kind === "timeout") {
        node.textContent = formatTimer(timeoutTimer(snapshot, this.store.receivedAt, now, this.store.stale));
      }
    }
  }
}

export function renderPage(
  type: PageType,
  snapshot: BroadcastSnapshot | null,
  store: SnapshotStore,
  now: number,
): HTMLElement {
  if (type === "idle" || snapshot === null) {
    return idlePage(store);
  }

  switch (type) {
    case "live":
      return buildLive(snapshot, store, now);
    case "leaderboard":
      return buildLeaderboard(snapshot, store, now);
    case "timeout":
      return buildTimeout(snapshot, store, now);
    case "agent-select":
      return buildAgentSelect(snapshot, store, now);
  }
}

function idlePage(store: SnapshotStore): HTMLElement {
  const state = store.state;
  const title = state === "connecting" ? "CONNECTING TO BROADCAST" : "WAITING FOR MATCH";
  const detail = state === "stale"
    ? "The Broadcast connection was lost. Retrying automatically."
    : "The overlay will appear when Broadcast reports a live match.";
  return div("page idle-page", waitingPanel(title, detail), span("idle-hint", "OBVS v1 // NO CV"));
}
