import type { ProductionConfig, SeriesFormat, TeamSide } from "@obvs/protocol";

export type ProductionParseResult =
  | { ok: true; production: ProductionConfig }
  | { ok: false; errors: string[] };

/** Envelope for config files moved between servers or group codes (S.5.1). */
export interface ProductionExport {
  format: typeof EXPORT_FORMAT;
  version: typeof EXPORT_VERSION;
  exportedAt: string;
  groupCode: string;
  production: ProductionConfig;
}

export const EXPORT_FORMAT = "obvs.production-config";
export const EXPORT_VERSION = 1;

// `satisfies` keeps each list in step with the protocol unions at compile time.
const SERIES_FORMATS = { BO1: true, BO3: true, BO5: true } as const satisfies Record<
  SeriesFormat,
  true
>;
const TEAM_SIDES = { attack: true, defense: true } as const satisfies Record<TeamSide, true>;

const CONTROL_CHARACTERS = /[\x00-\x1f\x7f]/;
const TRICODE_PATTERN = /^[A-Za-z0-9]{1,5}$/;
const TOAST_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_NAME_LENGTH = 64;
const MAX_TOAST_TEXT_LENGTH = 200;
const MAX_URL_LENGTH = 2048;
const MAX_PUUID_LENGTH = 128;
const MAX_SPONSORS = 50;
const MAX_TOASTS = 50;
const MAX_NAME_OVERRIDES = 100;

type Values = Record<string, unknown>;

/**
 * Check an untrusted production config. Every problem is reported at once, each
 * prefixed with its path, so an admin can fix an import in one pass.
 */
export function parseProductionConfig(input: unknown): ProductionParseResult {
  const errors: string[] = [];
  const config = expectObject(input, "config", errors, [
    "tournament",
    "teams",
    "seriesFormat",
    "timeout",
    "sponsors",
    "watermark",
    "playerNameOverrides",
    "toasts",
  ]);

  if (config === null) {
    return { ok: false, errors };
  }

  const tournament = expectObject(config.tournament, "tournament", errors, [
    "name",
    "logoUrl",
    "backdropUrl",
  ]);

  if (tournament !== null) {
    checkName(tournament.name, "tournament.name", errors);
    checkUrl(tournament.logoUrl, "tournament.logoUrl", errors, true);
    checkUrl(tournament.backdropUrl, "tournament.backdropUrl", errors, true);
  }

  if (!Array.isArray(config.teams) || config.teams.length !== 2) {
    errors.push("teams: must list exactly two teams.");
  } else {
    config.teams.forEach((entry, index) => {
      const team = expectObject(entry, `teams[${index}]`, errors, [
        "name",
        "tricode",
        "logoUrl",
        "startingSide",
      ]);

      if (team === null) {
        return;
      }

      checkName(team.name, `teams[${index}].name`, errors);
      if (typeof team.tricode !== "string" || !TRICODE_PATTERN.test(team.tricode)) {
        errors.push(`teams[${index}].tricode: must be 1-5 letters or digits.`);
      }
      checkUrl(team.logoUrl, `teams[${index}].logoUrl`, errors, true);
      if (!isOneOf(TEAM_SIDES, team.startingSide)) {
        errors.push(`teams[${index}].startingSide: must be "attack" or "defense".`);
      }
    });

    const [first, second] = config.teams as Values[];
    if (first?.startingSide !== undefined && first.startingSide === second?.startingSide) {
      errors.push("teams: the two teams must start on opposite sides.");
    }
  }

  if (!isOneOf(SERIES_FORMATS, config.seriesFormat)) {
    errors.push('seriesFormat: must be "BO1", "BO3", or "BO5".');
  }

  const timeout = expectObject(config.timeout, "timeout", errors, ["durationMs", "countsPerTeam"]);

  if (timeout !== null) {
    checkInteger(timeout.durationMs, "timeout.durationMs", errors, 1_000, 600_000);
    checkInteger(timeout.countsPerTeam, "timeout.countsPerTeam", errors, 0, 10);
  }

  if (!Array.isArray(config.sponsors) || config.sponsors.length > MAX_SPONSORS) {
    errors.push(`sponsors: must be a list of at most ${MAX_SPONSORS} sponsors.`);
  } else {
    config.sponsors.forEach((entry, index) => {
      const sponsor = expectObject(entry, `sponsors[${index}]`, errors, [
        "name",
        "logoUrl",
        "durationMs",
      ]);

      if (sponsor !== null) {
        checkName(sponsor.name, `sponsors[${index}].name`, errors);
        checkUrl(sponsor.logoUrl, `sponsors[${index}].logoUrl`, errors, false);
        checkInteger(sponsor.durationMs, `sponsors[${index}].durationMs`, errors, 1_000, 300_000);
      }
    });
  }

  const watermark = expectObject(config.watermark, "watermark", errors, ["text", "enabled"]);

  if (watermark !== null) {
    checkText(watermark.text, "watermark.text", errors, 0, MAX_NAME_LENGTH);
    if (typeof watermark.enabled !== "boolean") {
      errors.push("watermark.enabled: must be true or false.");
    }
  }

  const overrides = expectObject(config.playerNameOverrides, "playerNameOverrides", errors, null);

  if (overrides !== null) {
    const entries = Object.entries(overrides);

    if (entries.length > MAX_NAME_OVERRIDES) {
      errors.push(`playerNameOverrides: at most ${MAX_NAME_OVERRIDES} players.`);
    }

    for (const [puuid, name] of entries) {
      if (puuid.length === 0 || puuid.length > MAX_PUUID_LENGTH) {
        errors.push(`playerNameOverrides: puuid keys must be 1-${MAX_PUUID_LENGTH} characters.`);
      }
      checkName(name, `playerNameOverrides.${puuid}`, errors);
    }
  }

  if (!Array.isArray(config.toasts) || config.toasts.length > MAX_TOASTS) {
    errors.push(`toasts: must be a list of at most ${MAX_TOASTS} presets.`);
  } else {
    const ids = new Set<string>();

    config.toasts.forEach((entry, index) => {
      const toast = expectObject(entry, `toasts[${index}]`, errors, ["id", "text"]);

      if (toast === null) {
        return;
      }

      if (typeof toast.id !== "string" || !TOAST_ID_PATTERN.test(toast.id)) {
        errors.push(`toasts[${index}].id: must be 1-64 letters, digits, hyphens, or underscores.`);
      } else if (ids.has(toast.id)) {
        errors.push(`toasts[${index}].id: "${toast.id}" is already used.`);
      } else {
        ids.add(toast.id);
      }
      checkText(toast.text, `toasts[${index}].text`, errors, 1, MAX_TOAST_TEXT_LENGTH);
    });
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  // Every field was checked above; a deep copy keeps the caller's object out of the store.
  return { ok: true, production: structuredClone(input) as ProductionConfig };
}

/** Check an untrusted export envelope; its group code may differ from the import target. */
export function parseProductionExport(input: unknown): ProductionParseResult {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return { ok: false, errors: ["export: must be a JSON object."] };
  }

  const values = input as Values;

  if (values.format !== EXPORT_FORMAT) {
    return { ok: false, errors: [`export.format: must be "${EXPORT_FORMAT}".`] };
  }

  if (values.version !== EXPORT_VERSION) {
    return { ok: false, errors: [`export.version: only version ${EXPORT_VERSION} is supported.`] };
  }

  return parseProductionConfig(values.production);
}

