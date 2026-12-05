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
  const timeoutSide = pause?.kind === "timeout"
    ? ordered.left.teamId === pause.teamId
      ? "left"
      : ordered.right.teamId === pause.teamId
        ? "right"
        : null
    : null;

  const band = div("timeout-band");
  const left = div("timeout-team timeout-team-left");
  const right = div("timeout-team timeout-team-right");
  left.append(teamBlock(ordered.left, "left", snapshot, timeoutSide === "left", !tech));
  right.append(teamBlock(ordered.right, "right", snapshot, timeoutSide === "right", !tech));

  const leftRows = div("timeout-rows timeout-rows-left");
  const rightRows = div("timeout-rows timeout-rows-right");
  for (const player of ordered.left.players) {
    leftRows.append(timeoutRow(player, ordered.left, "left"));
  }
  for (const player of ordered.right.players) {
    rightRows.append(timeoutRow(player, ordered.right, "right"));
  }

  const center = div("timeout-center");
  center.append(span("timeout-label", label));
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

  band.append(left, leftRows, center, rightRows, right);
  page.append(band);
  return page;
}

function teamBlock(
  team: TeamSnapshot,
  side: "left" | "right",
  snapshot: BroadcastSnapshot,
  active: boolean,
  showDots: boolean,
): HTMLElement {
  const used = snapshot.match?.timeoutsUsed[team.teamId] ?? 0;
  const allowed = snapshot.production.timeout.countsPerTeam;
  const remaining = Math.max(0, allowed - used);
  const dots = div("timeout-team-dots");
  const filled: number[] = [];

  if (showDots) {
    for (let index = 0; index < allowed; index += 1) {
      const dot = span(index < remaining ? "timeout-dot filled" : "timeout-dot");
      dots.append(dot);
      if (index < remaining) {
        filled.push(index);
      }
    }

    if (active && filled.length > 0) {
      const index = side === "left" ? filled[filled.length - 1]! : filled[0]!;
      dots.children[index]?.classList.add("active");
    }
  }

  return div(
    "timeout-team-block",
    teamMark(team, "timeout-team-mark"),
    span("timeout-team-rounds", String(team.roundsWon)),
    ...(showDots ? [dots] : []),
  );
}

function timeoutRow(
  player: PlayerSnapshot,
  team: TeamSnapshot,
  side: "left" | "right",
): HTMLElement {
  const asset = agentFor(player.agent);
  const row = div(`timeout-row ${side} side-${team.side}`);
  row.append(
    asset === null
      ? span("timeout-agent-empty", "?")
      : img(asset.icon, "timeout-agent", asset.name),
    span("timeout-name", displayName(player.name)),
    span("timeout-kda", formatKda(player.kda)),
    ultRing(player.ult, asset?.ult ?? null, 44),
  );
  return row;
}
