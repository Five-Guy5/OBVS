import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { ProductionConfig } from "@obvs/protocol";
import type { Page } from "@playwright/test";

const IMPORT_PRODUCTION: ProductionConfig = {
  tournament: { name: "Imported Cup", logoUrl: null, backdropUrl: null },
  teams: [
    { name: "Import Alpha", tricode: "IMA", logoUrl: null, startingSide: "attack" },
    { name: "Import Bravo", tricode: "IMB", logoUrl: null, startingSide: "defense" },
  ],
  seriesFormat: "BO5",
  timeout: { durationMs: 90_000, countsPerTeam: 3 },
  sponsors: [],
  watermark: { text: "", enabled: false },
  playerNameOverrides: {},
  toasts: [],
};

export const ADMIN_SIZES = [
  { id: "1920", width: 1920, height: 1080, sidebar: 291 },
  { id: "1440", width: 1440, height: 900, sidebar: 260 },
  { id: "1280", width: 1280, height: 800, sidebar: 232 },
] as const;

export type AdminSize = (typeof ADMIN_SIZES)[number];

const ALL = ADMIN_SIZES.map((size) => size.id);

export interface AdminCase {
  id: string;
  title: string;
  path: string;
  ready: string;
  kind: "auth" | "shell";
  reference?: string;
  sizes?: string[];
  preview?: boolean;
  prepare?: (page: Page) => Promise<void>;
}

async function formatTab(page: Page): Promise<void> {
  await page.click('.admin-tab:has-text("Format")');
  await page.locator(".format-section").waitFor({ state: "visible" });
}

async function openGroupMenu(page: Page): Promise<void> {
  await page.click(".sidebar-group");
  await page.locator(".sidebar-group-menu").waitFor({ state: "visible" });
  await page.locator(".sidebar-group-option").first().waitFor({ state: "visible" });
}

async function makeDirty(page: Page): Promise<void> {
  const first = page.locator(".team-column input").first();
  await first.fill(`${await first.inputValue()} FC`);
  await page.locator(".sticky-footer.visible").waitFor({ state: "visible" });
}

async function importDiff(page: Page): Promise<void> {
  await formatTab(page);
  const file = join(tmpdir(), "obvs-admin-import.json");
  writeFileSync(
    file,
    JSON.stringify({
      format: "obvs.production-config",
      version: 1,
      exportedAt: new Date().toISOString(),
      groupCode: "mst-losr",
      production: IMPORT_PRODUCTION,
    }),
  );
  await page.locator('.config-file-section input[type="file"]').setInputFiles(file);
  await page.locator("dialog.admin-dialog").filter({ hasText: "Import configuration?" }).waitFor({
    state: "visible",
  });
}

async function invalidSave(page: Page): Promise<void> {
  await makeDirty(page);
  await page.click('.sticky-footer button:has-text("Save changes")');
  await page.locator('[data-error="teams.0.name"]').filter({ hasText: "must be" }).waitFor({
    state: "visible",
  });
}

