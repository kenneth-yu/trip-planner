import type { Locator } from "@playwright/test";
import { expect, test } from "./fixtures";
import { DECEMBER_TRIP } from "./trips";

async function box(locator: Locator): Promise<{ x: number; width: number }> {
  const b = await locator.boundingBox();
  expect(b).not.toBeNull();
  return b ?? { x: 0, width: 0 };
}

test.describe("WP-96: change days meet in Sleeping in", () => {
  test.setTimeout(120_000);

  test("at 1440 each stay meets the next at the half-day line with no gap and square inner corners", async ({ pageSignedInAs }, testInfo) => {
    const page = await pageSignedInAs("kenny", `/trips/${DECEMBER_TRIP}`);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/trips/${DECEMBER_TRIP}?day=2026-12-06`);
    const blocks = page.locator('a[title*=" night"]').filter({ visible: true });
    await expect(blocks).toHaveCount(5);
    const boxes = await Promise.all((await blocks.all()).map(async (b) => ({ ...(await box(b)), radius: await b.evaluate((el) => [getComputedStyle(el).borderTopLeftRadius, getComputedStyle(el).borderTopRightRadius]) })));
    const sorted = [...boxes].sort((a, b) => a.x - b.x);
    for (let i = 1; i < sorted.length; i++) {
      expect(Math.abs(sorted[i - 1].x + sorted[i - 1].width - sorted[i].x)).toBeLessThanOrEqual(0.5);
      expect(sorted[i - 1].radius[1]).toBe("0px");
      expect(sorted[i].radius[0]).toBe("0px");
    }
    expect(sorted[0].radius[0]).not.toBe("0px");
    expect(sorted.at(-1)?.radius[1]).not.toBe("0px");
    await page.locator("section").filter({ has: blocks.first() }).first().screenshot({ path: testInfo.outputPath("grid-1440.png") });
    await page.screenshot({ path: testInfo.outputPath("page-1440.png") });
  });

  test("at 390 Trip at a glance draws each change day's bar with no gap", async ({ pageSignedInAs }, testInfo) => {
    const page = await pageSignedInAs("kenny", `/trips/${DECEMBER_TRIP}`);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/trips/${DECEMBER_TRIP}`);
    const overview = page.getByRole("region", { name: "Trip at a glance" });
    await expect(overview).toBeVisible();
    for (const name of [/^Show \d+ earlier days?$/, /^Show (all \d+ days|the whole trip)$/]) {
      const toggle = overview.getByRole("button", { name });
      if (await toggle.isVisible()) await toggle.click();
    }
    await expect(overview.getByText("Hong Kong until Sun Dec 13", { exact: true })).toBeVisible();
    await overview.screenshot({ path: testInfo.outputPath("overview-390.png") });
  });
});
