import type { AdminContext } from "../app.js";
import type { GroupSummary, MatchStatus, StatusReport } from "../api-types.js";
import { api, isUnauthorized } from "../api.js";
import { div, el, span } from "../../ui/dom.js";
import {
  button,
  emptyState,
  errorBanner,
  pageTitle,
  sectionTitle,
  skeleton,
} from "../components/ui.js";
import { saveSelectedGroup } from "../session.js";

const GROUP_CODE = /^[A-Za-z0-9_-]{1,64}$/;

export function renderDashboard(context: AdminContext): { destroy(): void } {
  const page = div("dashboard-page");
  page.append(pageTitle("Dashboard"));
  const content = div("dashboard-content");
  page.append(content);
  context.main.append(page);

  let cancelled = false;
  void load();

  async function load(): Promise<void> {
    content.replaceChildren(
      div("dashboard-grid", skeleton("skeleton card-skeleton"), skeleton("skeleton card-skeleton")),
    );

    const [groupsResult, statusResult] = await Promise.allSettled([
      api().listGroups(),
      api().getStatus(),
    ]);
    if (cancelled) return;

    if (
      (groupsResult.status === "rejected" && isUnauthorized(groupsResult.reason)) ||
      (statusResult.status === "rejected" && isUnauthorized(statusResult.reason))
    ) {
      context.sessionExpired();
      return;
    }

    if (groupsResult.status === "rejected") {
      content.replaceChildren(
        errorBanner("Could not load group codes.", () => void load()),
      );
      return;
    }

    const groups = groupsResult.value;
    const status = statusResult.status === "fulfilled" ? statusResult.value : null;
    content.replaceChildren(
      groupsSection(groups, status),
      liveSection(status, statusResult.status === "rejected"),
    );
  }

  function groupsSection(
    groups: GroupSummary[],
    status: StatusReport | null,
  ): HTMLElement {
    const section = el("section", "dashboard-section");
    const heading = div("section-heading");
    heading.append(sectionTitle("Groups"));
    section.append(heading);

    const newGroup = el("form", "new-group");
    const input = el("input", "field-input");
    input.placeholder = "New group code (letters, digits, - or _)";
    input.setAttribute("aria-label", "New group code");
    const error = div("field-error");
    error.setAttribute("role", "alert");
    const create = button("Create group", () => {
      const code = input.value.trim();
      if (!GROUP_CODE.test(code)) {
        error.textContent = "Use 1–64 letters, digits, hyphens, or underscores.";
        input.focus();
        return;
      }
      error.textContent = "";
      saveSelectedGroup(code);
      context.navigate(`/admin/configure?group=${encodeURIComponent(code)}`);
    });
    newGroup.append(input, create);
    newGroup.addEventListener("submit", (event) => {
      event.preventDefault();
      create.click();
    });
    section.append(newGroup, error);

    if (groups.length === 0) {
      section.append(
        emptyState(
          "No group codes yet",
          "Create a group code, then save its production configuration.",
        ),
      );
      return section;
    }

    const grid = div("group-grid");
    for (const group of groups) {
      const match = status?.matches.find((entry) => entry.groupCode === group.groupCode);
      const selected = context.groupCode === group.groupCode;
      const card = el("article", `group-card${selected ? " selected" : ""}`);
      const top = div("group-card-top");
      top.append(
        span("group-card-code", group.groupCode),
        match === undefined
          ? span("group-badge", group.configUpdatedAt === null ? "DEFAULT CONFIG" : "SAVED")
          : span("group-badge live", "LIVE"),
      );
      const detail = div(
        "group-card-detail",
        span("", group.seriesNumber === null ? "No Series" : `Series ${group.seriesNumber}`),
        match === undefined
          ? span("", "No active Match")
          : span("", `${match.live.map ?? "Unknown map"} · ${match.observer.name}`),
      );
      const actions = div("group-card-actions");
      actions.append(
        button("Configure", () => open(group.groupCode, "/admin/configure"), "btn"),
        button("Series", () => open(group.groupCode, "/admin/series"), "btn btn-secondary"),
        button("Overlays", () => open(group.groupCode, "/admin/overlays"), "btn btn-secondary"),
      );
      card.append(top, detail, actions);
      grid.append(card);
    }
    section.append(grid);
    return section;
  }

  function liveSection(status: StatusReport | null, failed: boolean): HTMLElement {
    const section = el("section", "dashboard-section");
    const heading = div("section-heading");
    heading.append(sectionTitle("Live now"));
    section.append(heading);

    if (failed) {
      section.append(errorBanner("Could not load live Match status.", () => void load()));
      return section;
    }
    if (status === null || status.matches.length === 0) {
      section.append(emptyState("No active Matches", "The Server is running but nothing is live right now."));
      return section;
    }

    const list = div("live-list");
    for (const match of status.matches) {
      list.append(liveCard(match));
    }
    section.append(list);
    return section;
  }

  function liveCard(match: MatchStatus): HTMLElement {
    const [left, right] = match.teams;
    const card = el("button", "live-card");
    card.type = "button";
    const top = div(
      "live-card-map",
      span("live-card-map-name", match.live.map ?? "No map"),
      span(`live-card-state${match.live.ended ? " ended" : ""}`, match.live.ended ? "ENDED" : "LIVE"),
    );
    const score = div(
      "live-card-score",
      span("live-card-team", left?.tricode ?? "—"),
      span("live-card-rounds", `${match.live.roundsWon[0]} – ${match.live.roundsWon[1]}`),
      span("live-card-team", right?.tricode ?? "—"),
    );
    const meta = div(
      "live-card-meta",
      span("", match.groupCode),
      span("", `${match.observer.name} · ${match.series.wins[0]}–${match.series.wins[1]} series`),
    );
    card.append(top, score, meta);
    card.addEventListener("click", () => {
      saveSelectedGroup(match.groupCode);
      context.navigate(`/admin/monitoring?group=${encodeURIComponent(match.groupCode)}`);
    });
    return card;
  }

  function open(groupCode: string, path: string): void {
    saveSelectedGroup(groupCode);
    context.navigate(`${path}?group=${encodeURIComponent(groupCode)}`);
  }

  return {
    destroy() {
      cancelled = true;
    },
  };
}
