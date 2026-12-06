import { expect, test, type Page } from "@playwright/test";

import { openPage } from "./helpers.js";

async function openLive(page: Page, url: string): Promise<void> {
  await openPage(page, url, ".live-page");
  await expect(page.locator(".topbar-layer")).toHaveCSS("opacity", "1");
}

type PipState = { won: boolean; x: number; right: number };

async function pips(page: Page, side: "left" | "right"): Promise<PipState[]> {
  return page.evaluate((team) => {
    const group = document.querySelector<HTMLElement>(`.topbar-pips-${team}`)!;
    return [...group.querySelectorAll<HTMLElement>(".pip")].map((pip) => {
      const rect = pip.getBoundingClientRect();
      return {
        won: pip.classList.contains("won"),
        x: Math.round(rect.x),
        right: Math.round(rect.right),
      };
    });
  }, side);
}

test.describe("topbar layout", () => {
  test("uses the Riot timer gap, keeps the round label above it, and sits flush at y=0", async ({ page }) => {
    await openLive(page, "/live?fixture=live");

    const metrics = await page.evaluate(() => {
      const box = (selector: string) => {
        const rect = document.querySelector<HTMLElement>(selector)!.getBoundingClientRect();
        return { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height), bottom: Math.round(rect.bottom) };
      };
      const bg = document.querySelector<HTMLElement>(".topbar-bg")!;
      const round = document.querySelector<HTMLElement>(".topbar-round")!;
      const topbar = document.querySelector<HTMLElement>(".topbar")!;
      return {
        topbar: box(".topbar"),
        bg: box(".topbar-bg"),
        team: box(".topbar-team-left"),
        round: box(".topbar-round"),
        roundText: round.textContent,
        timerCount: document.querySelectorAll(".topbar-timer").length,
        riotClass: topbar.classList.contains("use-riot-timer"),
        maskImage: getComputedStyle(bg).maskImage,
        maskSize: getComputedStyle(bg).maskSize,
        maskPosition: getComputedStyle(bg).maskPosition,
        maskComposite: getComputedStyle(bg).maskComposite,
        background: getComputedStyle(bg).backgroundImage,
      };
    });

    expect(metrics.topbar).toMatchObject({ x: 534, y: 0, width: 853 });
    expect(metrics.bg).toMatchObject({ x: 534, y: 0, width: 853, height: 100 });
    expect(metrics.team).toMatchObject({ x: 572, y: -1, width: 300, height: 70 });
    expect(metrics.roundText).toBe("ROUND 6");
    expect(metrics.round.y).toBeLessThanOrEqual(2);
    expect(metrics.round.bottom).toBeLessThanOrEqual(22);
    expect(metrics.timerCount).toBe(0);
    expect(metrics.riotClass).toBe(true);
    expect(metrics.maskImage).toContain("top-hud-mask.png");
    expect(metrics.maskImage).toContain("linear-gradient");
    expect(metrics.maskSize).toContain("124px 40px");
    expect(metrics.maskPosition).toContain("22px");
    expect(metrics.maskComposite).toContain("exclude");
    expect(metrics.background).toContain("linear-gradient");
    expect(metrics.background).toContain("rgb(12, 21, 30)");
  });

  test("custom timer mode fills the gap and shows the overlay timer", async ({ page }) => {
    await openLive(page, "/live?fixture=custom-timer");

    const metrics = await page.evaluate(() => {
      const topbar = document.querySelector<HTMLElement>(".topbar")!;
      const timer = document.querySelector<HTMLElement>(".topbar-timer")!;
      const bg = document.querySelector<HTMLElement>(".topbar-bg")!;
      return {
        riotClass: topbar.classList.contains("use-riot-timer"),
        timerText: timer.textContent,
        timerFont: getComputedStyle(timer).fontSize,
        maskSize: getComputedStyle(bg).maskSize,
      };
    });

    expect(metrics.riotClass).toBe(false);
    expect(metrics.timerText).toMatch(/^\d:\d{2}$/);
    expect(metrics.timerFont).toBe("46px");
    expect(metrics.maskSize).not.toContain("124px 40px");
  });

  test("replaces the timer with a red spike and hides the attack indicator", async ({ page }) => {
    await openLive(page, "/live?fixture=planted");

    const metrics = await page.evaluate(() => {
      const topbar = document.querySelector<HTMLElement>(".topbar")!;
      const icon = document.querySelector<HTMLElement>(".topbar-planted-spike")!;
      const image = icon.querySelector<HTMLImageElement>(".planted-spike-icon")!;
      const rect = icon.getBoundingClientRect();
      return {
        plantedClass: topbar.classList.contains("spike-planted"),
        riotClass: topbar.classList.contains("use-riot-timer"),
        whiteSpikeCount: document.querySelectorAll(".topbar-spike").length,
        plantedIconCount: document.querySelectorAll(".topbar-planted-spike").length,
        iconX: Math.round(rect.x + rect.width / 2),
        iconY: Math.round(rect.y),
        iconWidth: Math.round(rect.width),
        iconHeight: Math.round(rect.height),
        imageLoaded: image.complete && image.naturalWidth > 0,
        round: document.querySelector(".topbar-round")?.textContent,
      };
    });

    expect(metrics.plantedClass).toBe(true);
    expect(metrics.riotClass).toBe(false);
    expect(metrics.whiteSpikeCount).toBe(0);
    expect(metrics.plantedIconCount).toBe(1);
    expect(metrics.iconX).toBe(960);
    expect(metrics.iconY).toBe(22);
    expect(metrics.iconWidth).toBe(64);
    expect(metrics.iconHeight).toBe(60);
    expect(metrics.imageLoaded).toBe(true);
    expect(metrics.round).toBe("ROUND 19");
  });

  test("restores the timer window as soon as the round ends", async ({ page }) => {
    await openLive(page, "/live?fixture=planted-end");
    await expect(page.locator(".topbar.spike-planted")).toHaveCount(0);
    await expect(page.locator(".topbar.use-riot-timer")).toHaveCount(1);
    await expect(page.locator(".topbar-planted-spike")).toHaveCount(0);
    await expect(page.locator(".topbar-spike")).toHaveCount(1);
    await expect(page.locator(".topbar-round")).toHaveText("ROUND 19");
  });

  test("keeps the round label until the next buy phase", async ({ page }) => {
    await openLive(page, "/live?fixture=round-end");
    await expect(page.locator(".topbar-round")).toHaveText("ROUND 6");

    await openLive(page, "/live?fixture=round-buy");
    await expect(page.locator(".topbar-round")).toHaveText("ROUND 7");
  });

  test("series pips show 1, 2, or 3 innermost diamonds per team", async ({ page }) => {
    await openLive(page, "/live?fixture=bo1");
    expect(await pips(page, "left")).toHaveLength(1);
    expect(await pips(page, "right")).toHaveLength(1);
    expect((await pips(page, "left"))[0]!.won).toBe(true);
    expect((await pips(page, "right"))[0]!.won).toBe(false);

    await openLive(page, "/live?fixture=live");
    const bo3Left = await pips(page, "left");
    const bo3Right = await pips(page, "right");
    expect(bo3Left).toHaveLength(2);
    expect(bo3Right).toHaveLength(2);
    expect(bo3Left.map((pip) => pip.won)).toEqual([true, true]);
    expect(bo3Right.map((pip) => pip.won)).toEqual([true, false]);

    await openLive(page, "/live?fixture=bo5");
    const bo5Left = await pips(page, "left");
    const bo5Right = await pips(page, "right");
    expect(bo5Left).toHaveLength(3);
    expect(bo5Right).toHaveLength(3);
    expect(bo5Left.map((pip) => pip.won)).toEqual([false, false, true]);
    expect(bo5Right.map((pip) => pip.won)).toEqual([true, true, false]);

    // The groups keep their 56px three-slot width; short formats anchor inward.
    const groups = await page.evaluate(() => {
      const left = document.querySelector<HTMLElement>(".topbar-pips-left")!;
      const right = document.querySelector<HTMLElement>(".topbar-pips-right")!;
      return {
        left: Math.round(left.getBoundingClientRect().x),
        right: Math.round(right.getBoundingClientRect().x),
        width: Math.round(left.getBoundingClientRect().width),
      };
    });
    expect(groups.width).toBe(56);
  });

  test("keeps the topbar opaque while autoswitch moves from leaderboard to live", async ({ page }) => {
    await openPage(page, "/autoswitch?fixture=leaderboard", ".transition-layer.layer-leaderboard .leaderboard-page");
    await expect(page.locator(".topbar-layer")).toHaveCSS("opacity", "1");
    await expect(page.locator(".topbar")).toHaveCount(1);

    // The fixture leaves 20s before combat; the crossfade begins 13s before.
    await page.waitForTimeout(8_000);

    await expect(page.locator(".transition-layer.layer-live .live-page")).toHaveCount(1);
    await expect(page.locator(".topbar-layer")).toHaveCSS("opacity", "1");
    await expect(page.locator(".topbar")).toHaveCount(1);
  });

  test("hides the topbar with the timeout page", async ({ page }) => {
    await openPage(page, "/autoswitch?fixture=timeout", ".transition-layer.layer-timeout .timeout-page");
    await expect(page.locator(".topbar-layer")).toHaveCSS("opacity", "0");
  });
});
