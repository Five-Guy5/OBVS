import { expect, test } from "@playwright/test";

import { PAGE_CASES } from "./cases.js";
import {
  assertCounts,
  assertImagesLoaded,
  assertNoOverflow,
  assertTexts,
  capturePage,
  openPage,
  waitForSteady,
  watchErrors,
} from "./helpers.js";

for (const pageCase of PAGE_CASES) {
  test(`${pageCase.id}: ${pageCase.title}`, async ({ page }, testInfo) => {
    const errors = watchErrors(page);

    await openPage(page, pageCase.path, pageCase.ready);
    await waitForSteady(page, pageCase.root);

    const root = pageCase.root ?? "body";
    await assertNoOverflow(page);
    await assertImagesLoaded(page, root);
    if (pageCase.counts !== undefined) {
      await assertCounts(page, root, pageCase.counts);
    }
    await assertTexts(page, root, pageCase.texts);

    await capturePage(page, pageCase, testInfo);

    expect(errors, `Console/page errors on ${pageCase.path}`).toEqual([]);
  });
}

test("leaderboard ult rings reflect the snapshot points", async ({ page }) => {
  await openPage(page, "/leaderboard?fixture=leaderboard", ".leaderboard-page");
  const first = page.locator(".lb-row").first();
  await expect(first.locator(".ult-ring-segment")).toHaveCount(7);
  await expect(first.locator(".ult-ring-segment.filled")).toHaveCount(3);
});

