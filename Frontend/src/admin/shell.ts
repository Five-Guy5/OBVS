import logo from "./assets/obvs-logo.svg";
import { div, el, img, span } from "../ui/dom.js";
import { icon } from "./components/icons.js";
import { api, isUnauthorized } from "./api.js";
import type { AdminSession } from "./api-types.js";

export interface ShellOptions {
  session: AdminSession;
  groupCode: string | null;
  fixture: string | null;
  active: "dashboard" | "configure" | "series" | "overlays" | "monitoring";
  navigate: (path: string) => void;
  selectGroup: (groupCode: string) => void;
  sessionExpired: () => void;
  logout: () => void;
}

export interface Shell {
  el: HTMLElement;
  main: HTMLElement;
  destroy(): void;
}

const NAV = [
  { id: "dashboard", label: "Dashboard", path: "/admin/dashboard", icon: "dashboard" },
  { id: "configure", label: "Configure", path: "/admin/configure", icon: "sliders" },
  { id: "series", label: "Series", path: "/admin/series", icon: "trophy" },
  { id: "overlays", label: "Overlays", path: "/admin/overlays", icon: "monitor" },
  { id: "monitoring", label: "Monitoring", path: "/admin/monitoring", icon: "pulse" },
] as const;

export function renderShell(options: ShellOptions): Shell {
  const sidebar = el("aside", "admin-sidebar");
  const brand = div("sidebar-brand");
  const mark = img(logo, "sidebar-logo", "OBVS");
  brand.append(mark, span("sidebar-tagline", "Open Broadcasting Valorant Software"));

  const group = el("button", "sidebar-group");
  group.type = "button";
  group.setAttribute("aria-haspopup", "listbox");
  group.setAttribute("aria-expanded", "false");
  group.setAttribute("aria-controls", "admin-group-menu");
  const groupLabel = span(
    "sidebar-group-code",
    options.groupCode === null ? "Select a group" : options.groupCode,
  );
  group.append(
    span("sidebar-group-kicker", "GROUP"),
    groupLabel,
    icon("chevron", "sidebar-group-chevron"),
  );

  const menu = div("sidebar-group-menu");
  menu.id = "admin-group-menu";
  menu.hidden = true;
  const groupWrap = div("sidebar-group-wrap", group, menu);

  let onOutside: ((event: MouseEvent) => void) | null = null;
  let onEscape: ((event: KeyboardEvent) => void) | null = null;

  function closeMenu(): void {
    menu.hidden = true;
    group.setAttribute("aria-expanded", "false");
    if (onOutside !== null) document.removeEventListener("click", onOutside);
    if (onEscape !== null) document.removeEventListener("keydown", onEscape);
    onOutside = null;
    onEscape = null;
  }

  function openMenu(): void {
    menu.hidden = false;
    group.setAttribute("aria-expanded", "true");
    onOutside = (event) => {
      if (!groupWrap.contains(event.target as Node)) closeMenu();
    };
    onEscape = (event) => {
      if (event.key === "Escape") {
        closeMenu();
        group.focus();
      }
    };
    document.addEventListener("click", onOutside);
    document.addEventListener("keydown", onEscape);
    void loadGroups();
  }

  group.addEventListener("click", (event) => {
    event.stopPropagation();
    if (menu.hidden) openMenu();
    else closeMenu();
  });

  async function loadGroups(): Promise<void> {
    menu.replaceChildren(
      el("div", "sidebar-group-menu-title", "Switch group"),
      el("div", "sidebar-group-menu-empty", "Loading groups…"),
    );

    const [groupsResult, statusResult] = await Promise.allSettled([
      api().listGroups(),
      api().getStatus(),
    ]);
    if (!menu.isConnected || menu.hidden) return;

    if (
      (groupsResult.status === "rejected" && isUnauthorized(groupsResult.reason)) ||
      (statusResult.status === "rejected" && isUnauthorized(statusResult.reason))
    ) {
      closeMenu();
      options.sessionExpired();
      return;
    }

    const codes = new Set<string>();
    if (groupsResult.status === "fulfilled") {
      for (const saved of groupsResult.value) codes.add(saved.groupCode);
    }
    if (statusResult.status === "fulfilled") {
      for (const match of statusResult.value.matches) codes.add(match.groupCode);
    }
    if (options.groupCode !== null) codes.add(options.groupCode);

    const ordered = [...codes].sort((left, right) => left.localeCompare(right));
    menu.replaceChildren(el("div", "sidebar-group-menu-title", "Switch group"));

    if (ordered.length === 0) {
      menu.append(el("div", "sidebar-group-menu-empty", "No groups yet."));
    } else {
      const list = div("sidebar-group-options");
      list.setAttribute("role", "listbox");
      list.setAttribute("aria-label", "Group code");
      for (const code of ordered) {
        const selected = code === options.groupCode;
        const item = el("button", `sidebar-group-option${selected ? " selected" : ""}`);
        item.type = "button";
        item.setAttribute("role", "option");
        item.setAttribute("aria-selected", String(selected));
        item.append(
          selected
            ? icon("check", "sidebar-group-option-icon")
            : span("sidebar-group-option-spacer"),
          span("sidebar-group-option-code", code),
        );
        item.addEventListener("click", () => {
          closeMenu();
          options.selectGroup(code);
        });
        list.append(item);
      }
      menu.append(list);
    }

    const manage = el("button", "sidebar-group-manage", "Manage groups…");
    manage.type = "button";
    manage.addEventListener("click", () => {
      closeMenu();
      options.navigate(withGroup("/admin/dashboard", options.groupCode, options.fixture));
    });
    menu.append(manage);
  }

  const nav = el("nav", "sidebar-nav");
  nav.setAttribute("aria-label", "Admin");
  for (const item of NAV) {
    const link = el("a", `nav-item${item.id === options.active ? " active" : ""}`);
    link.href = withGroup(item.path, options.groupCode, options.fixture);
    link.append(icon(item.icon, "nav-icon"), span("nav-label", item.label));
    if (item.id === options.active) link.setAttribute("aria-current", "page");
    link.addEventListener("click", (event) => {
      event.preventDefault();
      options.navigate(withGroup(item.path, options.groupCode, options.fixture));
    });
    nav.append(link);
  }

  const user = div(
    "sidebar-user",
    span("sidebar-user-kicker", "Signed in as"),
    span("sidebar-user-name", options.session.name),
  );

  const logout = el("button", "sidebar-logout");
  logout.type = "button";
  logout.append(icon("logout"), span("", "Log out"));
  logout.addEventListener("click", () => options.logout());

  sidebar.append(brand, groupWrap, nav, user, logout);
  const main = el("main", "admin-main");
  const shell = div("admin-shell");
  shell.append(sidebar, main);

  return {
    el: shell,
    main,
    destroy: closeMenu,
  };
}

function withGroup(path: string, groupCode: string | null, fixture: string | null): string {
  const query = new URLSearchParams();
  if (groupCode !== null) query.set("group", groupCode);
  if (fixture !== null) query.set("fixture", fixture);
  const text = query.toString();
  return text === "" ? path : `${path}?${text}`;
}
