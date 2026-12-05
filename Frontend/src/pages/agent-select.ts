import type { BroadcastSnapshot } from "@obvs/protocol";

import type { SnapshotStore } from "../data/store.js";
import { orderedTeams } from "../state/order.js";
import { div } from "../ui/dom.js";
import { agentSelectCard } from "../components/agent-select-card.js";
import { renderTopbar } from "../components/topbar.js";
import { waitingPanel } from "../components/states.js";

export function buildAgentSelect(snapshot: BroadcastSnapshot, store: SnapshotStore, now: number): HTMLElement {
  const page = div("page agent-select-page");
  page.append(renderTopbar(snapshot, store, now));

  const ordered = orderedTeams(snapshot);
  if (ordered === null) {
    page.append(waitingPanel("AGENT SELECT", "The pick strip will appear when Broadcast reports a live lobby."));
    return page;
  }

  const strip = div("agent-select-strip");
  const left = div("agent-select-group agent-select-group-left");
  const right = div("agent-select-group agent-select-group-right");
  for (const player of ordered.left.players) {
    left.append(agentSelectCard(player, ordered.left, "left"));
  }
  for (const player of ordered.right.players) {
    right.append(agentSelectCard(player, ordered.right, "right"));
  }

  strip.append(left, right);
  page.append(strip);
  return page;
}
