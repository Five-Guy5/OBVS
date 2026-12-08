import type { TeamId } from "@obvs/protocol";

import type { AdminContext } from "../app.js";
import type { ConfigView, SeriesView } from "../api-types.js";
import { ApiError, api, isUnauthorized } from "../api.js";
import { div, el, span } from "../../ui/dom.js";
import {
  button,
  confirmDialog,
  displayTitle,
  emptyState,
  errorBanner,
  infoDialog,
  pageTitle,
  sectionTitle,
  segmented,
  skeleton,
  toast,
} from "../components/ui.js";
import { previewFrame, type Preview } from "../components/preview.js";
import { clampStartingWins, startingWinOptions, winsNeeded } from "../state/urls.js";

export function renderSeries(context: AdminContext): { destroy(): void } {
  const page = div("series-page");
  page.append(pageTitle("Current Series"));
  const content = div("series-content");
  page.append(content);
  context.main.append(page);

  const groupCode = context.groupCode;
  let cancelled = false;
  let preview: Preview | null = null;
  let series: SeriesView | null = null;
  let config: ConfigView | null = null;
  let startingWins: [number, number] = [0, 0];
  let busy = false;

  if (groupCode === null) {
    content.append(
      emptyState("Select a group code", "Series needs a group code. Pick one on the Dashboard."),
      button("Go to Dashboard", () => context.navigate("/admin/dashboard")),
    );
    return { destroy };
  }

  content.append(skeleton("skeleton series-skeleton"));
  void load();

  async function load(): Promise<void> {
    const [seriesResult, configResult] = await Promise.allSettled([
      api().getSeries(groupCode!),
      api().getConfig(groupCode!),
    ]);
    if (cancelled) return;

    if (
      (seriesResult.status === "rejected" && isUnauthorized(seriesResult.reason)) ||
      (configResult.status === "rejected" && isUnauthorized(configResult.reason))
    ) {
      context.sessionExpired();
      return;
    }

    if (seriesResult.status === "rejected") {
      content.replaceChildren(
        errorBanner("Could not load this group's Series.", () => void load()),
      );
      return;
    }

    config = configResult.status === "fulfilled" ? configResult.value : null;
    showSeries(seriesResult.value);
  }

  function showSeries(next: SeriesView): void {
    series = next;
    startingWins = clampStartingWins(
      [...next.startingWins] as [number, number],
      next.seriesFormat,
    );
    renderPage();
  }

  function renderPage(): void {
    if (series === null) return;
    preview?.destroy();
    content.replaceChildren();

    const previewSection = el("section", "preview-section");
    previewSection.append(el("div", "preview-kicker", "Live preview"));
    preview = previewFrame({
      route: "/autoswitch",
      groupCode: groupCode!,
      fixture: context.fixture,
      title: "Current Series overlay preview",
    });
    previewSection.append(preview.el);

    const meta = div(
      "series-meta",
      span("series-group", groupCode!),
      span("", `${series.seriesFormat} · Series ${series.number}`),
      span("", `${tricode(0)} ${series.wins[0]} – ${series.wins[1]} ${tricode(1)}`),
      span(`series-decided${series.decided ? " decided" : ""}`, series.decided ? "DECIDED" : "IN PROGRESS"),
    );

    content.append(previewSection, meta);

    if (series.maps.length === 0) {
      content.append(
        emptyState(
          series.startedAt === null ? "No Series recorded yet" : "No maps recorded yet",
          "Start a Series below or let the next map end in-game.",
        ),
      );
    } else {
      content.append(recordedMaps(series));
    }

    content.append(settings(series));
  }

  function recordedMaps(view: SeriesView): HTMLElement {
    const section = el("section", "series-section");
    section.append(sectionTitle("Recorded maps"));
    const list = div("map-list");

    view.maps.forEach((map, index) => {
      const row = el("article", "map-row");
      const name = div(
        "map-row-name",
        span("map-name", map.map || `Map ${index + 1}`),
        span("map-time", new Date(map.endedAt).toLocaleString()),
      );
      const controls = div("map-row-controls");
      const result = segmented(
        "",
        [
          { value: "0", label: tricode(0) },
          { value: "draw", label: "Draw" },
          { value: "1", label: tricode(1) },
        ],
        map.winningTeamId === null ? "draw" : String(map.winningTeamId),
        () => {},
      );
      const save = button("Save", () => {
        const value = result.value();
        const winningTeamId: TeamId | null = value === "draw" ? null : Number(value) as TeamId;
        const winner = value === "draw" ? "Draw" : tricode(winningTeamId as TeamId);
        void confirmEdit(index, map.map || `Map ${index + 1}`, winner, winningTeamId);
      }, "btn btn-small");
      const remove = button("Delete", () => {
        void deleteMap(index, map.map || `Map ${index + 1}`);
      }, "btn btn-small btn-danger");
      controls.append(result.el, save, remove);
      row.append(name, controls);
      list.append(row);
    });

    section.append(list);
    return section;
  }

  function settings(view: SeriesView): HTMLElement {
    const section = el("section", "series-section settings-section");
    section.append(displayTitle("Settings"));

    const wins = div("wins-grid");
    const max = winsNeeded(view.seriesFormat);
    const options = startingWinOptions(view.seriesFormat);

    wins.append(
      winColumn("Team 1 map wins", 0, options, max),
      winColumn("Team 2 map wins", 1, options, max),
    );
    section.append(wins);

    const actions = div("series-actions");
    actions.append(
      button("New Series", () => void startSeries(), "btn", "plus"),
      button("Delete Series", () => void deleteSeries(), "btn btn-danger", "trash"),
    );
    section.append(actions);
    section.append(
      el(
        "p",
        "field-hint",
        "Starting wins are applied when you start a new Series; recorded maps still count.",
      ),
    );
    return section;
  }

  function winColumn(
    label: string,
    team: TeamId,
    options: number[],
    max: number,
  ): HTMLElement {
    const column = div("wins-column");
    column.append(el("div", "field-label", label));
    const control = segmented(
      "",
      options.map((value) => ({ value, label: String(value) })),
      startingWins[team],
      (value) => {
        startingWins[team] = value;
      },
    );
    if (max === 0) control.set(0);
    column.append(control.el);
    return column;
  }

  async function confirmEdit(
    index: number,
    mapName: string,
    winner: string,
    winningTeamId: TeamId | null,
  ): Promise<void> {
    const confirmed = await confirmDialog(
      "Correct map result?",
      `Set ${mapName} to ${winner}.`,
      "Correct result",
    );
    if (confirmed) await editMap(index, winningTeamId);
  }

  async function editMap(index: number, winningTeamId: TeamId | null): Promise<void> {
    if (busy) return;
    busy = true;
    try {
      showSeries(await api().editMap(groupCode!, index, winningTeamId));
      toast("Map result corrected.");
    } catch (error) {
      handleError(error, "Could not correct the map result.");
    } finally {
      busy = false;
    }
  }

  async function deleteMap(index: number, mapName: string): Promise<void> {
    if (busy) return;
    const confirmed = await confirmDialog(
      "Delete map result?",
      `Remove ${mapName} from the recorded Series. This cannot be undone.`,
      "Delete",
      true,
    );
    if (!confirmed) return;
    busy = true;
    try {
      showSeries(await api().deleteMap(groupCode!, index));
      toast("Map result removed.");
    } catch (error) {
      handleError(error, "Could not remove the map result.");
    } finally {
      busy = false;
    }
  }

  async function startSeries(): Promise<void> {
    if (series !== null && (series.maps.length > 0 || series.startedAt !== null)) {
      const confirmed = await confirmDialog(
        "Start a new Series?",
        "This discards the current Series and its recorded map results.",
        "Start new Series",
        true,
      );
      if (!confirmed) return;
    }
    try {
      showSeries(await api().startSeries(groupCode!, startingWins));
      toast("New Series started.");
    } catch (error) {
      handleError(error, "Could not start the Series.");
    }
  }

  async function deleteSeries(): Promise<void> {
    const confirmed = await confirmDialog(
      "Delete this Series?",
      "This forgets every recorded map result for this group code.",
      "Delete Series",
      true,
    );
    if (!confirmed) return;
    try {
      await api().deleteSeries(groupCode!);
      showSeries(await api().getSeries(groupCode!));
      toast("Series deleted.");
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        infoDialog("Series is held", error.message);
      } else {
        handleError(error, "Could not delete the Series.");
      }
    }
  }

  function handleError(error: unknown, fallback: string): void {
    if (error instanceof ApiError && error.status === 401) {
      context.sessionExpired();
      return;
    }
    toast(error instanceof Error ? error.message : fallback);
  }

  function tricode(team: TeamId): string {
    return config?.production.teams[team].tricode || `Team ${team + 1}`;
  }

  function destroy(): void {
    cancelled = true;
    preview?.destroy();
  }

  return { destroy };
}