export function exportProduction(
  groupCode: string,
  production: ProductionConfig,
): ProductionExport {
  return {
    format: EXPORT_FORMAT,
    version: EXPORT_VERSION,
    exportedAt: new Date().toISOString(),
    groupCode,
    production: structuredClone(production),
  };
}

/** Null `keys` allows any key, for maps such as name overrides. */
function expectObject(
  value: unknown,
  path: string,
  errors: string[],
  keys: readonly string[] | null,
): Values | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    errors.push(`${path}: must be an object.`);
    return null;
  }

  const values = value as Values;

  if (keys !== null) {
    for (const key of Object.keys(values)) {
      if (!keys.includes(key)) {
        errors.push(`${path}.${key}: is not a known field.`);
      }
    }

    for (const key of keys) {
      if (!Object.hasOwn(values, key)) {
        errors.push(`${path}.${key}: is required.`);
      }
    }
  }

  return values;
}

function checkName(value: unknown, path: string, errors: string[]): void {
  checkText(value, path, errors, 1, MAX_NAME_LENGTH);
}

function checkText(
  value: unknown,
  path: string,
  errors: string[],
  minLength: number,
  maxLength: number,
): void {
  if (
    typeof value !== "string" ||
    value.trim().length < minLength ||
    value.length > maxLength ||
    CONTROL_CHARACTERS.test(value)
  ) {
    errors.push(`${path}: must be ${minLength}-${maxLength} printable characters.`);
  }
}

/** Logo URLs are loaded by every overlay, so only plain http(s) without credentials is allowed. */
function checkUrl(value: unknown, path: string, errors: string[], nullable: boolean): void {
  if (value === null && nullable) {
    return;
  }

  let url: URL | null = null;

  if (typeof value === "string" && value.length <= MAX_URL_LENGTH) {
    try {
      url = new URL(value);
    } catch {
      url = null;
    }
  }

  if (url === null || (url.protocol !== "https:" && url.protocol !== "http:")) {
    errors.push(`${path}: must be an http(s) URL${nullable ? " or null" : ""}.`);
  } else if (url.username !== "" || url.password !== "") {
    errors.push(`${path}: must not contain credentials.`);
  }
}

function checkInteger(
  value: unknown,
  path: string,
  errors: string[],
  min: number,
  max: number,
): void {
  if (!Number.isInteger(value) || (value as number) < min || (value as number) > max) {
    errors.push(`${path}: must be a whole number from ${min} to ${max}.`);
  }
}

function isOneOf(options: Record<string, true>, value: unknown): boolean {
  return typeof value === "string" && Object.hasOwn(options, value);
}
