import { expect, test, type Page } from "@playwright/test";

import { CARD_CASES } from "./cases.js";
import { captureCard, openPage } from "./helpers.js";

type Box = { x: number; y: number; width: number; height: number; right: number; bottom: number };

async function openLeaderboard(page: Page): Promise<void> {
  await openPage(page, "/leaderboard?fixture=leaderboard", ".leaderboard-page");
}

test.describe("leaderboard layout", () => {
  test("panel, rows, and content geometry", async ({ page }) => {
    await openLeaderboard(page);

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
        stats: relative(row.querySelector(".lb-stats"), row),
        info: relative(row.querySelector(".lb-info"), row),
        agent: relative(row.querySelector(".lb-agent"), row),
        name: relative(row.querySelector(".lb-name"), row),
        kda: relative(row.querySelector(".lb-kda"), row),
        ring: relative(row.querySelector(".ult-ring"), row),
        spend: relative(row.querySelector(".lb-spend"), row),
        credits: relative(row.querySelector(".lb-credits"), row),
        coin: relative(row.querySelector(".lb-credits .credit-icon"), row),
        armor: relative(row.querySelector(".lb-armor"), row),
        weapon: relative(row.querySelector(".lb-weapon"), row),
      });

      const leftRows = [...document.querySelectorAll<HTMLElement>(".leaderboard-left .lb-row")];
      const rightRows = [...document.querySelectorAll<HTMLElement>(".leaderboard-right .lb-row")];
      const panel = document.querySelector<HTMLElement>(".leaderboard")!;
      const firstLeft = leftRows[0]!;
      const firstRight = rightRows[0]!;
      const emptySegment = firstLeft.querySelector<SVGPathElement>(".ult-ring-segment:not(.filled)")!;
      const filledSegment = firstLeft.querySelector<SVGPathElement>(".ult-ring-segment.filled")!;

      return {
        panel: box(panel),
        panelBackground: getComputedStyle(panel).backgroundColor,
        leftRows: leftRows.map((row) => box(row)),
        rightRows: rightRows.map((row) => box(row)),
        left: rowDetails(firstLeft),
        right: rowDetails(firstRight),
        leftStatsBackground: getComputedStyle(firstLeft.querySelector(".lb-stats")!).backgroundImage,
        rightStatsBackground: getComputedStyle(firstRight.querySelector(".lb-stats")!).backgroundImage,
        leftInfoBackground: getComputedStyle(firstLeft.querySelector(".lb-info")!, "::before").backgroundImage,
        rightInfoBackground: getComputedStyle(firstRight.querySelector(".lb-info")!, "::before").backgroundImage,
        leftInfoTransform: getComputedStyle(firstLeft.querySelector(".lb-info")!, "::before").transform,
        rightInfoTransform: getComputedStyle(firstRight.querySelector(".lb-info")!, "::before").transform,
        leftAgentTransform: getComputedStyle(firstLeft.querySelector(".lb-agent")!).transform,
        rightWeaponTransform: getComputedStyle(firstRight.querySelector(".lb-weapon")!).transform,
        nameFont: getComputedStyle(firstLeft.querySelector(".lb-name")!).fontSize,
        kdaFont: getComputedStyle(firstLeft.querySelector(".lb-kda")!).fontSize,
        spendFont: getComputedStyle(firstLeft.querySelector(".lb-spend")!).fontSize,
        creditsFont: getComputedStyle(firstLeft.querySelector(".lb-credits")!).fontSize,
        emptyStroke: getComputedStyle(emptySegment).stroke,
        filledStroke: getComputedStyle(filledSegment).stroke,
        ringSegments: firstLeft.querySelectorAll(".ult-ring-segment").length,
        ringFilled: firstLeft.querySelectorAll(".ult-ring-segment.filled").length,
      };
    });

    expect(metrics.panel).toMatchObject({ x: 0, y: 657, width: 1920, height: 423 });
    expect(metrics.panelBackground).toBe("rgba(20, 24, 29, 0.7)");
    expect(metrics.leftRows).toHaveLength(5);
    expect(metrics.rightRows).toHaveLength(5);
    expect(metrics.leftRows[0]).toMatchObject({ x: 9, y: 681, width: 832, height: 70 });
    expect(metrics.leftRows[4]).toMatchObject({ x: 9, y: 989, width: 832, height: 70, bottom: 1059 });
    expect(metrics.rightRows[0]).toMatchObject({ x: 1079, y: 681, width: 832, height: 70 });
    expect(metrics.rightRows[4]).toMatchObject({ x: 1079, y: 989, width: 832, height: 70, bottom: 1059 });
    expect(metrics.leftRows[1]!.y - metrics.leftRows[0]!.bottom).toBeCloseTo(7, 0);

    expect(metrics.left.stats).toMatchObject({ x: 0, y: 0, width: 327, height: 70 });
    expect(metrics.left.info).toMatchObject({ x: 342, y: 0, width: 490, height: 70 });
    expect(metrics.left.info!.x - metrics.left.stats!.right).toBeCloseTo(15, 0);
    expect(metrics.left.agent).toMatchObject({ x: 342, y: 0, width: 72, height: 70 });
    expect(metrics.left.name).toMatchObject({ x: 444, y: 24, height: 22 });
    expect(metrics.left.kda).toMatchObject({ x: 633, y: 23, width: 101, height: 24 });
    expect(metrics.left.ring).toMatchObject({ x: 764, y: 13, width: 44, height: 44, right: 808 });
    expect(
      Math.abs(
        metrics.left.name!.y + metrics.left.name!.height -
          (metrics.left.kda!.y + metrics.left.kda!.height),
      ),
    ).toBeLessThanOrEqual(2);

    expect(metrics.left.spend).toMatchObject({ x: 11, y: 25, width: 70, height: 20 });
    expect(metrics.left.credits).toMatchObject({ x: 89, y: 24, width: 79, height: 22 });
    expect(metrics.left.coin).toMatchObject({ width: 22, height: 22 });
    expect(metrics.left.armor).toMatchObject({ x: 176, y: 20, width: 28, height: 30 });
    expect(metrics.left.weapon).toMatchObject({ x: 212, y: 20, height: 30 });

    expect(metrics.right.row).toMatchObject({ x: 1079, y: 681, width: 832, height: 70 });
    expect(metrics.right.stats).toMatchObject({ x: 505, y: 0, width: 327, height: 70 });
    expect(metrics.right.info).toMatchObject({ x: 0, y: 0, width: 490, height: 70 });
    expect(metrics.right.agent).toMatchObject({ x: 418, y: 0, width: 72, height: 70 });
    expect(metrics.right.ring).toMatchObject({ x: 24, y: 13, width: 44, height: 44 });
    expect(metrics.right.name!.x).toBeGreaterThan(metrics.right.kda!.x);
    expect(metrics.right.kda!.x).toBeGreaterThan(metrics.right.ring!.x);

    expect(metrics.nameFont).toBe("22px");
    expect(metrics.kdaFont).toBe("24px");
    expect(metrics.spendFont).toBe("20px");
    expect(metrics.creditsFont).toBe("20px");
    expect(metrics.leftAgentTransform).toBe("matrix(-1, 0, 0, 1, 0, 0)");
    expect(metrics.rightWeaponTransform).toBe("matrix(-1, 0, 0, 1, 0, 0)");

    expect(metrics.leftStatsBackground).toContain("info.png");
    expect(metrics.rightStatsBackground).toContain("info.png");
    expect(metrics.leftInfoBackground).toContain("defense.png");
    expect(metrics.rightInfoBackground).toContain("attack.png");
    expect(metrics.leftInfoTransform).toBe("none");
    expect(metrics.rightInfoTransform).toBe("none");
    expect(metrics.emptyStroke).toBe("rgba(255, 255, 255, 0.55)");
    expect(metrics.filledStroke).toBe("rgb(255, 255, 255)");
    expect(metrics.ringSegments).toBe(7);
    expect(metrics.ringFilled).toBe(3);
  });

  test("flip swaps and mirrors the gradients while keeping content centered", async ({ page }) => {
    await openLeaderboard(page);
    await page.keyboard.press("f");

    await expect(page.locator(".leaderboard-left .lb-row").first()).toHaveClass(/side-attack/);
    await expect(page.locator(".leaderboard-right .lb-row").first()).toHaveClass(/side-defense/);

    const flipped = await page.evaluate(() => {
      const left = document.querySelector<HTMLElement>(".leaderboard-left .lb-row")!;
      const right = document.querySelector<HTMLElement>(".leaderboard-right .lb-row")!;
      return {
        leftInfo: getComputedStyle(left.querySelector(".lb-info")!, "::before"),
        rightInfo: getComputedStyle(right.querySelector(".lb-info")!, "::before"),
        leftAgent: getComputedStyle(left.querySelector(".lb-agent")!).transform,
        rightWeapon: getComputedStyle(right.querySelector(".lb-weapon")!).transform,
      };
    });

    expect(flipped.leftInfo.backgroundImage).toContain("attack.png");
    expect(flipped.leftInfo.transform).toBe("matrix(-1, 0, 0, 1, 0, 0)");
    expect(flipped.rightInfo.backgroundImage).toContain("defense.png");
    expect(flipped.rightInfo.transform).toBe("matrix(-1, 0, 0, 1, 0, 0)");
    expect(flipped.leftAgent).toBe("matrix(-1, 0, 0, 1, 0, 0)");
    expect(flipped.rightWeapon).toBe("matrix(-1, 0, 0, 1, 0, 0)");
  });

  test("captures native-size leaderboard rows and panel", async ({ page }, testInfo) => {
    await openLeaderboard(page);
    for (const cardCase of CARD_CASES.filter((entry) => entry.path.startsWith("/leaderboard"))) {
      await captureCard(page, cardCase, testInfo);
    }
  });
});
