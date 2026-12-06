import type { PlayerKda, PlayerUlt } from "@obvs/protocol";

export function formatTimer(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) {
    return "--:--";
  }

  const total = Math.max(0, Math.ceil(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

export function formatKda(kda: PlayerKda | null): string {
  return kda === null ? "— / — / —" : `${kda.kills} / ${kda.deaths} / ${kda.assists}`;
}

export function formatKdaCompact(kda: PlayerKda | null): string {
  return kda === null ? "—/—/—" : `${kda.kills}/${kda.deaths}/${kda.assists}`;
}

export function formatMoney(money: number | null): string {
  return money === null || !Number.isFinite(money) ? "—" : String(Math.trunc(money));
}

export function formatSpend(spend: number | null | undefined): string | null {
  if (spend == null || !Number.isFinite(spend) || spend <= 0) {
    return null;
  }

  return `-${Math.trunc(spend)}`;
}

export function ultState(ult: PlayerUlt | null): { points: number; max: number; ready: boolean } | null {
  if (ult === null || !Number.isFinite(ult.max) || ult.max <= 0) {
    return null;
  }

  const max = Math.max(1, Math.trunc(ult.max));
  const points = Math.max(0, Math.min(max, Math.trunc(ult.points)));
  return { points, max, ready: points >= max };
}

export function displayName(name: string, fallback = "PLAYER"): string {
  const trimmed = name.trim();
  return trimmed === "" ? fallback : trimmed;
}
