import { expect, test, type Page } from "@playwright/test";

import { CARD_CASES } from "./cases.js";
import { captureCard, openPage } from "./helpers.js";

type Box = { x: number; y: number; width: number; height: number; right: number; bottom: number };

async function openTimeout(page: Page, url = "/timeout?fixture=timeout"): Promise<void> {
  await openPage(page, url, ".timeout-page");
}

test.describe("timeout layout", () => {
  test("band, rows, team blocks, and center geometry", async ({ page }) => {
    await openTimeout(page);

    const metrics = await page.evaluate(() => {
      const round = (value: number): number => Math.round(value * 10) / 10;
      const box = (element: Element | null): Box | null => {
        if (element === null) {
          return null;
        }
        const rect = element.getBoundingClientRect();
        return {
          x: round(rect.x),
          y: round(rect.y),
          width: round(rect.width),
          height: round(rect.height),
          right: round(rect.right),
          bottom: round(rect.bottom),
        };
      };
      const relative = (element: Element | null, host: Element): Box | null => {
        if (element === null) {
          return null;
        }
        const rect = element.getBoundingClientRect();
        const hostRect = host.getBoundingClientRect();
        return {
          x: round(rect.x - hostRect.x),
          y: round(rect.y - hostRect.y),
          width: round(rect.width),
          height: round(rect.height),
          right: round(rect.right - hostRect.x),
          bottom: round(rect.bottom - hostRect.y),
        };
      };
      const rowDetails = (row: HTMLElement) => ({
        row: box(row),
        agent: relative(row.querySelector(".timeout-agent"), row),
        name: relative(row.querySelector(".timeout-name"), row),
        kda: relative(row.querySelector(".timeout-kda"), row),
        ring: relative(row.querySelector(".ult-ring"), row),
      });
      const dots = (selector: string): boolean[] =>
        [...document.querySelectorAll<HTMLElement>(`${selector} .timeout-dot`)].map((dot) =>
          dot.classList.contains("filled"),
        );

      const leftRows = [...document.querySelectorAll<HTMLElement>(".timeout-rows-left .timeout-row")];
      const rightRows = [...document.querySelectorAll<HTMLElement>(".timeout-rows-right .timeout-row")];
      const band = document.querySelector<HTMLElement>(".timeout-band")!;
      const firstLeft = leftRows[0]!;
      const firstRight = rightRows[0]!;
      const label = document.querySelector<HTMLElement>(".timeout-label")!;
      const timer = document.querySelector<HTMLElement>(".timeout-timer")!;
      const arrow = document.querySelector<HTMLElement>(".timeout-arrow")!;
      const leftBlock = document.querySelector<HTMLElement>(".timeout-team-left .timeout-team-block")!;
      const rightBlock = document.querySelector<HTMLElement>(".timeout-team-right .timeout-team-block")!;

      return {
        band: box(band),
        bandBackground: getComputedStyle(band).backgroundColor,
        leftRows: leftRows.map((row) => box(row)),
        rightRows: rightRows.map((row) => box(row)),
        left: rowDetails(firstLeft),
        right: rowDetails(firstRight),
        leftGradient: getComputedStyle(firstLeft, "::before").backgroundImage,
        rightGradient: getComputedStyle(firstRight, "::before").backgroundImage,
        leftGradientTransform: getComputedStyle(firstLeft, "::before").transform,
        rightGradientTransform: getComputedStyle(firstRight, "::before").transform,
        leftAgentTransform: getComputedStyle(firstLeft.querySelector(".timeout-agent")!).transform,
        leftBlock: box(leftBlock),
        rightBlock: box(rightBlock),
        leftMark: relative(leftBlock.querySelector(".timeout-team-mark"), leftBlock),
        rightMark: relative(rightBlock.querySelector(".timeout-team-mark"), rightBlock),
        leftRounds: leftBlock.querySelector(".timeout-team-rounds")?.textContent,
        rightRounds: rightBlock.querySelector(".timeout-team-rounds")?.textContent,
        leftDots: dots(".timeout-team-left"),
        rightDots: dots(".timeout-team-right"),
        leftDotCount: document.querySelectorAll(".timeout-team-left .timeout-dot").length,
        rightDotCount: document.querySelectorAll(".timeout-team-right .timeout-dot").length,
        label: box(label),
        timer: box(timer),
        timerText: timer.textContent,
        timerFont: getComputedStyle(timer).fontSize,
        arrow: box(arrow),
        arrowClass: arrow.className,
        labelCenter: box(label)!.x + box(label)!.width / 2,
        timerCenter: box(timer)!.x + box(timer)!.width / 2,
        arrowCenter: box(arrow)!.x + box(arrow)!.width / 2,
        removed: {
          teamName: document.querySelectorAll(".timeout-team-name").length,
          roundsLabel: document.querySelectorAll(".timeout-team-rounds-label").length,
          timeouts: document.querySelectorAll(".timeout-team-timeouts").length,
          kicker: document.querySelectorAll(".timeout-kicker").length,
          copy: document.querySelectorAll(".timeout-copy").length,
        },
      };
    });

    expect(metrics.band).toMatchObject({ x: 88, y: 435, width: 1742, height: 423 });
    expect(metrics.bandBackground).toBe("rgba(20, 24, 29, 0.7)");
    expect(metrics.leftRows).toHaveLength(5);
    expect(metrics.rightRows).toHaveLength(5);
    expect(metrics.leftRows[0]).toMatchObject({ x: 262, y: 459, width: 490, height: 70 });
    expect(metrics.leftRows[4]).toMatchObject({ x: 262, y: 767, width: 490, height: 70, bottom: 837 });
    expect(metrics.rightRows[0]).toMatchObject({ x: 1140, y: 459, width: 490, height: 70 });
    expect(metrics.rightRows[4]).toMatchObject({ x: 1140, y: 767, width: 490, height: 70, bottom: 837 });
    expect(metrics.leftRows[1]!.y - metrics.leftRows[0]!.bottom).toBeCloseTo(7, 0);

    expect(metrics.left.agent).toMatchObject({ x: 0, y: 0, width: 72, height: 70 });
    expect(metrics.left.name).toMatchObject({ x: 102, y: 24, height: 22 });
    expect(metrics.left.kda).toMatchObject({ x: 291, y: 23, width: 101, height: 24 });
    expect(metrics.left.ring).toMatchObject({ x: 422, y: 13, width: 44, height: 44 });
    expect(
      Math.abs(
        metrics.left.name!.y + metrics.left.name!.height -
          (metrics.left.kda!.y + metrics.left.kda!.height),
      ),
    ).toBeLessThanOrEqual(2);
    expect(metrics.leftAgentTransform).toBe("matrix(-1, 0, 0, 1, 0, 0)");

    expect(metrics.right.agent).toMatchObject({ x: 418, y: 0, width: 72, height: 70 });
    expect(metrics.right.ring).toMatchObject({ x: 24, y: 13, width: 44, height: 44 });
    expect(metrics.right.name!.x).toBeGreaterThan(metrics.right.kda!.x);
    expect(metrics.right.kda!.x).toBeGreaterThan(metrics.right.ring!.x);

    expect(metrics.leftGradient).toContain("defense.png");
    expect(metrics.rightGradient).toContain("attack.png");
    expect(metrics.leftGradientTransform).toBe("none");
    expect(metrics.rightGradientTransform).toBe("none");

    expect(metrics.leftMark).toMatchObject({ width: 134, height: 134 });
    expect(metrics.rightMark).toMatchObject({ width: 134, height: 134 });
    expect(metrics.leftRounds).toBe("12");
    expect(metrics.rightRounds).toBe("0");
    expect(metrics.leftDotCount).toBe(2);
    expect(metrics.rightDotCount).toBe(2);
    expect(metrics.leftDots).toEqual([true, false]);
    expect(metrics.rightDots).toEqual([true, true]);

    expect(metrics.label!.width).toBeGreaterThan(240);
    expect(metrics.label!.width).toBeLessThan(252);
    expect(metrics.labelCenter).toBeCloseTo(946, 0);
    expect(metrics.timerCenter).toBeCloseTo(946, 0);
    expect(metrics.timerText).toMatch(/^\d:\d{2}$/);
    expect(metrics.timerFont).toBe("60px");
    expect(metrics.arrow).toMatchObject({ width: 28, height: 32 });
    expect(metrics.arrow!.y).toBeGreaterThanOrEqual(metrics.timer!.bottom);
    expect(metrics.arrowCenter).toBeCloseTo(946, 0);
    expect(metrics.arrowClass).toBe("timeout-arrow right");

    expect(metrics.removed).toEqual({
      teamName: 0,
      roundsLabel: 0,
      timeouts: 0,
      kicker: 0,
      copy: 0,
    });
  });

  test("flip keeps round dots and points the arrow at the calling team", async ({ page }) => {
    await openTimeout(page);
    await page.keyboard.press("f");

    await expect(page.locator(".timeout-arrow")).toHaveClass("timeout-arrow left");
    await expect(page.locator(".timeout-team-left .timeout-team-rounds")).toHaveText("0");
    await expect(page.locator(".timeout-team-right .timeout-team-rounds")).toHaveText("12");
    await expect(page.locator(".timeout-team-left .timeout-dot.filled")).toHaveCount(2);
    await expect(page.locator(".timeout-team-right .timeout-dot.filled")).toHaveCount(1);

    const gradients = await page.evaluate(() => {
      const left = document.querySelector<HTMLElement>(".timeout-rows-left .timeout-row")!;
      const right = document.querySelector<HTMLElement>(".timeout-rows-right .timeout-row")!;
      return {
        left: {
          backgroundImage: getComputedStyle(left, "::before").backgroundImage,
          transform: getComputedStyle(left, "::before").transform,
        },
        right: {
          backgroundImage: getComputedStyle(right, "::before").backgroundImage,
          transform: getComputedStyle(right, "::before").transform,
        },
      };
    });

    expect(gradients.left.backgroundImage).toContain("attack.png");
    expect(gradients.left.transform).toBe("matrix(-1, 0, 0, 1, 0, 0)");
    expect(gradients.right.backgroundImage).toContain("defense.png");
    expect(gradients.right.transform).toBe("matrix(-1, 0, 0, 1, 0, 0)");
  });

  test("tech pause keeps the label but removes timer, arrow, and extra copy", async ({ page }) => {
    await openTimeout(page, "/timeout?fixture=tech");
    await expect(page.locator(".timeout-label")).toHaveText("TECH PAUSE");
    await expect(page.locator(".timeout-timer")).toHaveCount(0);
    await expect(page.locator(".timeout-arrow")).toHaveCount(0);
    await expect(page.locator(".timeout-kicker")).toHaveCount(0);
    await expect(page.locator(".timeout-copy")).toHaveCount(0);
    await expect(page.locator(".timeout-team-name")).toHaveCount(0);
  });

  test("no-pause state keeps the empty timer and omits the arrow", async ({ page }) => {
    await openTimeout(page, "/timeout?fixture=live");
    await expect(page.locator(".timeout-timer")).toHaveText("--:--");
    await expect(page.locator(".timeout-arrow")).toHaveCount(0);
  });

  test("captures native-size timeout rows and band", async ({ page }, testInfo) => {
    await openTimeout(page);
    for (const cardCase of CARD_CASES.filter((entry) => entry.path.startsWith("/timeout"))) {
      await captureCard(page, cardCase, testInfo);
    }
  });
});
