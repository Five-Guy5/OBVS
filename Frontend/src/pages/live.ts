import type { BroadcastSnapshot } from "@obvs/protocol";

import type { SnapshotStore } from "../data/store.js";
import { orderedTeams } from "../state/order.js";
import { div } from "../ui/dom.js";
import { playerCard } from "../components/player-card.js";
import { renderTopbar } from "../components/topbar.js";
import { waitingPanel } from "../components/states.js";

export function buildLive(snapshot: BroadcastSnapshot, store: SnapshotStore, now: number): HTMLElement {
  const page = div("page live-page");
  page.append(renderTopbar(snapshot, store, now));

  const ordered = orderedTeams(snapshot);
  if (ordered === null) {
    page.append(waitingPanel("WAITING FOR MATCH", "The overlay will appear when Broadcast reports a live match."));
    return page;
  }

  const left = div("live-cards live-cards-left");
  const right = div("live-cards live-cards-right");
  for (const player of ordered.left.players) {
    left.append(playerCard(player, ordered.left, "left"));
  }
  for (const player of ordered.right.players) {
    right.append(playerCard(player, ordered.right, "right"));
  }

  page.append(left, right);
  return page;
}
