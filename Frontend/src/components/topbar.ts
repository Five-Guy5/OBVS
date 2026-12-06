import type { BroadcastSnapshot, TeamSnapshot } from "@obvs/protocol";

import { displayRoundLabel, isAgentSelect, topbarTimer } from "../state/timing.js";
import { attackingTeamId, orderedTeams } from "../state/order.js";
import { formatTimer } from "../state/format.js";
import { div, img, span } from "../ui/dom.js";
import { teamMark } from "./team-mark.js";
import type { SnapshotStore } from "../data/store.js";

const SPIKE_ICON = "/assets/icons/spike-attack.png";
const PLANTED_SPIKE_ICON = "/assets/icons/spike-planted.png";
const WIN_PIP = "/assets/icons/map-win.png";
const EMPTY_PIP = "/assets/icons/map-undecided.png";

export function renderTopbar(snapshot: BroadcastSnapshot, store: SnapshotStore, now: number): HTMLElement {
  const agentSelect = isAgentSelect(snapshot);
  const customTimer = snapshot.display?.customTimer ?? false;
  const final = snapshot.match?.round.phase === "game_end";
  const roundEnded = snapshot.match?.round.phase === "end";
  const status = snapshot.match?.spike?.status;
  const planted = !agentSelect && !final && !roundEnded &&
    (status === "planted" || status === "defused" || status === "detonated");
  const riotTimer = !agentSelect && !customTimer && !final && !planted;
  const root = div(`topbar${riotTimer ? " use-riot-timer" : ""}${planted ? " spike-planted" : ""}`);
  const match = snapshot.match;

  if (match === null) {
    return root;
  }

  const ordered = orderedTeams(snapshot);
  if (ordered === null) {
    return root;
  }

  const attacking = attackingTeamId(snapshot) ?? 0;
  const leftAttacker = ordered.left.teamId === attacking;

  root.append(div(`topbar-bg${leftAttacker ? " mirror" : ""}`));
  root.append(teamBlock(ordered.left, "left"));
  root.append(teamBlock(ordered.right, "right"));

  const center = div("topbar-center");
  center.append(
    span(
      final ? "topbar-round topbar-final" : "topbar-round",
      agentSelect ? "AGENT SELECT" : displayRoundLabel(snapshot),
    ),
  );

  if (planted) {
    const icon = div("topbar-planted-spike");
    icon.append(img(PLANTED_SPIKE_ICON, "planted-spike-icon", "Spike planted"));
    center.append(icon);
  } else if (!final && (agentSelect || customTimer)) {
    const timer = span("topbar-timer", formatTimer(topbarTimer(snapshot, store.receivedAt, now, store.stale)));
    timer.dataset.timer = "topbar";
    center.append(timer);
  }

  root.append(center);
  root.append(pips(snapshot, ordered.left, "topbar-pips topbar-pips-left", "left"));
  root.append(pips(snapshot, ordered.right, "topbar-pips topbar-pips-right", "right"));

  if (!agentSelect && match.round.phase !== "game_end" && !planted) {
    const spike = div(`topbar-spike${leftAttacker ? " left" : ""}`);
    spike.append(img(SPIKE_ICON, "spike-icon", "Attacking side"));
    root.append(spike);
  }

  return root;
}

function teamBlock(team: TeamSnapshot, side: "left" | "right"): HTMLElement {
  const block = div(`topbar-team topbar-team-${side}`);
  block.append(
    teamMark(team, "topbar-team-mark"),
    div("topbar-team-identity", span("topbar-tricode", team.tricode || team.name || "—")),
    span("topbar-score", String(team.roundsWon)),
  );
  return block;
}

function pips(
  snapshot: BroadcastSnapshot,
  team: TeamSnapshot,
  className: string,
  side: "left" | "right",
): HTMLElement {
  const root = div(className);
  const required = snapshot.production.seriesFormat === "BO5"
    ? 3
    : snapshot.production.seriesFormat === "BO3" ? 2 : 1;
  const won = snapshot.series.wins[team.teamId] ?? 0;

  for (let index = 0; index < required; index += 1) {
    // The innermost pip is the last slot on the left and the first on the right.
    const lit = side === "left" ? index >= required - won : index < won;
    root.append(img(lit ? WIN_PIP : EMPTY_PIP, lit ? "pip won" : "pip", ""));
  }

  return root;
}
