import type { AdminContext } from "../app.js";
import type { LogEntry, LogLevel, StatusReport } from "../api-types.js";
import { ApiError, api, isUnauthorized } from "../api.js";
import { div, el, span } from "../../ui/dom.js";
import {
  button,
  downloadBlob,
  emptyState,
  errorBanner,
  formatBytes,
  pageTitle,
  sectionTitle,
  skeleton,
  statusDot,
  toast,
} from "../components/ui.js";
import { appendSample, formatLogTime, linePoints, type StatusSample } from "../state/history.js";
import { saveSelectedGroup } from "../session.js";

const POLL_MS = 2_000;
const MAX_SAMPLES = 60;

type LevelFilter = "all" | LogLevel;

export function renderMonitoring(context: AdminContext): { destroy(): void } {
  const page = div("monitoring-page");
  page.append(pageTitle("Monitoring"));
  const content = div("monitoring-content");
  page.append(content);
  context.main.append(page);

  let cancelled = false;
  let timer: number | null = null;
  let inFlight = false;
  let status: StatusReport | null = null;
  let logs: LogEntry[] = [];
  let history: StatusSample[] = [];
  let level: LevelFilter = "all";
  let built = false;
  let pollError = "";

  let activeBody: HTMLElement;
  let connectionsBody: HTMLElement;
  let logsList: HTMLElement;
  let eventsLabel: HTMLElement;
  let latencyLabel: HTMLElement;
  let eventsGraph: HTMLElement;
  let latencyGraph: HTMLElement;
  let exportButton: HTMLButtonElement | null = null;

  content.append(skeleton("skeleton monitoring-skeleton"));
  void refresh(true);

  timer = window.setInterval(() => void refresh(false), POLL_MS);

  async function refresh(initial: boolean): Promise<void> {
    if (inFlight) return;
    inFlight = true;
    try {
      const [statusResult, logsResult] = await Promise.allSettled([
        api().getStatus(),
        api().getLogs({ limit: 120, ...(level === "all" ? {} : { level }) }),
      ]);
      if (cancelled) return;

      if (statusResult.status === "fulfilled") {
        status = statusResult.value;
        history = appendSample(history, status, Date.now(), MAX_SAMPLES);
        pollError = "";
      } else {
        const error = statusResult.reason;
        if (error instanceof ApiError && error.status === 401) {
          context.sessionExpired();
          return;
        }
        pollError = error instanceof Error ? error.message : "Could not reach the Server.";
      }

      if (logsResult.status === "rejected" && isUnauthorized(logsResult.reason)) {
        context.sessionExpired();
        return;
      }
      if (logsResult.status === "fulfilled") {
        logs = logsResult.value.logs;
      }

      if (status !== null) {
        if (!built) {
          buildLayout();
          built = true;
        }
        updateStatus();
        updateLogs();
      } else if (initial || !built) {
        content.replaceChildren(
          errorBanner(pollError || "Could not load monitoring data.", () => void refresh(true)),
        );
      }
    } finally {
      inFlight = false;
    }
  }

  function buildLayout(): void {
    content.replaceChildren();
    const grid = div("monitoring-grid");

    const left = div("monitor-left");
    const activeSection = el("section", "monitor-section");
    activeSection.append(sectionTitle("Active matches"));
    activeBody = div("active-matches");
    activeSection.append(activeBody);
    left.append(activeSection);

    const connections = el("section", "monitor-section");
    connections.append(sectionTitle("Connections"));
    connectionsBody = div("connections");
    connections.append(connectionsBody);
    left.append(connections);

    const logsSection = el("section", "monitor-section logs-section");
    const logsHeading = div("logs-heading");
    logsHeading.append(sectionTitle("Logs"));
    const tools = div("logs-tools");
    const select = el("select", "log-filter");
    select.setAttribute("aria-label", "Log level");
    for (const [value, label] of [
      ["all", "All levels"],
      ["info", "Info"],
      ["warn", "Warn"],
      ["error", "Error"],
    ] as const) {
      const option = el("option", "", label);
      option.value = value;
      select.append(option);
    }
    select.value = level;
    select.addEventListener("change", () => {
      level = select.value as LevelFilter;
      void refresh(false);
    });
    exportButton = button("Export Client log", () => void exportClientLog(), "btn btn-small btn-secondary");
    tools.append(select, exportButton);
    logsHeading.append(tools);
    logsSection.append(logsHeading);
    const logsPanel = div("logs-panel");
    logsList = div("log-list");
    logsPanel.append(logsList);
    logsSection.append(logsPanel);
    left.append(logsSection);
    grid.append(left);

    const right = div("monitor-right");
    const events = chartSection("Events");
    eventsLabel = events.label;
    eventsGraph = events.graph;
    right.append(events.section);

    const latency = chartSection("Latency");
    latencyLabel = latency.label;
    latencyGraph = latency.graph;
    right.append(latency.section);
    grid.append(right);

    content.append(grid);
  }

  function chartSection(title: string): {
    section: HTMLElement;
    label: HTMLElement;
    graph: HTMLElement;
  } {
    const section = el("section", "monitor-chart-section");
    section.append(sectionTitle(title));
    const label = div("chart-label", "—");
    const graph = div("chart");
    section.append(label, graph);
    return { section, label, graph };
  }

  function updateStatus(): void {
    if (status === null) return;

    if (pollError !== "") {
      const existing = content.querySelector<HTMLElement>(".monitor-poll-error");
      const banner = errorBanner(pollError, () => void refresh(false));
      banner.classList.add("monitor-poll-error");
      if (existing === null) content.prepend(banner);
      else existing.replaceWith(banner);
    } else {
      content.querySelector(".monitor-poll-error")?.remove();
    }

    activeBody.replaceChildren();
    if (status.matches.length === 0) {
      activeBody.append(emptyState("No active Matches", "Waiting for an Observer to connect."));
    } else {
      for (const match of status.matches) {
        const [left, right] = match.teams;
        const card = el("button", "monitor-match");
        card.type = "button";
        card.append(
          div(
            "monitor-match-map",
            span("monitor-map", match.live.map ?? "No map"),
            span(`monitor-state${match.live.ended ? " ended" : ""}`, match.live.ended ? "ENDED" : "LIVE"),
          ),
          div(
            "monitor-match-score",
            span("monitor-team", left?.tricode ?? "—"),
            span("monitor-score", `${match.live.roundsWon[0]}–${match.live.roundsWon[1]}`),
            span("monitor-team", right?.tricode ?? "—"),
          ),
          div(
            "monitor-match-meta",
            span("", match.groupCode),
            span("", match.observer.connected ? `${match.observer.name} connected` : "Observer offline"),
            span("", `${match.eventRatePerSecond.toFixed(1)} events/s`),
          ),
        );
        card.addEventListener("click", () => {
          saveSelectedGroup(match.groupCode);
          context.navigate(`/admin/series?group=${encodeURIComponent(match.groupCode)}`);
        });
        activeBody.append(card);
      }
    }

    const cv = cvView(status);
    connectionsBody.replaceChildren(
      statusDot(
        status.matches.some((match) => match.observer.connected) ? "online" : "offline",
        status.matches.some((match) => match.observer.connected)
          ? "Observer connected"
          : "Observer offline",
      ),
      statusDot(
        status.totals.subscribers > 0 ? "online" : "disabled",
        `Overlays connected ${status.totals.subscribers}`,
      ),
      statusDot(cv.state, cv.label),
    );

    const cvComponent = status.components.cv;
    connectionsBody.lastElementChild?.setAttribute(
      "title",
      cvComponent.enabled
        ? `CV ${cvComponent.status}; frames ${cvComponent.framesSeen ?? "—"}; extraction ${cvComponent.extractionLatencyMs ?? "—"} ms`
        : "CV is disabled.",
    );

    const events = status.totals.eventRatePerSecond;
    eventsLabel.textContent = `${Math.round(events)} events/s`;
    eventsGraph.replaceChildren(
      chart(history.map((sample) => sample.events)),
    );
    const latency = status.totals.latency.lastMs ?? status.totals.latency.averageMs;
    latencyLabel.textContent = latency === null ? "—" : `${Math.round(latency)}ms`;
    latencyGraph.replaceChildren(
      chart(history.map((sample) => sample.latency)),
    );

    if (exportButton !== null) {
      const group = exportGroup();
      exportButton.disabled = group === null;
      exportButton.title = group === null
        ? "No Client log has been uploaded for an active Match."
        : `Download the latest Client log for ${group}.`;
    }
  }

  function updateLogs(): void {
    const panel = logsList.parentElement;
    const nearBottom = panel === null
      ? true
      : panel.scrollHeight - panel.scrollTop - panel.clientHeight < 40;
    logsList.replaceChildren();
    if (logs.length === 0) {
      logsList.append(emptyState("No logs yet", "Server and Client activity will appear here."));
      return;
    }
    for (const entry of logs) {
      const row = div(`log-row log-${entry.level}`);
      const message = entry.message ?? (entry.data === null ? "" : JSON.stringify(entry.data));
      row.append(
        span("log-time", formatLogTime(entry.at)),
        span(`log-level ${entry.level}`, entry.level.toUpperCase()),
        span("log-event", entry.event),
        span("log-message", message),
      );
      row.title = entry.data === null ? "" : JSON.stringify(entry.data, null, 2);
      logsList.append(row);
    }
    if (panel !== null && nearBottom) panel.scrollTop = panel.scrollHeight;
  }

  function chart(values: Array<number | null>): SVGSVGElement {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 600 160");
    svg.setAttribute("preserveAspectRatio", "none");
    svg.setAttribute("class", "chart-svg");
    const line = document.createElementNS("http://www.w3.org/2000/svg", "polyline");
    const points = values.length === 1 ? [values[0] ?? null, values[0] ?? null] : values;
    line.setAttribute("points", linePoints(points, 600, 160));
    line.setAttribute("fill", "none");
    line.setAttribute("vector-effect", "non-scaling-stroke");
    line.setAttribute("class", "chart-line");
    svg.append(line);
    return svg;
  }

  function exportGroup(): string | null {
    if (status === null) return null;
    const selected = context.groupCode;
    if (selected !== null) {
      const match = status.matches.find((entry) => entry.groupCode === selected);
      if (match?.clientLog.available) return selected;
    }
    return status.matches.find((entry) => entry.clientLog.available)?.groupCode ?? null;
  }

  async function exportClientLog(): Promise<void> {
    const group = exportGroup();
    if (group === null) return;
    try {
      const file = await api().downloadClientLog(group);
      downloadBlob(file.body, file.filename);
      const match = status?.matches.find((entry) => entry.groupCode === group);
      toast(`Client log exported${match?.clientLog.bytes === null ? "" : ` (${formatBytes(match?.clientLog.bytes ?? null)})`}.`);
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        context.sessionExpired();
        return;
      }
      toast(error instanceof Error ? error.message : "Could not export the Client log.");
    }
  }

  function destroy(): void {
    cancelled = true;
    if (timer !== null) window.clearInterval(timer);
  }

  return { destroy };
}

function cvView(
  status: StatusReport,
): { state: "online" | "offline" | "warning" | "disabled"; label: string } {
  const cv = status.components.cv;
  switch (cv.status) {
    case "disabled":
      return { state: "disabled", label: "CV disabled" };
    case "loading":
      return { state: "warning", label: "CV loading" };
    case "ready":
      return {
        state: "online",
        label: `CV ready · ${cv.framesSeen ?? 0} frames · ${cv.extractionLatencyMs ?? "—"} ms`,
      };
    case "unreachable":
      return { state: "offline", label: "CV unreachable" };
  }
}
