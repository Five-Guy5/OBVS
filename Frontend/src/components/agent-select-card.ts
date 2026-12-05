import type { PlayerSnapshot, TeamSnapshot } from "@obvs/protocol";

import { agentFor, roleIcon } from "../assets/catalog.js";
import { displayName } from "../state/format.js";
import { div, img, span } from "../ui/dom.js";

export function agentSelectCard(
  player: PlayerSnapshot,
  team: TeamSnapshot,
  side: "left" | "right",
): HTMLElement {
  const asset = agentFor(player.agent);
  const locked = player.locked === true && asset !== null;
  const slot = div(`agent-select-slot ${side}`);
  const card = div(`agent-select-card side-${team.side}${locked ? " locked" : " unlocked"}`);

  card.append(img("/assets/ui/agent-select/baseplate.png", "agent-select-baseplate", ""));
  if (asset !== null) {
    card.append(img(asset.splash, "agent-select-splash", asset.name));
  }
  const gradient = locked
    ? `/assets/ui/agent-select/gradient-${team.side}.png`
    : "/assets/ui/agent-select/gradient-undecided.png";
  card.append(img(gradient, "agent-select-gradient", ""));

  if (asset !== null) {
    const badge = div("agent-select-role");
    badge.append(img(roleIcon(asset.role), "agent-select-role-icon", asset.role));
    card.append(badge);
  }

  const copy = div("agent-select-copy");
  copy.append(
    span("agent-select-player", displayName(player.name)),
    span("agent-select-agent", asset?.name ?? "—"),
  );
  card.append(copy);

  slot.append(card);
  return slot;
}
