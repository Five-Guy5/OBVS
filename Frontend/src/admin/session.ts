import type { AdminSession } from "./api-types.js";

const SESSION_KEY = "obvs.admin.session";
const GROUP_KEY = "obvs.admin.group";

export function getSession(): AdminSession | null {
  try {
    const raw = window.sessionStorage.getItem(SESSION_KEY);
    if (raw === null) return null;
    const value = JSON.parse(raw) as unknown;
    if (typeof value !== "object" || value === null) return null;
    const record = value as Record<string, unknown>;
    return typeof record.key === "string" && record.key.length > 0 &&
      typeof record.name === "string"
      ? { key: record.key, name: record.name }
      : null;
  } catch {
    return null;
  }
}

export function saveSession(session: AdminSession): void {
  window.sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
}

export function clearSession(): void {
  window.sessionStorage.removeItem(SESSION_KEY);
}

export function getSelectedGroup(): string | null {
  try {
    const value = window.sessionStorage.getItem(GROUP_KEY);
    return value === null || value.trim() === "" ? null : value;
  } catch {
    return null;
  }
}

export function saveSelectedGroup(groupCode: string | null): void {
  if (groupCode === null) {
    window.sessionStorage.removeItem(GROUP_KEY);
  } else {
    window.sessionStorage.setItem(GROUP_KEY, groupCode);
  }
}
