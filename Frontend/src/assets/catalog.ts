const BASE = "/";

export type AgentRole = "controller" | "duelist" | "initiator" | "sentinel";

export interface AgentAsset {
  slug: string;
  name: string;
  role: AgentRole;
  splash: string;
  icon: string;
  iconBw: string;
  ult: string;
}

interface AgentDefinition {
  slug: string;
  name: string;
  role: AgentRole;
  aliases?: string[];
}

const DEFINITIONS: AgentDefinition[] = [
  { slug: "astra", name: "Astra", role: "controller" },
  { slug: "breach", name: "Breach", role: "initiator" },
  { slug: "brimstone", name: "Brimstone", role: "controller" },
  { slug: "chamber", name: "Chamber", role: "sentinel" },
  { slug: "clove", name: "Clove", role: "controller" },
  { slug: "cypher", name: "Cypher", role: "sentinel" },
  { slug: "deadlock", name: "Deadlock", role: "sentinel" },
  { slug: "fade", name: "Fade", role: "initiator" },
  { slug: "gekko", name: "Gekko", role: "initiator" },
  { slug: "harbor", name: "Harbor", role: "controller" },
  { slug: "hush", name: "Hush", role: "duelist" },
  { slug: "iso", name: "Iso", role: "duelist" },
  { slug: "jett", name: "Jett", role: "duelist" },
  { slug: "kayo", name: "KAY/O", role: "initiator", aliases: ["kayo", "kay/o", "kay o"] },
  { slug: "killjoy", name: "Killjoy", role: "sentinel" },
  { slug: "miks", name: "Miks", role: "controller" },
  { slug: "neon", name: "Neon", role: "duelist" },
  { slug: "omen", name: "Omen", role: "controller" },
  { slug: "phoenix", name: "Phoenix", role: "duelist" },
  { slug: "raze", name: "Raze", role: "duelist" },
  { slug: "reyna", name: "Reyna", role: "duelist" },
  { slug: "sage", name: "Sage", role: "sentinel" },
  { slug: "skye", name: "Skye", role: "initiator" },
  { slug: "sova", name: "Sova", role: "initiator" },
  { slug: "tejo", name: "Tejo", role: "initiator" },
  { slug: "veto", name: "Veto", role: "sentinel" },
  { slug: "viper", name: "Viper", role: "controller" },
  { slug: "vyse", name: "Vyse", role: "sentinel" },
  { slug: "waylay", name: "Waylay", role: "duelist" },
  { slug: "yoru", name: "Yoru", role: "duelist" },
];

const BY_SLUG = new Map<string, AgentAsset>();
const BY_NAME = new Map<string, AgentAsset>();

for (const definition of DEFINITIONS) {
  const asset: AgentAsset = {
    ...definition,
    splash: `${BASE}assets/agents/splash/${definition.slug}.png`,
    icon: `${BASE}assets/agents/icon/${definition.slug}.png`,
    iconBw: `${BASE}assets/agents/icon-bw/${definition.slug}.png`,
    ult: `${BASE}assets/agents/ult/${definition.slug}.png`,
  };

  BY_SLUG.set(asset.slug, asset);
  BY_NAME.set(normalize(asset.name), asset);
  for (const alias of definition.aliases ?? []) {
    BY_NAME.set(normalize(alias), asset);
  }
}

export function normalize(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

export function agentFor(raw: string | null): AgentAsset | null {
  if (raw === null || raw.trim() === "") {
    return null;
  }

  return BY_NAME.get(normalize(raw)) ?? BY_SLUG.get(normalize(raw)) ?? null;
}

export function roleIcon(role: AgentRole): string {
  return `${BASE}assets/roles/${role}.png`;
}

export function weaponIcon(raw: string | null): string | null {
  if (raw === null || raw.trim() === "") {
    return null;
  }

  const slug = normalize(raw);
  const known = new Set([
    "ares", "bandit", "bucky", "bulldog", "classic", "frenzy", "ghost",
    "guardian", "judge", "marshal", "melee", "odin", "operator", "outlaw",
    "phantom", "sheriff", "shorty", "spectre", "stinger", "vandal", "warden",
  ]);

  return known.has(slug) ? `${BASE}assets/weapons/${slug}.png` : null;
}

export function armorIcon(raw: string | null): string | null {
  if (raw === "heavy" || raw === "light" || raw === "regen") {
    return `${BASE}assets/armor/${raw}.png`;
  }

  return null;
}
