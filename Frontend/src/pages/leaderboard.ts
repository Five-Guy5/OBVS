import type { BroadcastSnapshot } from "@obvs/protocol";

import type { SnapshotStore } from "../data/store.js";
import { orderedTeams } from "../state/order.js";
import { div } from "../ui/dom.js";
import { leaderboardRow } from "../components/leaderboard-row.js";
import { renderTopbar } from "../components/topbar.js";
import { waitingPanel } from "../components/states.js";

export function buildLeaderboard(snapshot: BroadcastSnapshot, store: SnapshotStore, now: number): HTMLElement {
  const page = div("page leaderboard-page");
  page.append(renderTopbar(snapshot, store, now));

  const ordered = orderedTeams(snapshot);
  if (ordered === null) {
    page.append(waitingPanel("WAITING FOR MATCH", "The economy board will appear when Broadcast reports a live match."));
    return page;
  }

  const board = div("leaderboard");
  const left = div("leaderboard-side leaderboard-left");
  const right = div("leaderboard-side leaderboard-right");
  for (const player of ordered.left.players) {
    left.append(leaderboardRow(player, ordered.left, "left"));
  }
  for (const player of ordered.right.players) {
    right.append(leaderboardRow(player, ordered.right, "right"));
  }

  board.append(left, right);
  page.append(board);
  return page;
}
