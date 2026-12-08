import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";

import { ADMIN_CASES, ADMIN_SIZES } from "./admin-cases.js";
import { ADMIN_UI_ROOT } from "./admin-gallery.js";
import { DESIGN_ROOT, attachReferences, watchErrors } from "./helpers.js";

const CURRENT_DIR = path.join(ADMIN_UI_ROOT, "current");

for (const testCase of ADMIN_CASES) {
  const sizes = testCase.sizes ?? ADMIN_SIZES.map((size) => size.id);

  for (const size of ADMIN_SIZES.filter((entry) => sizes.includes(entry.id))) {
    test(`${testCase.id} @ ${size.id}: ${testCase.title}`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: size.width, height: size.height });
      const errors = watchErrors(page);

      await page.goto(testCase.path, { waitUntil: "load" });
      await page.locator(testCase.ready).first().waitFor({ state: "visible" });

      await page.evaluate(async () => {
        await document.fonts.ready;
        await Promise.all(
          [...document.images].map((image) =>
            image.complete
              ? Promise.resolve()
              : new Promise<void>((resolve) => {
                  image.addEventListener("load", () => resolve(), { once: true });
                  image.addEventListener("error", () => resolve(), { once: true });
                }),
          ),
        );
      });

      await testCase.prepare?.(page);

      // Let the real overlay iframe finish its fixture render and crossfade.
      if (testCase.preview) {
        await page.waitForTimeout(900);
      }

      const overflow = await page.evaluate(() => ({
        width: document.documentElement.scrollWidth,
        viewport: window.innerWidth,
      }));
      expect(overflow.width).toBeLessThanOrEqual(overflow.viewport + 1);

      if (testCase.kind === "shell") {
        const sidebar = page.locator(".admin-sidebar");
        const box = await sidebar.boundingBox();
        expect(box).not.toBeNull();
        expect(box!.width).toBeCloseTo(size.sidebar, 0);
      }

      if (testCase.preview) {
        const previews = page.locator(".preview-frame");
        expect(await previews.count()).toBeGreaterThan(0);
        const first = await previews.first().boundingBox();
        expect(first).not.toBeNull();
        expect(first!.width / first!.height).toBeCloseTo(16 / 9, 1);
        expect(await page.locator(".preview-iframe").first().getAttribute("src")).toContain("fixture=");
      }

      if (testCase.id === "overlays") {
        expect(await page.locator(".overlay-card").count()).toBe(5);
      }

      fs.mkdirSync(CURRENT_DIR, { recursive: true });
      const file = path.join(CURRENT_DIR, `${testCase.id}-${size.id}.png`);
      await page.screenshot({ path: file, fullPage: true, animations: "disabled" });
      await testInfo.attach(`${testCase.title} — ${size.width}×${size.height}`, {
        path: file,
        contentType: "image/png",
      });

      if (testCase.reference !== undefined) {
        const reference = path.join(DESIGN_ROOT, testCase.reference);
        expect(fs.existsSync(reference), `Missing admin design reference ${reference}`).toBe(true);
        await attachReferences(testInfo, [testCase.reference]);
      }

      expect(errors, `Console/page errors on ${testCase.path}`).toEqual([]);
    });
  }
}

test("group selector opens a menu and switches groups in place", async ({ page }) => {
  await page.goto("/admin/dashboard?fixture=dashboard-live");
  await page.locator(".live-card").waitFor();
  await page.click(".sidebar-group");
  const menu = page.locator(".sidebar-group-menu");
  await expect(menu).toBeVisible();
  await expect(page.locator(".sidebar-group-option")).toHaveCount(2);
  await page.locator('.sidebar-group-option:has-text("practice")').click();
  await expect(page.locator(".sidebar-group-code")).toHaveText("practice");
  await expect(menu).toBeHidden();
  expect(new URL(page.url()).searchParams.get("group")).toBe("practice");
});

test("dashboard nav item has an icon like the other sections", async ({ page }) => {
  await page.goto("/admin/dashboard?fixture=dashboard-live");
  await expect(page.locator(".nav-item").first().locator(".nav-icon")).toHaveCount(1);
  await expect(page.locator(".nav-item .nav-icon")).toHaveCount(5);
});

test("navigating to Overlays starts at the top", async ({ page }) => {
  await page.goto("/admin/configure?fixture=configure-saved&group=mst-losr");
  await page.locator(".teams-grid").waitFor();
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await page.click('.nav-item:has-text("Overlays")');
  await page.locator(".overlay-card").first().waitFor();
  await page.waitForTimeout(1200);
  expect(await page.evaluate(() => window.scrollY)).toBeLessThan(3);
});

test("configure starting-side toggle flips the other team", async ({ page }) => {
  await page.goto("/admin/configure?fixture=configure-saved&group=mst-losr");
  await page.locator(".teams-grid").waitFor();
  const teams = page.locator(".team-column");
  const team1 = teams.nth(0);
  const team2 = teams.nth(1);

  await expect(team1.locator('.segment:has-text("Attack")')).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(team2.locator('.segment:has-text("Defense")')).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await team2.locator('.segment:has-text("Attack")').click();
  await expect(team1.locator('.segment:has-text("Defense")')).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(team2.locator('.segment:has-text("Attack")')).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});

test("monitoring CV metrics are visible, not only a tooltip", async ({ page }) => {
  await page.goto("/admin/monitoring?fixture=monitoring-cv-ready");
  await expect(page.locator(".status-pill").filter({ hasText: "CV ready" })).toContainText(
    "321 frames",
  );
  await expect(page.locator(".status-pill").filter({ hasText: "CV ready" })).toContainText(
    "68 ms",
  );
});
