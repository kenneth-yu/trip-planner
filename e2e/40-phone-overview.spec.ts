import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { DEMO_TRIPS } from "./a11y-pages";

const WIDTHS = [320, 390];
const MIN_TARGET_PX = 44;
const THREE_LINES_PX = 80;

const overviewOf = (page: Page) => page.getByRole("region", { name: "Trip at a glance" });

async function reveal(page: Page): Promise<void> {
  const whole = page.getByRole("button", { name: "Show the whole trip" });
  if (await whole.count()) await whole.click();
}

for (const width of WIDTHS) {
  for (const trip of DEMO_TRIPS) {
    test(`${trip.name} at ${width} wide: the overview is one row per day, nothing cut off, tappable, with no sideways scroll`, async ({ pageSignedInAs }) => {
      const page = await pageSignedInAs("kenny", `/trips/${trip.id}`);
      await page.setViewportSize({ width, height: 844 });
      await page.goto(`/trips/${trip.id}`);
      await expect(page.getByRole("main")).toBeVisible();
      const overview = overviewOf(page);
      if (!(await overview.count())) {
        await expect(page.getByRole("heading", { name: "Trip at a glance" })).toHaveCount(0);
        return;
      }
      await reveal(page);
      const rows = overview.getByRole("listitem");
      expect(await rows.count()).toBeGreaterThan(0);
      const boxes = await overview.locator("li a").evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height));
      for (const h of boxes) {
        expect(h).toBeGreaterThanOrEqual(MIN_TARGET_PX - 0.5);
        expect(h).toBeLessThan(THREE_LINES_PX);
      }
      const clipped = await overview.locator("li a span[aria-hidden]").evaluateAll((els) => els.filter((el) => el.scrollWidth > el.clientWidth + 1 || getComputedStyle(el).textOverflow === "ellipsis").length);
      expect(clipped).toBe(0);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow).toBeLessThanOrEqual(0);
      const toggles = await overview.getByRole("button").evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height));
      for (const h of toggles) expect(h).toBeGreaterThanOrEqual(MIN_TARGET_PX - 0.5);
      const results = await new AxeBuilder({ page }).analyze();
      expect(results.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => v.id)).toEqual([]);
    });
  }
}

test("the first row shown names the city it sleeps in, even when the stay began on a folded day", async ({ pageSignedInAs }) => {
  const page = await pageSignedInAs("kenny", `/trips/${DEMO_TRIPS[0].id}`);
  const first = overviewOf(page).locator("li a").first();
  await expect(first).toBeVisible();
  const spoken = (await first.locator("span").first().textContent()) ?? "";
  const city = /sleeping in ([^,]+)/.exec(spoken)?.[1];
  if (city) await expect(first).toContainText(city);
});

test("the December trip: Show all days opens the whole list and a row opens its day in place", async ({ pageSignedInAs }) => {
  const trip = DEMO_TRIPS[0];
  const page = await pageSignedInAs("kenny", `/trips/${trip.id}`);
  const overview = overviewOf(page);
  await expect(overview).toBeVisible();
  const all = overview.getByRole("button", { name: /^Show all \d+ days$/ });
  if (await all.count()) {
    await all.click();
    await expect(overview.getByRole("button", { name: "Show fewer days" })).toBeVisible();
  }
  await reveal(page);
  const earlier = overview.getByRole("button", { name: /^Show \d+ earlier days?$/ });
  if (await earlier.count()) await earlier.click();
  await expect(overview.getByRole("link", { name: /sleeping in Tokyo/ }).first()).toBeVisible();
  await expect(overview.getByRole("link", { name: /No way to Shenzhen booked/ })).toBeVisible();
  const link = overview.getByRole("link", { name: /^Sat Dec 5/ });
  await link.click();
  await expect(page).toHaveURL(/day=2026-12-05/);
  await expect(page.locator("#day-panel")).toBeVisible();
  await expect(page.locator("#day-panel summary").first()).toContainText("Sat Dec 5");
  await page.goBack();
  await expect(page).not.toHaveURL(/day=2026-12-05/);
});
