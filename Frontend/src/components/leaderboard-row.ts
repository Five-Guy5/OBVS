import type { PlayerSnapshot, TeamSnapshot } from "@obvs/protocol";

import { agentFor, armorIcon, weaponIcon } from "../assets/catalog.js";
import { displayName, formatKda, formatMoney, formatSpend } from "../state/format.js";
import { div, img, span } from "../ui/dom.js";
import { ultRing } from "./ult-meter.js";

const COIN = "/assets/icons/credits.png";

export function leaderboardRow(
  player: PlayerSnapshot,
  team: TeamSnapshot,
  side: "left" | "right",
): HTMLElement {
  const asset = agentFor(player.agent);
  const gun = weaponIcon(player.weapon?.equipped ?? player.weapon?.primary ?? null);
  const armor = armorIcon(player.armor);
  const spend = formatSpend(player.roundSpend);
  const row = div(`lb-row ${side} side-${team.side}`);

  const stats = div("lb-stats");
  stats.style.backgroundImage = `url("/assets/ui/leaderboard/${team.side}.png")`;
  if (spend !== null) {
    stats.append(span("lb-spend", spend));
  } else {
    stats.append(span("lb-spend empty", ""));
  }
  stats.append(
    span("lb-credits", img(COIN, "credit-icon", ""), formatMoney(player.money)),
    armor === null ? span("lb-armor-empty", "") : img(armor, "lb-armor", player.armor ?? "Armor"),
    gun === null ? span("lb-weapon-empty", "") : img(gun, "lb-weapon", player.weapon?.primary ?? "Weapon"),
  );

  const info = div("lb-info");
  info.style.backgroundImage = 'url("/assets/ui/leaderboard/info.png")';
  if (asset !== null) {
    info.append(img(asset.icon, "lb-agent", asset.name));
  } else {
    info.append(span("lb-agent-empty", "?"));
  }
  info.append(
    div(
      "lb-player",
      span("lb-name", displayName(player.name)),
      span("lb-kda", formatKda(player.kda)),
    ),
    ultRing(player.ult, asset?.ult ?? null, 44),
  );

  row.append(stats, info);
  return row;
}
