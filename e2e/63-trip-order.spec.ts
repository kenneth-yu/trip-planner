import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { expect, signInAs, test } from "./fixtures";

const DECEMBER_IS_OVER = Date.now() >= Date.parse("2026-12-16T05:00:00Z");

async function seriousProblems(page: Page): Promise<string[]> {
  const result = await new AxeBuilder({ page }).analyze();
  return result.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => `${v.id}: ${v.help}`);
}

async function addFlight(page: Page, tripUrl: string, flight: { number: string; date: string; from: string; to: string; departs: string; arrives: string }): Promise<void> {
  await page.goto(`${tripUrl}/add`);
  await page.locator("[name=flightNumber]").fill(flight.number);
  await page.locator("[name=date]").fill(flight.date);
  await page.locator("[name=from]").fill(flight.from);
  await page.locator("[name=to]").fill(flight.to);
  await page.locator("[name=departs]").fill(flight.departs);
  await page.locator("[name=arrives]").fill(flight.arrives);
  await page.getByRole("button", { name: "Add flight" }).click();
  await expect(page).toHaveURL(/added=/);
}

test("Your trips lists the December trip before a later trip with dates, and a past trip under Past trips", async ({ page, signIn, browser }) => {
  await signIn("kenny", "/trips/new");
  await page.getByLabel("Trip name").fill("Boston in May");
  await page.getByRole("button", { name: "Create trip" }).click();
  await expect(page).toHaveURL(/\/trips\/[0-9a-f-]{36}/);
  const tripUrl = new URL(page.url()).pathname;
  await addFlight(page, tripUrl, { number: "B6417", date: "2026-05-02", from: "JFK", to: "BOS", departs: "09:00", arrives: "10:20" });
  await addFlight(page, tripUrl, { number: "B6418", date: "2026-05-04", from: "BOS", to: "JFK", departs: "18:00", arrives: "19:25" });

  await page.goto("/");
  const main = page.getByRole("main");
  const december = main.getByRole("listitem").filter({ has: page.getByRole("link", { name: "Asia, December 2026", exact: true }) });
  const tokyo = main.getByRole("listitem").filter({ has: page.getByRole("link", { name: "Tokyo and Kyoto with friends", exact: true }) });
  const lisbon = main.getByRole("listitem").filter({ has: page.getByRole("link", { name: "Lisbon, someday", exact: true }) });
  await expect(december).toContainText(DECEMBER_IS_OVER ? "Dec 1 to 15" : /Dec 1 to 15 · (Now|Tomorrow|In \d+ days)/);
  await expect(tokyo).toContainText(/Mar 7 to 14 · (Tomorrow|In \d+ days)/);
  await expect(lisbon).toContainText("No dates yet");

  const rows = await main.getByRole("listitem").allInnerTexts();
  const index = (name: string) => rows.findIndex((r) => r.startsWith(name));
  expect(index("Tokyo and Kyoto with friends")).toBeLessThan(index("Chicago weekend"));
  expect(index("Chicago weekend")).toBeLessThan(index("Lisbon, someday"));
  if (!DECEMBER_IS_OVER) expect(index("Asia, December 2026")).toBe(0);

  const pastSection = main.locator("section").filter({ has: page.getByRole("heading", { level: 2, name: "Past trips" }) });
  await expect(pastSection.getByRole("listitem").filter({ has: page.getByRole("link", { name: "Boston in May", exact: true }) })).toContainText("May 2 to 4");
  expect(index("Lisbon, someday")).toBeLessThan(index("Boston in May"));
  expect(await seriousProblems(page)).toEqual([]);

  for (const scheme of ["light", "dark"] as const) {
    for (const width of [320, 1280]) {
      const context = await browser.newContext({ colorScheme: scheme, viewport: { width, height: 800 } });
      const sized = await context.newPage();
      await signInAs(sized, "kenny", "/");
      await expect(sized.getByRole("heading", { name: "Past trips" })).toBeVisible();
      expect(await seriousProblems(sized), `${scheme} ${width}`).toEqual([]);
      expect(await sized.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${scheme} ${width} has no sideways scroll`).toBe(true);
      await context.close();
    }
  }
});
