import { div, el, span } from "../../ui/dom.js";
import type { Child } from "../../ui/dom.js";
import { icon, type IconName } from "./icons.js";

let fieldSeq = 0;

export function button(
  label: string,
  onClick: () => void,
  className = "btn",
  iconName?: IconName,
): HTMLButtonElement {
  const node = el("button", className);
  node.type = "button";
  if (iconName !== undefined) node.append(icon(iconName));
  if (label !== "") node.append(span("btn-label", label));
  node.addEventListener("click", onClick);
  return node;
}

export function iconButton(
  label: string,
  iconName: IconName,
  onClick: () => void,
  className = "icon-btn",
): HTMLButtonElement {
  const node = el("button", className);
  node.type = "button";
  node.title = label;
  node.setAttribute("aria-label", label);
  node.append(icon(iconName));
  node.addEventListener("click", onClick);
  return node;
}

export function pageTitle(text: string): HTMLElement {
  return el("h1", "page-title", text);
}

export function sectionTitle(text: string): HTMLElement {
  return el("h2", "section-title", text);
}

/** Large black display heading used by the prototype's Settings/Previews blocks. */
export function displayTitle(text: string): HTMLElement {
  return el("h2", "display-title", text);
}

export interface TextFieldOptions {
  label: string;
  value: string;
  placeholder?: string;
  type?: string;
  maxLength?: number;
  inputMode?: "text" | "numeric" | "url";
  onInput?: (value: string) => void;
  errorKey?: string;
}

export interface TextField {
  el: HTMLElement;
  input: HTMLInputElement;
  error: HTMLElement;
  key: string;
}

export function textField(options: TextFieldOptions): TextField {
  const id = `admin-field-${++fieldSeq}`;
  const error = el("div", "field-error");
  error.id = `${id}-error`;
  error.setAttribute("role", "alert");
  const input = el("input", "field-input");
  input.id = id;
  input.type = options.type ?? "text";
  input.value = options.value;
  input.maxLength = options.maxLength ?? 2048;
  if (options.placeholder !== undefined) input.placeholder = options.placeholder;
  if (options.inputMode !== undefined) input.inputMode = options.inputMode;
  input.setAttribute("aria-describedby", error.id);
  input.addEventListener("input", () => options.onInput?.(input.value));

  const label = el("label", "field-label", options.label);
  label.htmlFor = id;
  const wrapper = div("field");
  wrapper.append(label, input, error);

  return { el: wrapper, input, error, key: options.errorKey ?? options.label };
}

export function setFieldError(field: TextField, message: string | undefined): void {
  field.error.textContent = message ?? "";
  field.input.setAttribute("aria-invalid", String(Boolean(message)));
}

export function fieldError(
  container: ParentNode,
  key: string,
  message: string,
): void {
  const node = container.querySelector<HTMLElement>(`[data-error="${cssEscape(key)}"]`);
  if (node !== null) {
    node.textContent = message;
  }
}

export interface SegmentOption<T extends string | number> {
  value: T;
  label: string;
}

export interface Segmented<T extends string | number> {
  el: HTMLElement;
  set(value: T): void;
  value(): T;
}

export function segmented<T extends string | number>(
  label: string,
  options: ReadonlyArray<SegmentOption<T>>,
  initial: T,
  onChange: (value: T) => void,
  errorKey?: string,
): Segmented<T> {
  let current = initial;
  const buttons = options.map((option) => {
    const node = el("button", "segment");
    node.type = "button";
    node.textContent = option.label;
    node.setAttribute("aria-pressed", String(option.value === current));
    node.addEventListener("click", () => {
      current = option.value;
      for (const [index, candidate] of options.entries()) {
        buttons[index]?.setAttribute("aria-pressed", String(candidate.value === current));
      }
      onChange(current);
    });
    return node;
  });

  const wrapper = div("segmented-field");
  if (label !== "") wrapper.append(el("div", "field-label", label));
  const group = div("segmented");
  group.setAttribute("role", "group");
  group.setAttribute("aria-label", label);
  group.append(...buttons);
  const error = el("div", "field-error");
  if (errorKey !== undefined) error.dataset.error = errorKey;
  wrapper.append(group, error);

  return {
    el: wrapper,
    set(value) {
      current = value;
      for (const [index, candidate] of options.entries()) {
        buttons[index]?.setAttribute("aria-pressed", String(candidate.value === current));
      }
    },
    value: () => current,
  };
}

export function statusDot(
  state: "online" | "offline" | "warning" | "disabled",
  label: string,
): HTMLElement {
  return el(
    "span",
    "status-pill",
    span(`status-dot ${state}`),
    span("status-label", label),
  );
}

export function spinner(label = "Loading…"): HTMLElement {
  return el("div", "loading-state", span("spinner"), span("loading-label", label));
}

export function skeleton(className = "skeleton"): HTMLElement {
  return div(className);
}

export function emptyState(title: string, detail?: string): HTMLElement {
  const node = div("empty-state");
  node.append(el("div", "empty-title", title));
  if (detail !== undefined) node.append(el("div", "empty-detail", detail));
  return node;
}

export function errorBanner(message: string, onRetry?: () => void): HTMLElement {
  const node = div("error-banner");
  node.setAttribute("role", "alert");
  node.append(icon("alert"), span("error-text", message));
  if (onRetry !== undefined) {
    node.append(button("Retry", onRetry, "btn btn-small", "retry"));
  }
  return node;
}

export function toast(message: string): void {
  let host = document.querySelector<HTMLElement>(".admin-toasts");
  if (host === null) {
    host = div("admin-toasts");
    host.setAttribute("aria-live", "polite");
    document.body.append(host);
  }
  const item = div("admin-toast", message);
  host.append(item);
  window.setTimeout(() => item.remove(), 2600);
}

export function confirmDialog(
  title: string,
  body: string,
  confirmLabel = "Confirm",
  danger = false,
): Promise<boolean> {
  return new Promise((resolve) => {
    const dialog = el("dialog", "admin-dialog");
    const heading = el("h2", "dialog-title", title);
    const text = el("p", "dialog-body", body);
    const actions = div("dialog-actions");
    const cancel = button("Cancel", () => finish(false), "btn btn-secondary");
    const confirm = button(confirmLabel, () => finish(true), danger ? "btn btn-danger" : "btn");
    actions.append(cancel, confirm);
    dialog.append(heading, text, actions);

    function finish(value: boolean): void {
      dialog.close();
      dialog.remove();
      resolve(value);
    }

    dialog.addEventListener("cancel", (event) => {
      event.preventDefault();
      finish(false);
    });
    document.body.append(dialog);
    dialog.showModal();
    cancel.focus();
  });
}

export function infoDialog(title: string, body: string, closeLabel = "Close"): void {
  const dialog = el("dialog", "admin-dialog");
  const heading = el("h2", "dialog-title", title);
  const text = el("p", "dialog-body", body);
  const actions = div("dialog-actions");
  const close = button(closeLabel, () => {
    dialog.close();
    dialog.remove();
  });
  actions.append(close);
  dialog.append(heading, text, actions);
  dialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    dialog.close();
    dialog.remove();
  });
  document.body.append(dialog);
  dialog.showModal();
  close.focus();
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function formatBytes(bytes: number | null): string {
  if (bytes === null) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
}

export function appendChildren(parent: HTMLElement, children: Child[]): void {
  parent.append(...children);
}

function cssEscape(value: string): string {
  return value.replace(/["\\]/g, "\\$&");
}
