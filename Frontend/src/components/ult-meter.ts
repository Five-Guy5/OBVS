import type { PlayerUlt } from "@obvs/protocol";

import { div, img, span } from "../ui/dom.js";
import { ultState } from "../state/format.js";

export function ultMeter(ult: PlayerUlt | null, icon: string | null): HTMLElement {
  const state = ultState(ult);
  const root = div("ult-meter");

  if (state === null || icon === null) {
    root.classList.add("hidden");
    return root;
  }

  root.append(img(icon, "ult-meter-icon", ""));

  if (state.ready) {
    root.classList.add("ready");
    root.append(span("ult-meter-ready", "ULTIMATE READY"));
    return root;
  }

  const segments = div("ult-meter-segments");
  for (let index = 0; index < state.max; index += 1) {
    segments.append(span(index < state.points ? "ult-segment filled" : "ult-segment"));
  }
  root.append(segments);
  return root;
}

export function ultRing(ult: PlayerUlt | null, icon: string | null, size = 52): HTMLElement {
  const state = ultState(ult);
  const root = div("ult-ring");

  if (state === null || icon === null) {
    root.classList.add("hidden");
    return root;
  }

  root.style.width = `${size}px`;
  root.style.height = `${size}px`;
  root.setAttribute("role", "img");
  root.setAttribute("aria-label", `Ultimate ${state.points} of ${state.max}`);

  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 64 64");
  svg.setAttribute("class", "ult-ring-svg");

  const gap = Math.min(9, 360 / state.max / 3);
  for (let index = 0; index < state.max; index += 1) {
    const start = -90 + (index * 360) / state.max + gap / 2;
    const end = -90 + ((index + 1) * 360) / state.max - gap / 2;
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", arcPath(32, 32, 27, start, end));
    path.setAttribute("class", index < state.points ? "ult-ring-segment filled" : "ult-ring-segment");
    svg.append(path);
  }

  root.classList.toggle("ready", state.ready);
  root.append(svg, img(icon, "ult-ring-icon", ""));
  return root;
}

function arcPath(cx: number, cy: number, radius: number, startDeg: number, endDeg: number): string {
  const start = polar(cx, cy, radius, startDeg);
  const end = polar(cx, cy, radius, endDeg);
  const large = Math.abs(endDeg - startDeg) > 180 ? 1 : 0;
  return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${radius} ${radius} 0 ${large} 1 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
}

function polar(cx: number, cy: number, radius: number, degrees: number): { x: number; y: number } {
  const radians = (degrees * Math.PI) / 180;
  return { x: cx + radius * Math.cos(radians), y: cy + radius * Math.sin(radians) };
}
