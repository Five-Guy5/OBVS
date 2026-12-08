import { expect, test } from "@playwright/test";
import fs from "node:fs";

import { PROTOCOL_VERSION } from "@obvs/protocol";

import { ingestSequence } from "../../../Protocol/test/fixtures/index.js";

const ADMIN_KEY = "e2e-admin";
const AUTH = { headers: { Authorization: `Bearer ${ADMIN_KEY}` } };

test("admin panel end-to-end", async ({ page, request }, testInfo) => {
  test.setTimeout(180_000);

  await page.goto("/admin/monitoring");
  await expect(page.locator(".auth-page")).toBeVisible();
  await expect(page.locator(".monitoring-page")).toHaveCount(0);
  expect((await request.get("/groups")).status()).toBe(401);

  await page.fill('input[aria-label="Username (display name)"]', "E2E Admin");
  await page.fill('input[aria-label="Admin key"]', "wrong-key");
  await page.click("button.auth-submit");
  await expect(page.locator(".auth-error")).toContainText("Wrong username or admin key.");

  await page.fill('input[aria-label="Admin key"]', ADMIN_KEY);
  await page.click("button.auth-submit");
  await expect(page.locator(".dashboard-page")).toBeVisible();
  await expect(page.locator(".empty-state").first()).toBeVisible();

  await createGroup(page, "e2e-group");
  await page.locator(".teams-grid").waitFor();

  const team0 = page.locator(".team-column").nth(0);
  const team1 = page.locator(".team-column").nth(1);
  await team0.locator("input").nth(0).fill("E2E Alpha");
  await team0.locator("input").nth(1).fill("E2E");
  await team1.locator("input").nth(0).fill("E2E Bravo");
  await team1.locator("input").nth(1).fill("BRV");
  await save(page);
  await expect(page.locator(".admin-toast").filter({ hasText: "Configuration saved." })).toBeVisible();

  const logo = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6WQAAAABJRU5ErkJggg==",
    "base64",
  );
  const logoPath = testInfo.outputPath("logo.png");
  fs.writeFileSync(logoPath, logo);
  await team0.locator('input[type="file"][accept*="image"]').setInputFiles(logoPath);
  await expect(page.locator(".admin-toast").filter({ hasText: "Logo uploaded" })).toBeVisible();
  await save(page);
  await expect(page.locator(".admin-toast").filter({ hasText: "Configuration saved." })).toBeVisible();
  const withLogo = await json(request, "/groups/e2e-group/config");
  expect(withLogo.production.teams[0].logoUrl).toMatch(/\/assets\/e2e-group\//);

  await team0.locator("input").nth(0).fill("");
  await page.click('.sticky-footer.visible button:has-text("Save changes")');
  await expect(page.locator('[data-error="teams.0.name"]')).toContainText("Enter 1");
  await team0.locator("input").nth(0).fill("E2E Alpha");
  await expect(page.locator(".sticky-footer.visible")).toHaveCount(0);

  await page.click('.admin-tab:has-text("Format")');
  await page.locator(".format-section").waitFor();
  await page.click('.format-section .segment:has-text("BO3")');
  await save(page);
  await expect(page.locator(".admin-toast").filter({ hasText: "Configuration saved." })).toBeVisible();
  const downloadPromise = page.waitForEvent("download");
  await page.click('button:has-text("Export JSON")');
  const download = await downloadPromise;
  const exportPath = testInfo.outputPath("export.json");
  await download.saveAs(exportPath);
  const exported = JSON.parse(fs.readFileSync(exportPath, "utf8")) as {
    production: { teams: Array<{ name: string }> };
  };
  expect(exported.production.teams[0]?.name).toBe("E2E Alpha");

  await page.goto("/admin/dashboard");
  await page.locator(".new-group").waitFor();
  await createGroup(page, "e2e-copy");
  await page.locator(".teams-grid").waitFor();
  await page.click('.admin-tab:has-text("Format")');
  await page.locator(".format-section").waitFor();
  await page.locator('.config-file-section input[type="file"]').setInputFiles(exportPath);
  const importDialog = page.locator("dialog.admin-dialog").filter({ hasText: "Import configuration?" });
  await expect(importDialog).toBeVisible();
  await importDialog.locator('button:has-text("Apply import")').click();
  await expect(page.locator(".admin-toast").filter({ hasText: "Configuration imported." })).toBeVisible();
  await page.click('.admin-tab:has-text("Teams")');
  await expect(page.locator(".team-column").first().locator("input").first()).toHaveValue("E2E Alpha");

  await page.locator(".team-column").first().locator("input").first().fill("Copy Team");
  await save(page);
  const original = await json(request, "/groups/e2e-group/config");
  expect(original.production.teams[0].name).toBe("E2E Alpha");

  const badPath = testInfo.outputPath("bad.json");
  fs.writeFileSync(badPath, '{"format":"wrong"}');
  await page.click('.admin-tab:has-text("Format")');
  await page.locator('.config-file-section input[type="file"]').setInputFiles(badPath);
  const rejected = page.locator("dialog.admin-dialog").filter({ hasText: "Import rejected" });
  await expect(rejected).toBeVisible();
  await rejected.locator('button:has-text("Close")').click();
  const copy = await json(request, "/groups/e2e-copy/config");
  expect(copy.production.teams[0].name).toBe("Copy Team");

  const socket = new WebSocket("ws://127.0.0.1:3202/ingest");
  await onceOpen(socket);
  const logonReply = nextMessage(socket);
  socket.send(JSON.stringify({
    protocolVersion: PROTOCOL_VERSION,
    groupCode: "e2e-group",
    observerName: "E2E Observer",
    clientVersion: "0.1.0",
    authKey: "e2e-ingest",
    clientLog: "e2e client log\nsecond line",
  }));
  const logon = JSON.parse(await logonReply) as { accepted: boolean };
  expect(logon.accepted).toBe(true);
  for (const event of ingestSequence) {
    if (event.type !== "match.end") socket.send(JSON.stringify(event));
  }
  socket.send(JSON.stringify({
    protocolVersion: PROTOCOL_VERSION,
    eventId: "e2e-final-score",
    type: "score",
    capturedAt: new Date().toISOString(),
    payload: { rounds: [3, 2] },
  }));
  await page.waitForTimeout(500);

  const broadcast = new WebSocket("ws://127.0.0.1:3202/broadcast?groupCode=e2e-group");
  const snapshotText = await nextMessage(broadcast);
  const snapshot = JSON.parse(snapshotText) as { groupCode: string; match: unknown };
  expect(snapshot.groupCode).toBe("e2e-group");
  expect(snapshot.match).not.toBeNull();
  broadcast.close();

  await page.goto("/admin/configure?group=e2e-group");
  await page.locator(".teams-grid").waitFor();
  const frame = page.frameLocator("iframe.preview-iframe").first();
  await expect(frame.locator(".topbar")).toContainText("E2E", { timeout: 10_000 });
  await expect(frame.locator(".page").first()).toBeVisible();

  await page.goto("/admin/monitoring");
  await expect(page.locator(".monitor-match")).toBeVisible();
  await expect(page.locator(".monitor-match")).toContainText("E2E");
  await expect(page.locator(".status-pill").filter({ hasText: "Observer connected" })).toBeVisible();
  await expect(page.locator(".status-pill").filter({ hasText: "CV disabled" })).toBeVisible();
  await expect(page.locator(".log-row").first()).toBeVisible();
  const status = await json(request, "/status");
  expect(status.matches[0]?.observer.connected).toBe(true);
  expect(status.matches[0]?.eventCount).toBeGreaterThan(0);
  expect(status.matches[0]?.clientLog.available).toBe(true);
  expect(typeof status.matches[0]?.eventRatePerSecond).toBe("number");

  const logDownload = page.waitForEvent("download");
  await page.click('button:has-text("Export Client log")');
  const logFile = await logDownload;
  const logPath = testInfo.outputPath("client.log");
  await logFile.saveAs(logPath);
  expect(fs.readFileSync(logPath, "utf8")).toContain("e2e client log");

  expect((await request.post("/groups/e2e-group/end-map", AUTH)).status()).toBe(200);
  await expect.poll(async () => {
    const series = await json(request, "/groups/e2e-group/series");
    return series.maps.length;
  }).toBe(1);
  const withMap = await json(request, "/groups/e2e-group/series");
  expect(withMap.maps[0]?.winningTeamId).toBe(0);

  expect((await request.delete("/groups/e2e-group/match", AUTH)).status()).toBe(204);
  const afterRemoval = await json(request, "/groups/e2e-group/series");
  expect(afterRemoval.maps.length).toBe(1);

  await page.goto("/admin/series?group=e2e-group");
  await expect(page.locator(".map-row")).toHaveCount(1);
  const mapRow = page.locator(".map-row").first();
  await mapRow.locator('.segment:has-text("BRV")').click();
  await mapRow.locator('button:has-text("Save")').click();
  const correct = page.locator("dialog.admin-dialog").filter({ hasText: "Correct map result?" });
  await correct.locator('button:has-text("Correct result")').click();
  await expect(page.locator(".admin-toast").filter({ hasText: "Map result corrected." })).toBeVisible();
  await expect.poll(async () => (await json(request, "/groups/e2e-group/series")).wins).toEqual([0, 1]);

  await page.locator('.map-row button:has-text("Delete")').click();
  const deleteMap = page.locator("dialog.admin-dialog").filter({ hasText: "Delete map result?" });
  await deleteMap.locator('button:has-text("Delete")').click();
  await expect.poll(async () => (await json(request, "/groups/e2e-group/series")).maps.length).toBe(0);
  await expect(page.locator(".empty-state")).toBeVisible();

  await page.locator(".wins-column").first().locator('.segment:has-text("1")').click();
  await page.click('button:has-text("New Series")');
  const newSeries = page.locator("dialog.admin-dialog").filter({ hasText: "Start a new Series?" });
  await newSeries.locator('button:has-text("Start new Series")').click();
  await expect(page.locator(".admin-toast").filter({ hasText: "New Series started." })).toBeVisible();
  expect((await json(request, "/groups/e2e-group/series")).startingWins).toEqual([1, 0]);

  await page.click('button:has-text("Delete Series")');
  const deleteSeries = page.locator("dialog.admin-dialog").filter({ hasText: "Delete this Series?" });
  await deleteSeries.locator('button:has-text("Delete Series")').click();
  await expect(page.locator(".admin-toast").filter({ hasText: "Series deleted." })).toBeVisible();
  const deleted = await json(request, "/groups/e2e-group/series");
  expect(deleted.startedAt).toBeNull();
  expect(deleted.maps).toEqual([]);

  await page.goto("/admin/overlays?group=e2e-group");
  await expect(page.locator(".overlay-card")).toHaveCount(5);
  await expect(page.locator(".overlay-url-text").first()).toContainText("/live?groupCode=e2e-group");
  await expect(page.locator(".preview-iframe")).toHaveCount(5);

  await page.evaluate(() => sessionStorage.clear());
  await page.goto("/admin/monitoring");
  await expect(page.locator(".auth-page")).toBeVisible();
  await expect(page.locator(".monitoring-page")).toHaveCount(0);

  socket.close();
});

async function createGroup(page: import("@playwright/test").Page, code: string): Promise<void> {
  await page.locator(".new-group").waitFor();
  await page.fill('input[aria-label="New group code"]', code);
  await page.click('button:has-text("Create group")');
  await page.locator(".configure-page").waitFor();
}

async function save(page: import("@playwright/test").Page): Promise<void> {
  await page.click('.sticky-footer.visible button:has-text("Save changes")');
}

async function json(
  request: import("@playwright/test").APIRequestContext,
  path: string,
): Promise<any> {
  const response = await request.get(path, AUTH);
  expect(response.status()).toBe(200);
  return response.json();
}

function onceOpen(socket: WebSocket): Promise<void> {
  return new Promise((resolve, reject) => {
    socket.addEventListener("open", () => resolve(), { once: true });
    socket.addEventListener("error", reject, { once: true });
  });
}

function nextMessage(socket: WebSocket): Promise<string> {
  return new Promise((resolve, reject) => {
    socket.addEventListener("message", (event) => resolve(String(event.data)), { once: true });
    socket.addEventListener("error", reject, { once: true });
  });
}
