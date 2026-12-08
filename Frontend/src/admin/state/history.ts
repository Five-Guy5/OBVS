import type { StatusReport } from "../api-types.js";

export interface StatusSample {
  at: number;
  events: number;
  latency: number | null;
}

export function appendSample(
  history: readonly StatusSample[],
  status: StatusReport,
  now = Date.now(),
  max = 60,
): StatusSample[] {
  const latency = status.totals.latency.lastMs ?? status.totals.latency.averageMs;
  return [
    ...history,
    { at: now, events: status.totals.eventRatePerSecond, latency },
  ].slice(-max);
}

/** SVG polyline points for a fixed 0-based, max-scaled chart. */
export function linePoints(
  values: ReadonlyArray<number | null>,
  width: number,
  height: number,
): string {
  if (values.length === 0) return "";

  const present = values.filter((value): value is number => value !== null);
  const max = Math.max(1, ...present) * 1.35;
  const inset = 12;

  return values
    .map((value, index) => {
      const x = values.length === 1 ? 0 : (index / (values.length - 1)) * width;
      const y = height - inset - ((value ?? 0) / max) * (height - inset * 2);
      return `${round(x)},${round(y)}`;
    })
    .join(" ");
}

export function formatLogTime(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? iso
    : date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

function round(value: number): number {
  return Math.round(value * 10) / 10;
}