export const ADMIN_CASES: AdminCase[] = [
  {
    id: "login",
    title: "Login",
    path: "/admin?fixture=login",
    ready: ".auth-page",
    kind: "auth",
    reference: "admin/login.png",
  },
  {
    id: "login-error",
    title: "Login, wrong key",
    path: "/admin?fixture=login-error",
    ready: ".auth-page",
    kind: "auth",
    reference: "admin/login.png",
  },
  {
    id: "login-loading",
    title: "Login, session check",
    path: "/admin?fixture=login-loading",
    ready: ".auth-card-loading",
    kind: "auth",
    reference: "admin/login-loading.png",
  },
  {
    id: "dashboard-empty",
    title: "Dashboard, no groups",
    path: "/admin/dashboard?fixture=dashboard-empty",
    ready: ".empty-state",
    kind: "shell",
  },
  {
    id: "dashboard-groups",
    title: "Dashboard, groups",
    path: "/admin/dashboard?fixture=dashboard-groups",
    ready: ".group-card",
    kind: "shell",
  },
  {
    id: "dashboard-live",
    title: "Dashboard, live match",
    path: "/admin/dashboard?fixture=dashboard-live",
    ready: ".live-card",
    kind: "shell",
    sizes: ALL,
  },
  {
    id: "dashboard-menu",
    title: "Dashboard, group selector",
    path: "/admin/dashboard?fixture=dashboard-live",
    ready: ".live-card",
    kind: "shell",
    sizes: ["1920"],
    prepare: openGroupMenu,
  },
  {
    id: "configure-default",
    title: "Configure, server defaults",
    path: "/admin/configure?fixture=configure-default&group=mst-losr",
    ready: ".teams-grid",
    kind: "shell",
    reference: "admin/configure-teams.png",
    preview: true,
  },
  {
    id: "configure-saved",
    title: "Configure, saved teams",
    path: "/admin/configure?fixture=configure-saved&group=mst-losr",
    ready: ".teams-grid",
    kind: "shell",
    reference: "admin/configure-teams.png",
    sizes: ALL,
    preview: true,
  },
  {
    id: "configure-format",
    title: "Configure, format tab",
    path: "/admin/configure?fixture=configure-saved&group=mst-losr",
    ready: ".teams-grid",
    kind: "shell",
    reference: "admin/configure-format.png",
    sizes: ["1920"],
    preview: true,
    prepare: formatTab,
  },
  {
    id: "configure-import",
    title: "Configure, import diff",
    path: "/admin/configure?fixture=configure-saved&group=mst-losr",
    ready: ".teams-grid",
    kind: "shell",
    reference: "admin/configure-format.png",
    sizes: ["1920"],
    preview: true,
    prepare: importDiff,
  },
  {
    id: "configure-dirty",
    title: "Configure, unsaved changes",
    path: "/admin/configure?fixture=configure-dirty&group=mst-losr",
    ready: ".sticky-footer.visible",
    kind: "shell",
    reference: "admin/configure-teams.png",
    sizes: ["1920"],
    preview: true,
  },
  {
    id: "configure-invalid",
    title: "Configure, server validation",
    path: "/admin/configure?fixture=configure-invalid&group=mst-losr",
    ready: ".teams-grid",
    kind: "shell",
    reference: "admin/configure-teams.png",
    sizes: ["1920"],
    preview: true,
    prepare: invalidSave,
  },
  {
    id: "series-empty",
    title: "Series, empty",
    path: "/admin/series?fixture=series-empty&group=mst-losr",
    ready: ".settings-section",
    kind: "shell",
    reference: "admin/series.png",
    preview: true,
  },
  {
    id: "series-maps",
    title: "Series, recorded maps",
    path: "/admin/series?fixture=series-maps&group=mst-losr",
    ready: ".map-row",
    kind: "shell",
    reference: "admin/series.png",
    sizes: ALL,
    preview: true,
  },
  {
    id: "series-decided",
    title: "Series, decided",
    path: "/admin/series?fixture=series-decided&group=mst-losr",
    ready: ".map-row",
    kind: "shell",
    reference: "admin/series.png",
    preview: true,
  },
  {
    id: "overlays",
    title: "Overlays, all previews",
    path: "/admin/overlays?fixture=overlays&group=mst-losr",
    ready: ".overlay-card",
    kind: "shell",
    reference: "admin/overlays.png",
    sizes: ALL,
    preview: true,
  },
  {
    id: "monitoring-empty",
    title: "Monitoring, empty",
    path: "/admin/monitoring?fixture=monitoring-empty",
    ready: ".monitoring-grid",
    kind: "shell",
    reference: "admin/monitoring.png",
  },
  {
    id: "monitoring-live",
    title: "Monitoring, live",
    path: "/admin/monitoring?fixture=monitoring-live",
    ready: ".monitor-match",
    kind: "shell",
    reference: "admin/monitoring.png",
    sizes: ALL,
  },
  {
    id: "monitoring-disconnected",
    title: "Monitoring, Observer offline",
    path: "/admin/monitoring?fixture=monitoring-disconnected",
    ready: ".monitor-match",
    kind: "shell",
    reference: "admin/monitoring.png",
  },
  {
    id: "monitoring-cv-disabled",
    title: "Monitoring, CV disabled",
    path: "/admin/monitoring?fixture=monitoring-cv-disabled",
    ready: ".monitor-match",
    kind: "shell",
    reference: "admin/monitoring.png",
  },
  {
    id: "monitoring-cv-unreachable",
    title: "Monitoring, CV unreachable",
    path: "/admin/monitoring?fixture=monitoring-cv-unreachable",
    ready: ".monitor-match",
    kind: "shell",
    reference: "admin/monitoring.png",
  },
  {
    id: "monitoring-cv-ready",
    title: "Monitoring, CV metrics",
    path: "/admin/monitoring?fixture=monitoring-cv-ready",
    ready: ".monitor-match",
    kind: "shell",
    reference: "admin/monitoring.png",
  },
  {
    id: "monitoring-errors",
    title: "Monitoring, error logs",
    path: "/admin/monitoring?fixture=monitoring-errors",
    ready: ".log-row",
    kind: "shell",
    reference: "admin/monitoring.png",
  },
  {
    id: "monitoring-loading",
    title: "Monitoring, loading",
    path: "/admin/monitoring?fixture=monitoring-loading",
    ready: ".monitoring-skeleton",
    kind: "shell",
    reference: "admin/monitoring.png",
  },
  {
    id: "monitoring-api-error",
    title: "Monitoring, Server unreachable",
    path: "/admin/monitoring?fixture=monitoring-api-error",
    ready: ".error-banner",
    kind: "shell",
    reference: "admin/monitoring.png",
  },
];
