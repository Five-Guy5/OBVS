import type { BroadcastSnapshot, TeamSnapshot } from "@obvs/protocol";

import { displayRoundLabel, isAgentSelect, topbarTimer } from "../state/timing.js";
import { attackingTeamId, orderedTeams } from "../state/order.js";
import { formatTimer } from "../state/format.js";
import { div, img, span } from "../ui/dom.js";
import { teamMark } from "./team-mark.js";
import type { SnapshotStore } from "../data/store.js";

const SPIKE_ICON = "/assets/icons/spike-attack.png";
const WIN_PIP = "/assets/icons/map-win.png";
const EMPTY_PIP = "/assets/icons/map-undecided.png";

export function renderTopbar(snapshot: BroadcastSnapshot, store: SnapshotStore, now: number): HTMLElement {
  const root = div("topbar");
  const match = snapshot.match;

  if (match === null) {
    return root;
  }

  const ordered = orderedTeams(snapshot);
  if (ordered === null) {
    return root;
  }

  const agentSelect = isAgentSelect(snapshot);
  const attacking = attackingTeamId(snapshot) ?? 0;
  const leftAttacker = ordered.left.teamId === attacking;
  const frozen = store.stale;

  root.append(div(`topbar-bg${leftAttacker ? " mirror" : ""}`));
  root.append(teamBlock(ordered.left, "left"));
  root.append(teamBlock(ordered.right, "right"));

  const center = div("topbar-center");
  const final = match.round.phase === "game_end";
  center.append(
    span(
      final ? "topbar-round topbar-final" : "topbar-round",
      agentSelect ? "AGENT SELECT" : displayRoundLabel(snapshot),
    ),
  );

  if (!agentSelect && !final) {
    const timer = span("topbar-timer", formatTimer(topbarTimer(snapshot, store.receivedAt, now, frozen)));
    timer.dataset.timer = "topbar";
    center.append(timer);
  }

  root.append(center);

  if (snapshot.production.seriesFormat !== "BO1") {
    root.append(pips(snapshot, ordered.left, "topbar-pips topbar-pips-left"));
    root.append(pips(snapshot, ordered.right, "topbar-pips topbar-pips-right"));
  }

  if (!agentSelect && match.round.phase !== "game_end") {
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
    div(
      "topbar-team-identity",
      span("topbar-tricode", team.tricode || team.name || "—"),
      span("topbar-team-name", team.name || "—"),
    ),
    span("topbar-score", String(team.roundsWon)),
  );
  return block;
}

function pips(snapshot: BroadcastSnapshot, team: TeamSnapshot, className: string): HTMLElement {
  const root = div(className);
  const total = snapshot.production.seriesFormat === "BO5" ? 5 : 3;
  const won = snapshot.series.wins[team.teamId] ?? 0;

  for (let index = 0; index < total; index += 1) {
    root.append(img(index < won ? WIN_PIP : EMPTY_PIP, index < won ? "pip won" : "pip", ""));
  }

  return root;
}
