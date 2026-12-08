import type { SeriesFormat } from "@obvs/protocol";

export const OVERLAY_ROUTES = [
  { path: "/live", label: "Live Match", fixture: "live" },
  { path: "/agent-select", label: "Agent Select", fixture: "agent-select" },
  { path: "/timeout", label: "Timeout / Tech Pause", fixture: "timeout" },
  { path: "/leaderboard", label: "Leaderboard", fixture: "leaderboard" },
  { path: "/autoswitch", label: "Autoswitch", fixture: "live" },
] as const;

export type OverlayRoute = (typeof OVERLAY_ROUTES)[number];

export function overlayUrl(origin: string, route: string, groupCode: string): string {
  return `${origin}${route}?groupCode=${encodeURIComponent(groupCode)}`;
}

export function previewUrl(route: string, groupCode: string, fixture: string | null): string {
  if (fixture !== null) {
    const entry = OVERLAY_ROUTES.find((item) => item.path === route);
    return `${route}?fixture=${entry?.fixture ?? "live"}`;
  }
  return `${route}?groupCode=${encodeURIComponent(groupCode)}`;
}

export function winsNeeded(format: SeriesFormat): number {
  return format === "BO5" ? 3 : format === "BO3" ? 2 : 1;
}

export function startingWinOptions(format: SeriesFormat): number[] {
  return Array.from({ length: winsNeeded(format) }, (_, index) => index);
}

export function clampStartingWins(
  wins: readonly [number, number],
  format: SeriesFormat,
): [number, number] {
  const max = Math.max(0, winsNeeded(format) - 1);
  return [Math.min(wins[0], max), Math.min(wins[1], max)];
}
