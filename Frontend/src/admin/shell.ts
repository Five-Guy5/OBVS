import logo from "./assets/obvs-logo.svg";
import { div, el, img, span } from "../ui/dom.js";
import { icon } from "./components/icons.js";
import type { AdminSession } from "./api-types.js";

export interface ShellOptions {
  session: AdminSession;
  groupCode: string | null;
  fixture: string | null;
  active: "dashboard" | "configure" | "series" | "overlays" | "monitoring";
  navigate: (path: string) => void;
  logout: () => void;
}

export interface Shell {
  el: HTMLElement;
  main: HTMLElement;
}

const NAV = [
  { id: "dashboard", label: "Dashboard", path: "/admin/dashboard", icon: null },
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
  const groupLabel = span(
    "sidebar-group-code",
    options.groupCode === null ? "Select a group" : options.groupCode,
  );
  group.append(
    span("sidebar-group-kicker", options.groupCode === null ? "GROUP" : "GROUP"),
    groupLabel,
    icon("chevron", "sidebar-group-chevron"),
  );
  group.addEventListener("click", () => options.navigate("/admin/dashboard"));

  const nav = el("nav", "sidebar-nav");
  nav.setAttribute("aria-label", "Admin");
  for (const item of NAV) {
    const link = el("a", `nav-item${item.id === options.active ? " active" : ""}`);
    link.href = withGroup(item.path, options.groupCode, options.fixture);
    if (item.icon === null) {
      link.append(span("nav-icon nav-icon-empty"));
    } else {
      link.append(icon(item.icon, "nav-icon"));
    }
    link.append(span("nav-label", item.label));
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

  sidebar.append(brand, group, nav, user, logout);
  const main = el("main", "admin-main");
  const shell = div("admin-shell");
  shell.append(sidebar, main);

  return { el: shell, main };
}

function withGroup(path: string, groupCode: string | null, fixture: string | null): string {
  const query = new URLSearchParams();
  if (groupCode !== null) query.set("group", groupCode);
  if (fixture !== null) query.set("fixture", fixture);
  const text = query.toString();
  return text === "" ? path : `${path}?${text}`;
}
