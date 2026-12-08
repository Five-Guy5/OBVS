import type { ProductionConfig, SeriesFormat, TeamId } from "@obvs/protocol";

import type { AdminContext } from "../app.js";
import type { ConfigView, StatusReport } from "../api-types.js";
import { ApiError, api, isUnauthorized } from "../api.js";
import { div, el, img, span } from "../../ui/dom.js";
import {
  button,
  confirmDialog,
  displayTitle,
  downloadBlob,
  emptyState,
  errorBanner,
  infoDialog,
  pageTitle,
  sectionTitle,
  segmented,
  setFieldError,
  skeleton,
  textField,
  toast,
  type TextField,
} from "../components/ui.js";
import { previewFrame, type Preview } from "../components/preview.js";
import { diffPaths } from "../state/diff.js";
import {
  errorSummary,
  errorsFromDetails,
  validateProduction,
  type FieldErrors,
} from "../state/validation.js";

const SERIES_FORMATS: SeriesFormat[] = ["BO1", "BO3", "BO5"];
const MAX_LOGO_BYTES = 2 * 1024 * 1024;

export function renderConfigure(context: AdminContext): { destroy(): void } {
  const page = div("configure-page");
  page.append(pageTitle("Configure"));
  const content = div("configure-content");
  page.append(content);
  context.main.append(page);

  const groupCode = context.groupCode;
  let cancelled = false;
  let preview: Preview | null = null;
  let production: ProductionConfig | null = null;
  let saved: ProductionConfig | null = null;
  let status: StatusReport | null = null;
  let activeTab: "teams" | "format" = "teams";
  let fieldErrors: FieldErrors = {};
  let generalError = "";
  let saving = false;
  let fixtureDirtied = false;
  let formArea: HTMLElement | null = null;
  let footer: HTMLElement | null = null;
  let beforeUnload: ((event: BeforeUnloadEvent) => void) | null = null;

  context.setDirtyGuard(() => dirty());

  if (groupCode === null) {
    content.append(
      emptyState("Select a group code", "Configure needs a group code. Pick one on the Dashboard."),
      button("Go to Dashboard", () => context.navigate("/admin/dashboard")),
    );
    return { destroy };
  }

  content.append(skeleton("skeleton configure-skeleton"));
  void load();

  async function load(): Promise<void> {
    const [configResult, statusResult] = await Promise.allSettled([
      api().getConfig(groupCode!),
      api().getStatus(),
    ]);
    if (cancelled) return;

    if (
      (configResult.status === "rejected" && isUnauthorized(configResult.reason)) ||
      (statusResult.status === "rejected" && isUnauthorized(statusResult.reason))
    ) {
      context.sessionExpired();
      return;
    }

    if (configResult.status === "rejected") {
      content.replaceChildren(
        errorBanner("Could not load this group's configuration.", () => void load()),
      );
      return;
    }

    production = structuredClone(configResult.value.production);
    saved = structuredClone(configResult.value.production);
    status = statusResult.status === "fulfilled" ? statusResult.value : null;
    renderPage(configResult.value);

    if (!fixtureDirtied && import.meta.env.DEV && context.fixture === "configure-dirty") {
      fixtureDirtied = true;
      production.teams[0].name = `${production.teams[0].name} FC`;
      renderForm();
    }
  }

  function renderPage(config: ConfigView): void {
    preview?.destroy();
    content.replaceChildren();

    const previewSection = el("section", "preview-section");
    previewSection.append(el("div", "preview-kicker", "Live preview"));
    preview = previewFrame({
      route: "/autoswitch",
      groupCode: groupCode!,
      fixture: context.fixture,
      title: "Live overlay preview",
    });
    previewSection.append(preview.el);

    const tabs = div("admin-tabs");
    const teamsTab = tabButton("Teams", "teams");
    const formatTab = tabButton("Format", "format");
    tabs.append(teamsTab, formatTab);

    formArea = div("configure-form");
    footer = div("sticky-footer");
    const save = button("Save changes", () => void saveConfig(), "btn");
    const cancel = button("Cancel", () => void cancelChanges(), "btn btn-secondary");
    footer.append(span("sticky-footer-spacer"), cancel, save);
    footer.dataset.role = "footer";

    const heading = div(
      "configure-meta",
      span("configure-group", groupCode!),
      span("", config.stored ? "Saved configuration" : "Server defaults"),
    );
    content.append(previewSection, heading, tabs, formArea, footer, generalErrorNode());
    renderForm();
    updateDirty();
  }

  function generalErrorNode(): HTMLElement {
    const node = div("general-error");
    node.setAttribute("role", "alert");
    node.textContent = generalError;
    node.hidden = generalError === "";
    return node;
  }

  function tabButton(label: string, tab: "teams" | "format"): HTMLButtonElement {
    const node = el("button", "admin-tab", label);
    node.type = "button";
    node.setAttribute("aria-selected", String(activeTab === tab));
    node.addEventListener("click", () => selectTab(tab));
    return node;
  }

  function selectTab(tab: "teams" | "format"): void {
    activeTab = tab;
    for (const candidate of content.querySelectorAll<HTMLElement>(".admin-tab")) {
      candidate.setAttribute(
        "aria-selected",
        String(candidate.textContent?.toLowerCase() === tab),
      );
    }
    renderForm();
  }

  function tabForError(key: string): "teams" | "format" {
    return key.startsWith("teams.") || key.startsWith("playerNameOverrides.")
      ? "teams"
      : "format";
  }

  function showFieldErrors(): void {
    generalError = errorSummary(fieldErrors);
    const first = Object.keys(fieldErrors)[0];
    if (first === undefined) {
      renderForm();
    } else {
      selectTab(tabForError(first));
    }
  }

  function renderForm(): void {
    if (formArea === null || production === null) return;
    formArea.replaceChildren();
    if (activeTab === "teams") renderTeams();
    else renderFormat();
    updateDirty();
    const first = formArea.querySelector<HTMLElement>('[aria-invalid="true"]');
    first?.focus();
  }

  function renderTeams(): void {
    if (formArea === null || production === null) return;
    const grid = div("teams-grid");
    grid.append(teamColumn(0), teamColumn(1));
    formArea.append(grid);

    const sideError = fieldErrors["teams.side"];
    if (sideError !== undefined) {
      formArea.append(el("div", "field-error general-field-error", sideError));
    }
  }

  function teamColumn(index: TeamId): HTMLElement {
    const team = production!.teams[index];
    const column = el("section", "team-column");
    column.append(el("h2", "team-title", `Team ${index + 1}`));

    const name = textFieldFor(
      "Name",
      team.name,
      `teams.${index}.name`,
      "Team name, e.g. Missouri S&T",
      (value) => {
        team.name = value;
        updateDirty();
      },
    );
    const tricode = textFieldFor(
      "Tricode",
      team.tricode,
      `teams.${index}.tricode`,
      "e.g. MST",
      (value) => {
        team.tricode = value;
        updateDirty();
      },
      5,
    );
    column.append(name.el, tricode.el);

    const side = segmented(
      "Starting side",
      [
        { value: "attack", label: "Attack" },
        { value: "defense", label: "Defense" },
      ],
      team.startingSide,
      (value) => {
        production!.teams[index].startingSide = value;
        production!.teams[index === 0 ? 1 : 0].startingSide =
          value === "attack" ? "defense" : "attack";
        delete fieldErrors["teams.side"];
        renderTeamsOnly();
        updateDirty();
      },
      "teams.side",
    );
    column.append(side.el);

    const logoField = div("logo-field");
    logoField.append(el("div", "field-label", "Logo"));
    const logoBox = div("logo-box");
    const logoSlot = div("logo-slot");
    logoBox.append(logoSlot);
    const upload = button("Upload", () => fileInput.click(), "btn btn-small", "upload");
    const remove = button("Remove", () => {
      team.logoUrl = null;
      renderLogoSlot(logoSlot, null);
      updateDirty();
    }, "btn btn-small btn-secondary");
    const fileInput = el("input", "visually-hidden");
    fileInput.type = "file";
    fileInput.accept = "image/png,image/jpeg,image/webp";
    fileInput.addEventListener("change", () => void uploadLogo(fileInput, team, logoSlot, upload));
    const logoStatus = div("field-error");
    logoField.append(logoStatus);
    logoField.append(logoBox, div("logo-actions", upload, remove, fileInput));
    renderLogoSlot(logoSlot, team.logoUrl);
    column.append(logoField);

    column.append(sectionTitle("Players"));
    column.append(playersSection(index, team));
    return column;
  }

  function renderTeamsOnly(): void {
    if (formArea === null || production === null) return;
    formArea.querySelector(".general-field-error")?.remove();
    const grid = formArea.querySelector(".teams-grid");
    if (grid === null) {
      renderForm();
      return;
    }
    grid.replaceChildren(teamColumn(0), teamColumn(1));
  }

  function playersSection(teamIndex: TeamId, team: ProductionConfig["teams"][number]): HTMLElement {
    const wrapper = div("players-fields");
    const matchRoster = (status?.matches ?? [])
      .filter((match) => match.groupCode === groupCode)
      .flatMap((match) => match.roster);
    const roster = matchRoster.filter((player) => player.teamId === teamIndex);
    const displayed = new Set(matchRoster.map((player) => player.puuid));

    if (roster.length === 0) {
      wrapper.append(
        el(
          "p",
          "field-hint",
          "No live Match roster. Existing name overrides stay editable below.",
        ),
      );
    }

    roster.forEach((player, index) => {
      const key = `playerNameOverrides.${player.puuid}`;
      const fallback = player.name.trim() === "" ? `Player ${index + 1}` : player.name;
      const value = production!.playerNameOverrides[player.puuid] ?? fallback;
      wrapper.append(
        playerField(fallback, value, key, (next) => {
          setOverride(player.puuid, next, player.name);
          updateDirty();
        }),
      );
    });

    const other = teamIndex === 0
      ? Object.entries(production!.playerNameOverrides)
          .filter(([puuid]) => !displayed.has(puuid))
          .sort(([left], [right]) => left.localeCompare(right))
      : [];

    if (other.length > 0) {
      wrapper.append(el("div", "field-label", roster.length === 0 ? "Saved overrides" : "Other saved names"));
      for (const [puuid] of other) {
        wrapper.append(
          playerField(
            `Player ${puuid.slice(0, 8)}…`,
            production!.playerNameOverrides[puuid] ?? "",
            `playerNameOverrides.${puuid}`,
            (next) => {
              if (next.trim() === "") delete production!.playerNameOverrides[puuid];
              else production!.playerNameOverrides[puuid] = next;
              updateDirty();
            },
          ),
        );
      }
    }

    return wrapper;
  }

  function setOverride(puuid: string, next: string, raw: string): void {
    if (next.trim() === "" || next === raw) {
      delete production!.playerNameOverrides[puuid];
    } else {
      production!.playerNameOverrides[puuid] = next;
    }
  }

  function renderLogoSlot(slot: HTMLElement, url: string | null): void {
    slot.replaceChildren();
    if (url === null) {
      slot.append(el("span", "logo-empty", "No logo"));
    } else {
      slot.append(img(url, "logo-preview", "Team logo"));
    }
  }

  async function uploadLogo(
    input: HTMLInputElement,
    team: ProductionConfig["teams"][number],
    slot: HTMLElement,
    trigger: HTMLButtonElement,
  ): Promise<void> {
    const file = input.files?.[0];
    input.value = "";
    if (file === undefined) return;
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
      infoDialog("Logo not uploaded", "Use a PNG, JPEG, or WebP image.");
      return;
    }
    if (file.size > MAX_LOGO_BYTES) {
      infoDialog("Logo not uploaded", "The logo must be at most 2 MB.");
      return;
    }

    trigger.disabled = true;
    trigger.textContent = "Uploading…";
    try {
      const path = await api().uploadLogo(groupCode!, file);
      team.logoUrl = new URL(path, location.origin).toString();
      renderLogoSlot(slot, team.logoUrl);
      updateDirty();
      toast("Logo uploaded. Save changes to apply it.");
    } catch (error) {
      infoDialog("Logo upload failed", messageOf(error));
    } finally {
      trigger.disabled = false;
      trigger.textContent = "Upload";
    }
  }

  function renderFormat(): void {
    if (formArea === null || production === null) return;
    const settings = el("section", "format-section");
    settings.append(displayTitle("Tournament settings"));

    const name = textFieldFor(
      "Tournament name",
      production.tournament.name,
      "tournament.name",
      "Tournament name, e.g. Masters Shanghai",
      (value) => {
        production!.tournament.name = value;
        updateDirty();
      },
    );
    settings.append(name.el);

    const format = segmented(
      "Series format",
      SERIES_FORMATS.map((value) => ({ value, label: value })),
      production.seriesFormat,
      (value) => {
        production!.seriesFormat = value;
        updateDirty();
      },
      "seriesFormat",
    );
    settings.append(format.el);

    settings.append(el("h2", "section-title", "Timeouts"));
    const counts = segmented(
      "Timeouts per team",
      [1, 2, 3].map((value) => ({ value, label: String(value) })),
      production.timeout.countsPerTeam,
      (value) => {
        production!.timeout.countsPerTeam = value;
        updateDirty();
      },
      "timeout.countsPerTeam",
    );
    settings.append(counts.el);
    if (![1, 2, 3].includes(production.timeout.countsPerTeam)) {
      settings.append(
        el(
          "p",
          "field-hint",
          `Saved value: ${production.timeout.countsPerTeam} timeouts. Choose 1–3 to change it.`,
        ),
      );
    }

    const duration = div("duration-field");
    duration.append(el("div", "field-label", "Timeout duration"));
    const range = el("input", "range-input");
    range.type = "range";
    range.min = "1";
    range.max = "600";
    range.step = "1";
    range.value = String(clampSeconds(production.timeout.durationMs));
    range.setAttribute("aria-label", "Timeout duration in seconds");
    const output = el(
      "output",
      "range-output",
      `${Math.round(production.timeout.durationMs / 1000)} Seconds`,
    );
    range.addEventListener("input", () => {
      production!.timeout.durationMs = Number(range.value) * 1000;
      output.textContent = `${range.value} Seconds`;
      updateDirty();
    });
    duration.append(range, output);
    settings.append(duration);

    const fileSection = el("section", "config-file-section");
    fileSection.append(sectionTitle("Configuration file"));
    const fileActions = div("file-actions");
    fileActions.append(
      button("Export JSON", () => void exportConfig(), "btn btn-secondary"),
      button("Import JSON", () => importInput.click(), "btn btn-secondary"),
    );
    const importInput = el("input", "visually-hidden");
    importInput.type = "file";
    importInput.accept = "application/json,.json";
    importInput.addEventListener("change", () => void importConfig(importInput));
    fileSection.append(fileActions, importInput);
    settings.append(fileSection);

    formArea.append(settings);
  }

  function playerField(
    label: string,
    value: string,
    errorKey: string,
    onInput: (value: string) => void,
  ): HTMLElement {
    const input = el("input", "field-input player-input");
    input.type = "text";
    input.value = value;
    input.maxLength = 64;
    input.placeholder = label;
    input.setAttribute("aria-label", label);
    input.addEventListener("input", () => onInput(input.value));
    const error = el("div", "field-error");
    error.dataset.error = errorKey;
    error.textContent = fieldErrors[errorKey] ?? "";
    input.setAttribute("aria-invalid", String(Boolean(fieldErrors[errorKey])));
    const wrapper = div("player-input-field");
    wrapper.append(input, error);
    return wrapper;
  }

  function textFieldFor(
    label: string,
    value: string,
    errorKey: string,
    placeholder: string,
    onInput: (value: string) => void,
    maxLength?: number,
  ): TextField {
    const field = textField({
      label,
      value,
      placeholder,
      onInput,
      ...(maxLength === undefined ? {} : { maxLength }),
    });
    field.error.dataset.error = errorKey;
    setFieldError(field, fieldErrors[errorKey]);
    return field;
  }

  async function saveConfig(): Promise<void> {
    if (production === null || saving) return;
    generalError = "";
    fieldErrors = validateProduction(production);
    if (Object.keys(fieldErrors).length > 0) {
      showFieldErrors();
      toast("Fix the highlighted fields before saving.");
      return;
    }

    saving = true;
    setSaving(true);
    try {
      const savedConfig = await api().saveConfig(groupCode!, production);
      production = structuredClone(savedConfig.production);
      saved = structuredClone(savedConfig.production);
      fieldErrors = {};
      renderPage(savedConfig);
      toast("Configuration saved.");
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        context.sessionExpired();
        return;
      }
      if (error instanceof ApiError && error.status === 422) {
        fieldErrors = errorsFromDetails(error.details);
        if (Object.keys(fieldErrors).length === 0) {
          generalError = error.message;
          renderForm();
        } else {
          showFieldErrors();
        }
      } else {
        generalError = messageOf(error);
        renderForm();
      }
      toast(generalError || "Fix the highlighted fields before saving.");
    } finally {
      saving = false;
      setSaving(false);
    }
  }

  async function cancelChanges(): Promise<void> {
    if (dirty()) {
      const confirmed = await confirmDialog(
        "Discard unsaved changes?",
        "The form will return to the last saved configuration.",
        "Discard",
        true,
      );
      if (!confirmed) return;
    }
    production = structuredClone(saved!);
    fieldErrors = {};
    generalError = "";
    renderForm();
    const node = content.querySelector<HTMLElement>(".general-error");
    if (node !== null) node.hidden = true;
  }

  async function exportConfig(): Promise<void> {
    if (dirty()) {
      toast("Save or discard changes before exporting.");
      return;
    }
    try {
      const file = await api().exportConfig(groupCode!);
      downloadBlob(file.body, file.filename);
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        context.sessionExpired();
        return;
      }
      toast(messageOf(error));
    }
  }

  async function importConfig(input: HTMLInputElement): Promise<void> {
    const file = input.files?.[0];
    input.value = "";
    if (file === undefined || production === null) return;

    let document: unknown;
    try {
      document = JSON.parse(await file.text());
    } catch {
      infoDialog("Import rejected", "The selected file is not valid JSON. The current configuration was not changed.");
      return;
    }

    const envelope = document as {
      format?: unknown;
      version?: unknown;
      production?: unknown;
    };
    if (
      typeof envelope !== "object" || envelope === null ||
      envelope.format !== "obvs.production-config" ||
      envelope.version !== 1 ||
      typeof envelope.production !== "object" || envelope.production === null
    ) {
      infoDialog(
        "Import rejected",
        "This is not an OBVS production-config export. The current configuration was not changed.",
      );
      return;
    }

    const next = envelope.production as ProductionConfig;
    const changes = diffPaths(saved, next);
    if (changes.length === 0) {
      toast("The imported configuration is identical.");
      return;
    }

    const confirmed = await confirmDialog(
      "Import configuration?",
      `This will change:\n${changes.slice(0, 24).join("\n")}${changes.length > 24 ? "\n…" : ""}`,
      "Apply import",
    );
    if (!confirmed) return;

    try {
      const imported = await api().importConfig(groupCode!, document);
      production = structuredClone(imported.production);
      saved = structuredClone(imported.production);
      fieldErrors = {};
      generalError = "";
      renderPage(imported);
      toast("Configuration imported.");
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        context.sessionExpired();
        return;
      }
      let details = "";
      if (error instanceof ApiError && error.status === 422) {
        fieldErrors = errorsFromDetails(error.details);
        if (Object.keys(fieldErrors).length === 0) {
          generalError = error.message;
          renderForm();
        } else {
          showFieldErrors();
        }
        if (error.details.length > 0) details = `\n\n${error.details.join("\n")}`;
      } else {
        generalError = messageOf(error);
        renderForm();
      }
      infoDialog(
        "Import rejected",
        `${messageOf(error)}${details}\n\nThe current configuration was not changed.`,
      );
    }
  }

  function dirty(): boolean {
    return production !== null && saved !== null &&
      JSON.stringify(production) !== JSON.stringify(saved);
  }

  function updateDirty(): void {
    if (footer === null) return;
    footer.classList.toggle("visible", dirty());
    const save = footer.querySelector<HTMLButtonElement>(".btn:not(.btn-secondary)");
    const cancel = footer.querySelector<HTMLButtonElement>(".btn-secondary");
    if (save !== null) save.disabled = !dirty() || saving;
    if (cancel !== null) cancel.disabled = saving;
    const general = content.querySelector<HTMLElement>(".general-error");
    if (general !== null) {
      general.textContent = generalError;
      general.hidden = generalError === "";
    }
  }

  function setSaving(value: boolean): void {
    const save = footer?.querySelector<HTMLButtonElement>(".btn:not(.btn-secondary)");
    if (save !== null && save !== undefined) {
      save.textContent = value ? "Saving…" : "Save changes";
      save.disabled = value;
    }
  }

  function destroy(): void {
    cancelled = true;
    preview?.destroy();
    context.setDirtyGuard(null);
    if (beforeUnload !== null) window.removeEventListener("beforeunload", beforeUnload);
  }

  beforeUnload = (event) => {
    if (!dirty()) return;
    event.preventDefault();
    event.returnValue = "";
  };
  window.addEventListener("beforeunload", beforeUnload);

  return { destroy };
}

function clampSeconds(durationMs: number): number {
  return Math.min(600, Math.max(1, Math.round(durationMs / 1000)));
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : "The request failed.";
}
