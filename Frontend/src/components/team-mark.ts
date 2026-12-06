import type { TeamSnapshot } from "@obvs/protocol";

import { div, img, span } from "../ui/dom.js";

export function teamMark(team: TeamSnapshot, className = "team-mark"): HTMLElement {
  const root = div(className);
  const fallback = span("team-mark-fallback", team.tricode || "?");

  if (team.logoUrl !== null && team.logoUrl.trim() !== "") {
    const logo = img(team.logoUrl, "team-mark-logo", `${team.name} logo`);
    logo.addEventListener("error", () => {
      logo.remove();
      root.classList.add("fallback");
      root.append(fallback);
    });
    root.append(logo);
  } else {
    root.classList.add("fallback");
    root.append(fallback);
  }

  return root;
}
