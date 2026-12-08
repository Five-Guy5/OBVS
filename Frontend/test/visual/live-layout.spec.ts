import { expect, test, type Page } from "@playwright/test";

import { CARD_CASES } from "./cases.js";
import { captureCard, openPage } from "./helpers.js";

async function openLive(page: Page, url = "/live?fixture=live"): Promise<void> {
  await openPage(page, url, ".live-page");
  await page.evaluate(() => {
    for (const cards of document.querySelectorAll<HTMLElement>(".live-cards")) {
      cards.style.setProperty("--card-scale", "1");
    }
  });
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      }),
  );
}

type Box = { x: number; y: number; width: number; height: number; right: number; bottom: number };

function expectNear(actual: Box | null, expected: Box): void {
  expect(actual).not.toBeNull();
  for (const key of ["x", "y", "width", "height", "right", "bottom"] as const) {
    expect(actual![key]).toBeCloseTo(expected[key], 0);
  }
}

test.describe("live layout", () => {
  test("card, ult meter, scorebar, and dead-row geometry", async ({ page }) => {
    await openLive(page);

    const metrics = await page.evaluate(() => {
      const round = (value: number): number => Math.round(value * 10) / 10;
      const box = (element: Element): Box => {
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
      const cards = [...document.querySelectorAll<HTMLElement>(".player-card")];
      const get = (selector: string): HTMLElement | null => document.querySelector<HTMLElement>(selector);
      const leftAlive = cards.find((card) => card.classList.contains("left") && !card.classList.contains("dead"))!;
      const rightSegments = cards.find(
        (card) =>
          card.classList.contains("right") &&
          !card.classList.contains("dead") &&
          card.querySelector(".ult-meter-segments") !== null,
      )!;
      const readyLeft = get(".player-card.left .ult-meter-ready")!;
      const readyRight = get(".player-card.right .ult-meter-ready")!;
      const deadLeft = cards.find((card) => card.classList.contains("left") && card.classList.contains("dead"))!;
      const deadRight = cards.find((card) => card.classList.contains("right") && card.classList.contains("dead"))!;
      const topbar = get(".topbar")!;
      const spike = get(".topbar-spike")!;
      const topbarBox = box(topbar);
      const spikeBox = box(spike);

      const cardDetails = (card: HTMLElement) => ({
        card: box(card),
        agent: relative(card.querySelector(".player-card-agent"), card),
        meter: relative(card.querySelector(".ult-meter"), card),
        icon: relative(card.querySelector(".ult-meter-icon"), card),
        segments: relative(card.querySelector(".ult-meter-segments"), card),
        ring: relative(card.querySelector(".ult-ring"), card),
        bottom: relative(card.querySelector(".player-card-dead-bottom"), card),
        credits: relative(card.querySelector(".player-card-dead-credits"), card),
        kda: relative(card.querySelector(".player-card-kda"), card),
        deadText: (card.textContent ?? "").includes("DEAD"),
        backgroundOpacity: getComputedStyle(card.querySelector(".player-card-bg") as Element).opacity,
        ringOpacity: card.querySelector(".ult-ring") === null
          ? null
          : getComputedStyle(card.querySelector(".ult-ring") as Element).opacity,
        ringSegments: card.querySelectorAll(".ult-ring-segment").length,
        ringFilled: card.querySelectorAll(".ult-ring-segment.filled").length,
        segSegments: card.querySelectorAll(".ult-segment").length,
        segFilled: card.querySelectorAll(".ult-segment.filled").length,
      });

      const leftCards = cards.filter((card) => card.classList.contains("left"));
      const rightCards = cards.filter((card) => card.classList.contains("right"));

      return {
        cardCount: cards.length,
        deadCount: cards.filter((card) => card.classList.contains("dead")).length,
        leftPageX: box(leftCards[0]!).x,
        rightPageRight: box(rightCards[0]!).right,
        leftFirstBottom: box(leftCards[0]!).bottom,
        leftLastBottom: box(leftCards.at(-1)!).bottom,
        topbarCenter: topbarBox.x + topbarBox.width / 2,
        spikeCenter: spikeBox.x + spikeBox.width / 2,
        spikeOffset: spikeBox.x + spikeBox.width / 2 - (topbarBox.x + topbarBox.width / 2),
        leftAlive: cardDetails(leftAlive),
        rightSegments: cardDetails(rightSegments),
        readyLeft: relative(readyLeft, readyLeft.closest(".player-card")!),
        readyRight: relative(readyRight, readyRight.closest(".player-card")!),
        deadLeft: cardDetails(deadLeft),
        deadRight: cardDetails(deadRight),
      };
    });

    expect(metrics.cardCount).toBe(10);
    expect(metrics.deadCount).toBe(2);
    expect(metrics.leftPageX).toBeCloseTo(6, 0);
    expect(metrics.rightPageRight).toBeCloseTo(1914, 0);
    expect(metrics.leftFirstBottom).toBeCloseTo(545, 0);
    expect(metrics.leftLastBottom).toBeCloseTo(1073, 0);
    expect(metrics.topbarCenter).toBeCloseTo(960, 0);
    expect(metrics.spikeOffset).toBeCloseTo(9.5, 0);

    expect(metrics.leftAlive.card.width).toBeCloseTo(422, 0);
    expect(metrics.leftAlive.card.height).toBeCloseTo(125, 0);
    expect(metrics.leftAlive.meter).toMatchObject({ x: 7, y: 89, width: 407, height: 28, right: 414 });
    expect(metrics.leftAlive.icon).toMatchObject({ x: 7, y: 87.5, width: 31, height: 31 });
    expect(metrics.leftAlive.segments).toMatchObject({ x: 48, y: 97, width: 366, height: 12, right: 414 });
    expect(metrics.leftAlive.segSegments).toBe(7);
    expect(metrics.leftAlive.segFilled).toBe(3);

    expect(metrics.rightSegments.meter).toMatchObject({ x: 8, y: 89, width: 407, height: 28, right: 415 });
    expect(metrics.rightSegments.icon).toMatchObject({ x: 384, y: 87.5, width: 31, height: 31 });
    expect(metrics.rightSegments.segments).toMatchObject({ x: 8, y: 97, width: 366, height: 12, right: 374 });

    expect(metrics.readyLeft).toMatchObject({ x: 48, y: 93, width: 366, height: 20, right: 414 });
    expect(metrics.readyRight).toMatchObject({ x: 8, y: 93, width: 366, height: 20, right: 374 });

    expect(metrics.deadLeft.agent).toMatchObject({ width: 96, height: 56 });
    expect(metrics.deadLeft.ring).toMatchObject({ x: 19, y: 69, width: 44, height: 44, right: 63 });
    expect(metrics.deadLeft.bottom).toMatchObject({ x: 19, y: 69, width: 384, height: 44, right: 403 });
    expectNear(metrics.deadLeft.credits, { x: 253, y: 80, width: 63, height: 22, right: 316, bottom: 102 });
    expectNear(metrics.deadLeft.kda, { x: 103, y: 80, width: 110, height: 22, right: 213, bottom: 102 });
    expect(metrics.deadLeft.backgroundOpacity).toBe("0.5");
    expect(metrics.deadLeft.ringOpacity).toBe("0.5");
    expect(metrics.deadLeft.ringSegments).toBe(7);
    expect(metrics.deadLeft.ringFilled).toBe(0);
    expect(metrics.deadLeft.deadText).toBe(false);

    expect(metrics.deadRight.agent).toMatchObject({ width: 96, height: 56 });
    expect(metrics.deadRight.ring).toMatchObject({ x: 359, y: 69, width: 44, height: 44, right: 403 });
    expect(metrics.deadRight.bottom).toMatchObject({ x: 19, y: 69, width: 384, height: 44, right: 403 });
    expectNear(metrics.deadRight.credits, { x: 106, y: 80, width: 63, height: 22, right: 169, bottom: 102 });
    expectNear(metrics.deadRight.kda, { x: 209, y: 80, width: 110, height: 22, right: 319, bottom: 102 });
    expect(metrics.deadRight.backgroundOpacity).toBe("0.5");
    expect(metrics.deadRight.ringOpacity).toBe("0.5");
    expect(metrics.deadRight.ringSegments).toBe(7);
    expect(metrics.deadRight.ringFilled).toBe(0);
    expect(metrics.deadRight.deadText).toBe(false);
  });

  test("dead ring keeps empty and filled segments visually distinct", async ({ page }) => {
    await openLive(page);

    const strokes = await page.evaluate(() => {
      const deadCard = document.querySelector<HTMLElement>(".player-card.dead")!;
      const segment = deadCard.querySelector<SVGPathElement>(".ult-ring-segment:not(.filled)")!;
      const empty = getComputedStyle(segment).stroke;
      segment.classList.add("filled");
      const filled = getComputedStyle(segment).stroke;
      segment.classList.remove("filled");
      return { empty, filled };
    });

    expect(strokes.empty).toBe("rgb(35, 43, 54)");
    expect(strokes.filled).toBe("rgb(255, 255, 255)");
  });

  test("F key flips columns and mirrors only the spike arrow about center", async ({ page }) => {
    await openPage(page, "/live?fixture=live", ".live-page");
    await expect(page.locator(".live-cards-left .player-card.side-defense")).toHaveCount(5);
    await expect(page.locator(".live-cards-right .player-card.side-attack")).toHaveCount(5);

    const normalSpike = await page.evaluate(() => {
      const topbar = document.querySelector<HTMLElement>(".topbar")!;
      const spike = document.querySelector<HTMLElement>(".topbar-spike")!;
      const topbarRect = topbar.getBoundingClientRect();
      const spikeRect = spike.getBoundingClientRect();
      return {
        topbarCenter: topbarRect.x + topbarRect.width / 2,
        spikeCenter: spikeRect.x + spikeRect.width / 2,
        transform: getComputedStyle(spike).transform,
      };
    });
    expect(normalSpike.topbarCenter).toBeCloseTo(960, 0);
    expect(normalSpike.spikeCenter - normalSpike.topbarCenter).toBeCloseTo(9.5, 0);

    await page.keyboard.press("f");

    await expect(page.locator(".live-cards-left .player-card.side-attack")).toHaveCount(5);
    await expect(page.locator(".live-cards-right .player-card.side-defense")).toHaveCount(5);
    await expect(page.locator(".player-card.dead")).toHaveCount(2);

    const flippedSpike = await page.evaluate(() => {
      const topbar = document.querySelector<HTMLElement>(".topbar")!;
      const spike = document.querySelector<HTMLElement>(".topbar-spike")!;
      const topbarRect = topbar.getBoundingClientRect();
      const spikeRect = spike.getBoundingClientRect();
      return {
        topbarCenter: topbarRect.x + topbarRect.width / 2,
        spikeCenter: spikeRect.x + spikeRect.width / 2,
        transform: getComputedStyle(spike).transform,
      };
    });
    expect(flippedSpike.topbarCenter).toBeCloseTo(960, 0);
    expect(flippedSpike.spikeCenter - flippedSpike.topbarCenter).toBeCloseTo(-9.5, 0);
    expect(flippedSpike.transform).toMatch(/^matrix\(-1, 0, 0, 1, /);
  });

  test("captures native-size card and scorebar close-ups", async ({ page }, testInfo) => {
    await openLive(page);
    for (const cardCase of CARD_CASES.filter((entry) => entry.path === "/live?fixture=live")) {
      await captureCard(page, cardCase, testInfo);
    }
  });
});
