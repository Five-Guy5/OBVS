import type { BroadcastSnapshot, PlayerSnapshot, TeamSnapshot } from "@obvs/protocol";

import type { SnapshotStore } from "../data/store.js";
import { agentFor } from "../assets/catalog.js";
import { displayName, formatKda, formatTimer } from "../state/format.js";
import { orderedTeams } from "../state/order.js";
import { timeoutTimer } from "../state/timing.js";
import { div, img, span } from "../ui/dom.js";
import { teamMark } from "../components/team-mark.js";
import { ultRing } from "../components/ult-meter.js";
import { waitingPanel } from "../components/states.js";

export function buildTimeout(snapshot: BroadcastSnapshot, store: SnapshotStore, now: number): HTMLElement {
  const page = div("page timeout-page");
  const ordered = orderedTeams(snapshot);

  if (ordered === null) {
    page.append(waitingPanel("TIMEOUT", "No live match is available for this group code."));
    return page;
  }

  const pause = snapshot.match?.pause ?? null;
  const tech = pause?.kind === "tech";
  const noPause = pause === null;
  const label = tech ? "TECH PAUSE" : "TIMEOUT";

  const band = div("timeout-band");
  const left = div("timeout-team timeout-team-left");
  const right = div("timeout-team timeout-team-right");
  left.append(teamBlock(ordered.left, "left", snapshot));
  right.append(teamBlock(ordered.right, "right", snapshot));

  const leftRows = div("timeout-rows timeout-rows-left");
  const rightRows = div("timeout-rows timeout-rows-right");
  for (const player of ordered.left.players) {
    leftRows.append(timeoutRow(player, ordered.left, "left"));
  }
  for (const player of ordered.right.players) {
    rightRows.append(timeoutRow(player, ordered.right, "right"));
  }

  const center = div("timeout-center");
  center.append(
    span("timeout-kicker", tech ? "MATCH PAUSED" : "TACTICAL PAUSE"),
    span("timeout-label", label),
  );
  if (!tech) {
    const timer = span(
      "timeout-timer",
      noPause ? "--:--" : formatTimer(timeoutTimer(snapshot, store.receivedAt, now, store.stale)),
    );
    if (!noPause) {
      timer.dataset.timer = "timeout";
    }
    center.append(timer);
  }
  if (tech) {
    center.append(span("timeout-copy", "Play will resume when the Observer clears the pause."));
  }

  band.append(left, leftRows, center, rightRows, right);
  page.append(band);
  return page;
}

function teamBlock(
  team: TeamSnapshot,
  side: "left" | "right",
  snapshot: BroadcastSnapshot,
): HTMLElement {
  const used = snapshot.match?.timeoutsUsed[team.teamId] ?? 0;
  const allowed = snapshot.production.timeout.countsPerTeam;
  return div(
    `timeout-team-block timeout-team-block-${side}`,
    teamMark(team, "timeout-team-mark"),
    span("timeout-team-name", team.name || team.tricode || "—"),
    span("timeout-team-rounds", String(team.roundsWon)),
    span("timeout-team-rounds-label", "ROUNDS"),
    span("timeout-team-timeouts", `${used} / ${allowed} TIMEOUTS`),
  );
}

function timeoutRow(
  player: PlayerSnapshot,
  team: TeamSnapshot,
  side: "left" | "right",
): HTMLElement {
  const asset = agentFor(player.agent);
  const row = div(`timeout-row ${side} side-${team.side}`);
  row.style.backgroundImage = `url("/assets/ui/leaderboard/${team.side}.png")`;
  row.append(
    asset === null
      ? span("timeout-agent-empty", "?")
      : img(asset.icon, "timeout-agent", asset.name),
    div(
      "timeout-player",
      span("timeout-name", displayName(player.name)),
      span("timeout-kda", formatKda(player.kda)),
    ),
    ultRing(player.ult, asset?.ult ?? null, 44),
  );
  return row;
}
