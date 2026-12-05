import AxeBuilder from "@axe-core/playwright";
import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { DECEMBER_TRIP } from "./trips";

const CHANGE_DAY = "2026-12-13";
const HALF_PX = 8;
const SUMMARY = "Check out of Airbnb, 528 Nathan Road, fly CX520 to Tokyo, check in at Hotel Resol Ueno.";

async function open(page: Page, width: number): Promise<void> {
  await page.setViewportSize({ width, height: width < 1000 ? 844 : 900 });
  await page.goto(`/trips/${DECEMBER_TRIP}?day=${CHANGE_DAY}`);
  await expect(page.getByRole("main")).toBeVisible();
}

async function box(locator: Locator): Promise<{ x: number; width: number; y: number; height: number }> {
  const b = await locator.boundingBox();
  expect(b).not.toBeNull();
  return b ?? { x: 0, width: 0, y: 0, height: 0 };
}

function changeDay(page: Page): Locator {
  return page.locator("details[open]").filter({ visible: true }).filter({ has: page.getByText("Sun Dec 13", { exact: true }) });
}

async function readsInTravelOrder(page: Page): Promise<void> {
  const day = changeDay(page);
  await expect(day.getByText(SUMMARY, { exact: true })).toBeVisible();
  const rows = await day.locator("ul > li").allInnerTexts();
  const at = (pattern: RegExp) => rows.findIndex((r) => pattern.test(r));
  const checkOut = at(/^Check out of Airbnb, 528 Nathan Road before you leave for the airport\s+Check-out is by 11:00am$/);
  const flight = at(/CX ?520/);
  const checkIn = at(/Check in at Hotel Resol Ueno$/);
  expect(checkOut).toBeGreaterThanOrEqual(0);
  expect(flight).toBeGreaterThan(checkOut);
  expect(checkIn).toBeGreaterThan(flight);
}

async function noSeriousAxe(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => v.id)).toEqual([]);
}

test.describe("WP-58: a change day reads check out, travel, check in", () => {
  test.setTimeout(120_000);

  test("at 1280 the grid hands Hong Kong to Tokyo at the middle of Dec 13, and the day lists check-out, CX520, then check-in", async ({ pageSignedInAs }) => {
    const page = await pageSignedInAs("kenny", `/trips/${DECEMBER_TRIP}`);
    await open(page, 1280);
    const head = await box(page.locator(`a[href="?day=${CHANGE_DAY}"]`).filter({ hasText: /^Sun\s*13$/ }).filter({ visible: true }));
    const middle = head.x + head.width / 2;
    const hongKong = page.getByRole("link", { name: /^Hong Kong\s*, Thu Dec 10 to Sun Dec 13,\s*3 nights, Airbnb, 528 Nathan Road$/ });
    const tokyo = page.getByRole("link", { name: /^Tokyo\s*, Sun Dec 13 to Tue Dec 15,\s*2 nights, Hotel Resol Ueno$/ });
    await expect(hongKong).toBeVisible();
    await expect(hongKong).toHaveAttribute("title", "Hong Kong, Thu Dec 10 to Sun Dec 13, 3 nights, Airbnb, 528 Nathan Road");
    await expect(hongKong).toContainText("3 nights, Airbnb, 528 Nathan Road");
    const hk = await box(hongKong);
    const tk = await box(tokyo);
    expect(Math.abs(hk.x + hk.width - middle)).toBeLessThanOrEqual(HALF_PX);
    expect(Math.abs(tk.x - middle)).toBeLessThanOrEqual(HALF_PX);
    expect(hk.x + hk.width).toBeLessThanOrEqual(tk.x);
    const lastHead = await box(page.locator('a[href="?day=2026-12-15"]').filter({ hasText: /^Tue\s*15$/ }).filter({ visible: true }));
    expect(Math.abs(tk.x + tk.width - (lastHead.x + lastHead.width / 2))).toBeLessThanOrEqual(HALF_PX);
    await readsInTravelOrder(page);
    await noSeriousAxe(page);
  });

  for (const width of [320, 390]) {
    test(`at ${width} the overview splits Dec 13's bar between the two cities, the day reads in travel order, nothing overflows`, async ({ pageSignedInAs }) => {
      const page = await pageSignedInAs("kenny", `/trips/${DECEMBER_TRIP}`);
      await open(page, width);
      const overview = page.getByRole("region", { name: "Trip at a glance" });
      const more = overview.getByRole("button", { name: /^Show all \d+ days$/ });
      if (await more.count()) await more.click();
      const earlier = overview.getByRole("button", { name: /^Show \d+ earlier days?$/ });
      if (await earlier.count()) await earlier.click();
      const halves = (key: string) =>
        overview.locator(`a[href="?day=${key}"] > span[aria-hidden="true"] > span`).evaluateAll((els) => els.map((el) => getComputedStyle(el).backgroundColor));
      const transparent = "rgba(0, 0, 0, 0)";
      const [hkMorning, hkEvening] = await halves("2026-12-12");
      const [morning, evening] = await halves(CHANGE_DAY);
      const [tkMorning] = await halves("2026-12-14");
      expect(hkMorning).toBe(hkEvening);
      expect(morning).toBe(hkEvening);
      expect(evening).toBe(tkMorning);
      expect(morning).not.toBe(evening);
      const [lastMorning, lastEvening] = await halves("2026-12-15");
      expect(lastMorning).toBe(tkMorning);
      expect(lastEvening).toBe(transparent);
      await expect(overview.getByText("Hong Kong until Sun Dec 13", { exact: true })).toBeVisible();
      await readsInTravelOrder(page);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow).toBeLessThanOrEqual(0);
      await noSeriousAxe(page);
    });
  }

  test("dark mode keeps the change day clean for axe at 390", async ({ pageSignedInAs }) => {
    const page = await pageSignedInAs("kenny", `/trips/${DECEMBER_TRIP}`);
    await page.emulateMedia({ colorScheme: "dark" });
    await open(page, 390);
    await readsInTravelOrder(page);
    await noSeriousAxe(page);
  });
});
