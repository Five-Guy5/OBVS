import { expect, type Page, type TestInfo } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import type { CardCase, PageCase } from "./cases.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const FRONTEND_ROOT = path.resolve(HERE, "../..");
export const DESIGN_ROOT = path.join(FRONTEND_ROOT, "designs");
export const UI_ROOT = path.join(FRONTEND_ROOT, "test-results", "ui");
export const CURRENT_DIR = path.join(UI_ROOT, "current");
export const CARD_DIR = path.join(UI_ROOT, "cards");

export function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error" && !message.text().includes("favicon")) {
      errors.push(message.text());
    }
  });
  page.on("pageerror", (error) => errors.push(error.message));
  return errors;
}

export async function openPage(page: Page, url: string, ready: string): Promise<void> {
  await page.goto(url, { waitUntil: "load" });
  await page.locator(ready).first().waitFor({ state: "visible" });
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
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    });
  });
}

export async function waitForSteady(page: Page, root: string | undefined): Promise<void> {
  if (root !== undefined && root.startsWith(".transition-layer")) {
    await expect(page.locator(root).first()).toHaveCSS("opacity", "1");
  }
}

export async function assertNoOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => ({
    width: document.documentElement.scrollWidth,
    height: document.documentElement.scrollHeight,
    viewportWidth: window.innerWidth,
    viewportHeight: window.innerHeight,
  }));
  expect(overflow.width).toBeLessThanOrEqual(overflow.viewportWidth);
  expect(overflow.height).toBeLessThanOrEqual(overflow.viewportHeight);
}

export async function assertImagesLoaded(page: Page, root: string): Promise<void> {
  const broken = await page.evaluate((selector) => {
    return [...document.querySelectorAll<HTMLImageElement>(`${selector} img`)]
      .filter((image) => image.naturalWidth === 0)
      .map((image) => image.getAttribute("src") ?? "");
  }, root);
  expect(broken).toEqual([]);
}

export async function assertCounts(
  page: Page,
  root: string,
  counts: Record<string, number>,
): Promise<void> {
  for (const [selector, count] of Object.entries(counts)) {
    await expect(page.locator(`${root} ${selector}`)).toHaveCount(count);
  }
}

export async function assertTexts(page: Page, root: string, checks: PageCase["texts"]): Promise<void> {
  for (const check of checks ?? []) {
    await expect(page.locator(`${root} ${check.selector}`).first()).toContainText(check.contains);
  }
}

export function screenshotPath(kind: "page" | "card", id: string): string {
  return path.join(kind === "page" ? CURRENT_DIR : CARD_DIR, `${id}.png`);
}

export async function capturePage(page: Page, pageCase: PageCase, testInfo: TestInfo): Promise<void> {
  fs.mkdirSync(CURRENT_DIR, { recursive: true });
  const file = screenshotPath("page", pageCase.id);
  await page.screenshot({ path: file, omitBackground: true, animations: "disabled" });
  await testInfo.attach(`${pageCase.title} — current`, { path: file, contentType: "image/png" });
  await attachReferences(testInfo, pageCase.references);
}

export async function captureCard(
  page: Page,
  cardCase: CardCase,
  testInfo: TestInfo,
): Promise<void> {
  const element = page.locator(cardCase.locator).nth(cardCase.nth);
  await element.waitFor({ state: "visible" });
  const box = await element.boundingBox();
  expect(box).not.toBeNull();
  if (box !== null) {
    expect(box.width).toBeCloseTo(cardCase.width, 0);
    expect(box.height).toBeCloseTo(cardCase.height, 0);
  }

  fs.mkdirSync(CARD_DIR, { recursive: true });
  const file = screenshotPath("card", cardCase.id);
  await element.screenshot({ path: file, omitBackground: true, animations: "disabled" });
  await testInfo.attach(`${cardCase.title} — current`, { path: file, contentType: "image/png" });
  await attachReferences(testInfo, cardCase.references);
}

export async function attachReferences(testInfo: TestInfo, references: readonly string[] | undefined): Promise<void> {
  for (const reference of references ?? []) {
    const file = path.join(DESIGN_ROOT, reference);
    if (!fs.existsSync(file)) {
      throw new Error(`Missing design reference: ${file}`);
    }
    await testInfo.attach(`reference — ${path.basename(reference)}`, {
      path: file,
      contentType: "image/png",
    });
  }
}
