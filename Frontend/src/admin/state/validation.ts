import type { ProductionConfig } from "@obvs/protocol";

export type FieldErrors = Record<string, string>;

const TRICODE = /^[A-Za-z0-9]{1,5}$/;

const ERROR_LABELS: Record<string, string> = {
  "tournament.name": "Tournament name",
  "teams.side": "Starting side",
  "teams.0.name": "Team 1 name",
  "teams.0.tricode": "Team 1 tricode",
  "teams.1.name": "Team 2 name",
  "teams.1.tricode": "Team 2 tricode",
  "seriesFormat": "Series format",
  "timeout.durationMs": "Timeout duration",
  "timeout.countsPerTeam": "Timeouts per team",
};

/** Names the field and problem in one line, including errors on a hidden tab. */
export function errorSummary(errors: FieldErrors): string {
  return Object.entries(errors)
    .map(([key, message]) => {
      const label = key.startsWith("playerNameOverrides.")
        ? "Player name"
        : ERROR_LABELS[key] ?? key;
      return `${label}: ${message}`;
    })
    .join(" ");
}

export function validateProduction(production: ProductionConfig): FieldErrors {
  const errors: FieldErrors = {};

  if (production.teams[0].startingSide === production.teams[1].startingSide) {
    errors["teams.side"] = "Teams must start on opposite sides.";
  }

  for (const index of [0, 1] as const) {
    const team = production.teams[index];
    if (team.name.trim().length === 0 || team.name.length > 64) {
      errors[`teams.${index}.name`] = "Enter 1–64 characters.";
    }
    if (!TRICODE.test(team.tricode)) {
      errors[`teams.${index}.tricode`] = "Use 1–5 letters or digits.";
    }
  }

  if (production.tournament.name.trim().length === 0 || production.tournament.name.length > 64) {
    errors["tournament.name"] = "Enter 1–64 characters.";
  }
  if (production.timeout.durationMs < 1_000 || production.timeout.durationMs > 600_000) {
    errors["timeout.durationMs"] = "Use 1–600 seconds.";
  }
  if (
    !Number.isInteger(production.timeout.countsPerTeam) ||
    production.timeout.countsPerTeam < 0 ||
    production.timeout.countsPerTeam > 10
  ) {
    errors["timeout.countsPerTeam"] = "Use 0–10 timeouts.";
  }

  for (const [puuid, name] of Object.entries(production.playerNameOverrides)) {
    if (name.trim().length === 0 || name.length > 64) {
      errors[`playerNameOverrides.${puuid}`] = "Enter 1–64 characters.";
    }
  }

  return errors;
}

/** Turn Server `details` paths such as `teams[0].name` into the form's keys. */
export function errorsFromDetails(details: readonly string[]): FieldErrors {
  const errors: FieldErrors = {};

  for (const detail of details) {
    const separator = detail.indexOf(":");
    const path = (separator === -1 ? detail : detail.slice(0, separator)).trim();
    const message = (separator === -1 ? "Invalid value." : detail.slice(separator + 1)).trim();
    const normalized = path
      .replace(/\[(\d+)\]/g, ".$1")
      .replace(/^teams\.(\d+)\.startingSide$/, "teams.side");

    errors[normalized] ??= message;
  }

  return errors;
}
