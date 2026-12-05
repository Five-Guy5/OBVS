import type { PlayerSnapshot, TeamSnapshot } from "@obvs/protocol";

import { agentFor, armorIcon, weaponIcon } from "../assets/catalog.js";
import { displayName, formatKdaCompact, formatMoney } from "../state/format.js";
import { div, img, span } from "../ui/dom.js";
import { eyeIcon } from "../ui/icons.js";
import { ultMeter, ultRing } from "./ult-meter.js";

const COIN = "/assets/icons/credits.png";
const SPIKE = "/assets/icons/spike-carrier.png";

export function playerCard(
  player: PlayerSnapshot,
  team: TeamSnapshot,
  side: "left" | "right",
): HTMLElement {
  const dead = player.alive === false;
  const asset = agentFor(player.agent);
  const armored = armorIcon(player.armor);
  const gun = weaponIcon(player.weapon?.equipped ?? player.weapon?.primary ?? null);
  const card = div(`player-card ${side} side-${team.side}${dead ? " dead" : ""}`);

  const art = `/assets/ui/cards/${team.side}${dead ? "-dead" : ""}.png`;
  card.append(img(art, "player-card-bg", ""), div("player-card-bottom"));

  const agent = div("player-card-agent");
  if (asset !== null) {
    agent.append(img(asset.icon, "player-card-agent-img", asset.name));
  } else {
    agent.append(span("player-card-agent-empty", "?"));
  }

  if (!dead) {
    if (player.spikeCarrier === true) {
      agent.append(img(SPIKE, "player-card-spike", "Spike carrier"));
    }
    if (player.observed === true) {
      agent.append(eyeIcon("player-card-observed"));
    }
  }

  const main = div("player-card-main");
  const top = div(
    "player-card-top",
    span("player-card-name", displayName(player.name)),
    span("player-card-credits", img(COIN, "credit-icon", ""), formatMoney(player.money)),
  );
  const kda = span("player-card-kda", formatKdaCompact(player.kda));
  const loadout = div("player-card-loadout");
  if (!dead && gun !== null) {
    const weapon = img(gun, "player-card-weapon", player.weapon?.equipped ?? player.weapon?.primary ?? "Weapon");
    weapon.title = [player.weapon?.primary, player.weapon?.secondary, player.weapon?.equipped]
      .filter((value): value is string => value !== null && value !== undefined)
      .join(" / ");
    loadout.append(weapon);
  }
  if (!dead && armored !== null) {
    loadout.append(img(armored, "player-card-armor", player.armor ?? "Armor"));
  } else if (!dead) {
    loadout.append(span("player-card-armor-empty", ""));
  }
  if (dead) {
    loadout.append(span("player-card-dead", "DEAD"));
  }

  if (dead) {
    const topRow = div(
      "player-card-dead-top",
      span("player-card-name", displayName(player.name)),
    );
    const bottomRow = div(
      "player-card-dead-bottom",
      ultRing(player.ult, asset?.ult ?? null, 38),
      span("player-card-kda", formatKdaCompact(player.kda)),
      span(
        "player-card-dead-credits",
        img(COIN, "credit-icon", ""),
        formatMoney(player.money),
      ),
    );
    card.append(agent, topRow, bottomRow);
  } else {
    main.append(top, kda, loadout, ultMeter(player.ult, asset?.ult ?? null));
    card.append(agent, main);
  }

  const slot = div("player-card-slot");
  slot.append(card);
  return slot;
}
