import type {
  AdminBackend,
  ConfigView,
  GroupSummary,
  LogsView,
  SeriesView,
  StatusReport,
} from "./api-types.js";
import { getSession } from "./session.js";
import type { ProductionConfig, TeamId } from "@obvs/protocol";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly details: string[] = [],
  ) {
    super(message);
  }
}

export function isUnauthorized(error: unknown): boolean {
  return error instanceof ApiError && error.status === 401;
}

const AUTH_ERROR = "Your admin key is missing or no longer valid.";

export const realBackend: AdminBackend = {
  async validateKey(key) {
    await request("/groups", { key });
  },

  listGroups() {
    return request<{ groups: GroupSummary[] }>("/groups").then((body) => body.groups);
  },

  getConfig(groupCode) {
    return request<ConfigView>(`/groups/${encodeURIComponent(groupCode)}/config`);
  },

  saveConfig(groupCode, production) {
    return request<ConfigView>(`/groups/${encodeURIComponent(groupCode)}/config`, {
      method: "PUT",
      body: production,
    });
  },

  importConfig(groupCode, document) {
    return request<ConfigView>(`/groups/${encodeURIComponent(groupCode)}/config/import`, {
      method: "POST",
      body: document,
    });
  },

  exportConfig(groupCode) {
    return download(
      `/groups/${encodeURIComponent(groupCode)}/config/export`,
      `obvs-config-${groupCode}.json`,
    );
  },

  getSeries(groupCode) {
    return request<SeriesView>(`/groups/${encodeURIComponent(groupCode)}/series`);
  },

  startSeries(groupCode, startingWins) {
    return request<SeriesView>(`/groups/${encodeURIComponent(groupCode)}/series/start`, {
      method: "POST",
      body: { startingWins },
    });
  },

  async deleteSeries(groupCode) {
    await request<void>(`/groups/${encodeURIComponent(groupCode)}/series`, {
      method: "DELETE",
    });
  },

  editMap(groupCode, index, winningTeamId) {
    return request<SeriesView>(
      `/groups/${encodeURIComponent(groupCode)}/series/maps/${index + 1}`,
      { method: "PATCH", body: { winningTeamId } },
    );
  },

  deleteMap(groupCode, index) {
    return request<SeriesView>(
      `/groups/${encodeURIComponent(groupCode)}/series/maps/${index + 1}`,
      { method: "DELETE" },
    );
  },

  getStatus() {
    return request<StatusReport>("/status");
  },

  getLogs(options = {}) {
    const query = new URLSearchParams();
    if (options.limit !== undefined) query.set("limit", String(options.limit));
    if (options.level !== undefined) query.set("level", options.level);
    const text = query.toString();
    const suffix = text === "" ? "" : `?${text}`;
    return request<LogsView>(`/logs${suffix}`);
  },

  async uploadLogo(groupCode, file) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    let binary = "";
    for (const byte of bytes) binary += String.fromCharCode(byte);
    const body = await request<{ path: string }>(
      `/groups/${encodeURIComponent(groupCode)}/assets`,
      {
        method: "POST",
        body: { contentType: file.type, data: btoa(binary) },
      },
    );
    return body.path;
  },

  downloadClientLog(groupCode) {
    return download(
      `/groups/${encodeURIComponent(groupCode)}/client-logs`,
      `obvs-client-${groupCode}.log`,
    );
  },
};

let backend: AdminBackend = realBackend;

export function setBackend(next: AdminBackend): void {
  backend = next;
}

export function api(): AdminBackend {
  return backend;
}

interface RequestOptions {
  method?: string;
  body?: unknown;
  /** Explicit candidate key used only by login validation. */
  key?: string;
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const key = options.key ?? getSession()?.key;
  const headers: Record<string, string> = {};

  if (key !== undefined) {
    headers.Authorization = `Bearer ${key}`;
  }
  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }

  let response: Response;
  try {
    response = await fetch(path, {
      method: options.method ?? "GET",
      headers,
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    });
  } catch {
    throw new ApiError(0, "Could not reach the Server.");
  }

  if (!response.ok) {
    throw await errorOf(response);
  }
  if (response.status === 204) {
    return undefined as T;
  }
  return (await response.json()) as T;
}

async function errorOf(response: Response): Promise<ApiError> {
  let message = response.status === 401 ? AUTH_ERROR : `Request failed (${response.status}).`;
  let details: string[] = [];

  try {
    const body = (await response.json()) as { error?: unknown; details?: unknown };
    if (typeof body.error === "string" && body.error.length > 0 && response.status !== 401) {
      message = body.error;
    }
    if (Array.isArray(body.details)) {
      details = body.details.filter((entry): entry is string => typeof entry === "string");
    }
  } catch {
    // A non-JSON error still keeps the status-based message.
  }

  if (response.status === 429) {
    message = "Too many failed admin key attempts. Try again in a minute.";
  }
  return new ApiError(response.status, message, details);
}

async function download(
  path: string,
  fallbackName: string,
): Promise<{ filename: string; body: Blob }> {
  const key = getSession()?.key;
  let response: Response;
  try {
    response = await fetch(path, {
      headers: key === undefined ? {} : { Authorization: `Bearer ${key}` },
    });
  } catch {
    throw new ApiError(0, "Could not reach the Server.");
  }

  if (!response.ok) {
    throw await errorOf(response);
  }

  return {
    filename: filenameOf(response, fallbackName),
    body: await response.blob(),
  };
}

function filenameOf(response: Response, fallback: string): string {
  const disposition = response.headers.get("content-disposition") ?? "";
  const match = /filename="([^"]+)"/i.exec(disposition);
  return match?.[1] ?? fallback;
}

export type { ConfigView, GroupSummary, LogsView, SeriesView, StatusReport };
export type { ProductionConfig, TeamId };
