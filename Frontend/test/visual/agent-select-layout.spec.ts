import { expect, test, type Page } from "@playwright/test";

import { CARD_CASES } from "./cases.js";
import { captureCard, openPage } from "./helpers.js";

type Box = { x: number; y: number; width: number; height: number; right: number; bottom: number };

async function openAgentSelect(page: Page): Promise<void> {
  await openPage(page, "/agent-select?fixture=agent-select", ".agent-select-page");
}

test.describe("agent select layout", () => {
  test("card strip, cards, and topbar geometry", async ({ page }) => {
    await openAgentSelect(page);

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
      const slots = [...document.querySelectorAll<HTMLElement>(".agent-select-slot")];
      const first = slots[0]!;
      const fifth = slots[4]!;
      const sixth = slots[5]!;
      const last = slots[9]!;
      const rightCopy = sixth.querySelector<HTMLElement>(".agent-select-copy")!;
      const firstCard = first.querySelector<HTMLElement>(".agent-select-card")!;
      const strip = document.querySelector<HTMLElement>(".agent-select-strip")!;
      const leftGroup = document.querySelector<HTMLElement>(".agent-select-group-left")!;
      const rightGroup = document.querySelector<HTMLElement>(".agent-select-group-right")!;
      const pips = document.querySelector<HTMLElement>(".topbar-pips-left")!;
      const pipsRight = document.querySelector<HTMLElement>(".topbar-pips-right")!;
      const timer = document.querySelector<HTMLElement>(".topbar-timer")!;

      return {
        strip: box(strip),
        leftGroup: box(leftGroup),
        rightGroup: box(rightGroup),
        first: box(first),
        fifth: box(fifth),
        sixth: box(sixth),
        last: box(last),
        firstCard: box(firstCard),
        firstRole: relative(first.querySelector(".agent-select-role"), first),
        firstName: relative(first.querySelector(".agent-select-player"), first),
        firstAgent: relative(first.querySelector(".agent-select-agent"), first),
        firstRoleCount: first.querySelectorAll(".agent-select-role").length,
        roleCount: document.querySelectorAll(".agent-select-role").length,
        lockCount: document.querySelectorAll(".agent-select-lock").length,
        roleBackground: getComputedStyle(first.querySelector(".agent-select-role")!).backgroundColor,
        roleFilter: getComputedStyle(first.querySelector(".agent-select-role-icon")!).filter,
        rightCopyAlign: getComputedStyle(rightCopy).alignItems,
        rightCopyTextAlign: getComputedStyle(rightCopy).textAlign,
        leftSplash: getComputedStyle(first.querySelector(".agent-select-splash")!).transform,
        rightSplash: getComputedStyle(sixth.querySelector(".agent-select-splash")!).transform,
        nameTransform: getComputedStyle(first.querySelector(".agent-select-player")!).textTransform,
        nameFont: getComputedStyle(first.querySelector(".agent-select-player")!).fontSize,
        agentFont: getComputedStyle(first.querySelector(".agent-select-agent")!).fontSize,
        pips: box(pips),
        pipsRight: box(pipsRight),
        pipsTop: getComputedStyle(pips).top,
        pipsGap: getComputedStyle(pips).gap,
        timer: box(timer),
        timerText: timer.textContent,
        timerFont: getComputedStyle(timer).fontSize,
        roundLabel: document.querySelector(".topbar-round")?.textContent,
      };
    });

    expect(metrics.strip).toMatchObject({ x: 28, y: 648, width: 1864, height: 410 });
    expect(metrics.leftGroup).toMatchObject({ x: 28, y: 648, width: 913, height: 410 });
    expect(metrics.rightGroup).toMatchObject({ x: 979, y: 648, width: 913, height: 410 });
    expect(metrics.rightGroup!.x - metrics.leftGroup!.right).toBeCloseTo(38, 0);
    expect(metrics.first).toMatchObject({ x: 28, y: 648, width: 177, height: 410 });
    expect(metrics.fifth).toMatchObject({ x: 764, y: 648, width: 177, height: 410 });
    expect(metrics.sixth).toMatchObject({ x: 979, y: 648, width: 177, height: 410 });
    expect(metrics.last).toMatchObject({ x: 1715, y: 648, width: 177, height: 410, right: 1892 });
    expect(metrics.fifth!.x - metrics.first!.x).toBeCloseTo(4 * 184, 0);
    expect(metrics.firstCard).toMatchObject({ x: 28, y: 648, width: 177, height: 410 });
    expect(metrics.firstRole).toMatchObject({ x: 8, y: 8, width: 34, height: 34 });
    expect(metrics.firstRoleCount).toBe(1);
    expect(metrics.roleCount).toBe(9);
    expect(metrics.lockCount).toBe(0);

    expect(metrics.firstName).toMatchObject({ x: 8, height: 20.9 });
    expect(metrics.firstAgent).toMatchObject({ x: 8, height: 18 });
    expect(metrics.nameFont).toBe("22px");
    expect(metrics.agentFont).toBe("18px");
    expect(metrics.nameTransform).toBe("uppercase");
    expect(metrics.roleBackground).toBe("rgba(0, 0, 0, 0)");
    expect(metrics.roleFilter).toBe("none");
    expect(metrics.rightCopyAlign).toBe("flow-end");
    expect(metrics.rightCopyTextAlign).toBe("right");
    expect(metrics.leftSplash).toBe("none");
    expect(metrics.rightSplash).toBe("none");

    expect(metrics.pips).toMatchObject({ x: 704.5, y: 80, width: 56, height: 12 });
    expect(metrics.pipsRight).toMatchObject({ x: 1165.5, y: 80, width: 56, height: 12 });
    expect(metrics.pipsTop).toBe("80px");
    expect(metrics.pipsGap).toBe("10px");
    expect(metrics.roundLabel).toBe("AGENT SELECT");
    expect(metrics.timerText).toMatch(/^\d:\d{2}$/);
    expect(metrics.timerFont).toBe("46px");
  });

  test("agent-select countdown starts at one minute and ticks down", async ({ page }) => {
    await openAgentSelect(page);
    const timer = page.locator(".topbar-timer");
    await expect(timer).toHaveText(/^(1:00|0:5\d)$/);

    const before = await timer.textContent();
    await page.waitForTimeout(1200);
    const after = await timer.textContent();
    expect(after).not.toBe(before);
  });

  test("captures native-size agent cards and strip", async ({ page }, testInfo) => {
    await openAgentSelect(page);
    for (const cardCase of CARD_CASES.filter((entry) => entry.path.startsWith("/agent-select"))) {
      await captureCard(page, cardCase, testInfo);
    }
  });
});
