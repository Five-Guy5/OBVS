export type IconName =
  | "sliders"
  | "trophy"
  | "monitor"
  | "pulse"
  | "dashboard"
  | "copy"
  | "external"
  | "logout"
  | "chevron"
  | "upload"
  | "trash"
  | "check"
  | "plus"
  | "x"
  | "alert"
  | "retry";

const PATHS: Record<IconName, string> = {
  sliders:
    '<path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/>',
  trophy:
    '<path d="M7 4h10v5a5 5 0 0 1-10 0V4Z"/><path d="M7 6H4v2a4 4 0 0 0 4 4M17 6h3v2a4 4 0 0 1-4 4"/><path d="M12 14v4M8 21h8M9 18h6"/>',
  monitor:
    '<rect x="3" y="5" width="18" height="12" rx="2"/><path d="m10 9 5 2-5 2V9ZM8 21h8"/>',
  pulse: '<path d="M3 12h4l2-6 4 12 2-6h6"/>',
  dashboard:
    '<rect x="4" y="4" width="6" height="6" rx="1"/><rect x="14" y="4" width="6" height="6" rx="1"/><rect x="4" y="14" width="6" height="6" rx="1"/><rect x="14" y="14" width="6" height="6" rx="1"/>',
  copy: '<rect x="8" y="8" width="11" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h2"/>',
  external: '<path d="M14 4h6v6M20 4l-9 9M19 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5"/>',
  logout: '<path d="M10 5H5a1 1 0 0 0-1 1v12a1 1 0 0 0 1 1h5M15 8l4 4-4 4M19 12H9"/>',
  chevron: '<path d="m8 10 4 4 4-4"/>',
  upload: '<path d="M12 16V4m0 0L7 9m5-5 5 5M4 17v2a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-2"/>',
  trash: '<path d="M4 7h16M9 7V5h6v2M7 7l1 13h8l1-13M10 11v5M14 11v5"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  x: '<path d="m6 6 12 12M18 6 6 18"/>',
  alert: '<path d="M12 8v5M12 17h.01"/><path d="M10.3 4.3 2.8 17a2 2 0 0 0 1.7 3h15a2 2 0 0 0 1.7-3L13.7 4.3a2 2 0 0 0-3.4 0Z"/>',
  retry: '<path d="M20 11a8 8 0 1 0-2.3 6.7M20 4v7h-7"/>',
};

export function icon(name: IconName, className = "admin-icon"): SVGSVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("class", className);
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.8");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.innerHTML = PATHS[name] ?? "";
  return svg;
}
