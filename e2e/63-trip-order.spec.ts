import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { expect, signInAs, test } from "./fixtures";

function newYorkDate(daysFromToday: number): string {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
  const ms = Date.parse(`${today}T00:00:00Z`) + daysFromToday * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}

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

async function createTrip(page: Page, name: string): Promise<string> {
  await page.goto("/trips/new");
  await page.getByLabel("Trip name").fill(name);
  await page.getByRole("button", { name: "Create trip" }).click();
  await expect(page).toHaveURL(/\/trips\/[0-9a-f-]{36}/);
  return new URL(page.url()).pathname;
}

test("Your trips lists a current trip, then upcoming trips by start, then one with no dates, and a past trip under Past trips", async ({ page, signIn, browser }) => {
  const tag = Date.now().toString(36);
  const names = { now: `Boston now ${tag}`, soon: `Boston soon ${tag}`, later: `Boston later ${tag}`, undated: `Boston someday ${tag}`, past: `Boston in May ${tag}` };
  await signIn("kenny", "/");
  const later = await createTrip(page, names.later);
  await addFlight(page, later, { number: "B6421", date: newYorkDate(20), from: "JFK", to: "BOS", departs: "09:00", arrives: "10:20" });
  await createTrip(page, names.undated);
  const past = await createTrip(page, names.past);
  await addFlight(page, past, { number: "B6417", date: "2026-05-02", from: "JFK", to: "BOS", departs: "09:00", arrives: "10:20" });
  await addFlight(page, past, { number: "B6418", date: "2026-05-04", from: "BOS", to: "JFK", departs: "18:00", arrives: "19:25" });
  const soon = await createTrip(page, names.soon);
  await addFlight(page, soon, { number: "B6419", date: newYorkDate(10), from: "JFK", to: "BOS", departs: "09:00", arrives: "10:20" });
  const now = await createTrip(page, names.now);
  await addFlight(page, now, { number: "B6415", date: newYorkDate(0), from: "JFK", to: "BOS", departs: "09:00", arrives: "10:20" });
  await addFlight(page, now, { number: "B6416", date: newYorkDate(2), from: "BOS", to: "JFK", departs: "18:00", arrives: "19:25" });

  await page.goto("/");
  const main = page.getByRole("main");
  const row = (name: string) => main.getByRole("listitem").filter({ has: page.getByRole("link", { name, exact: true }) });
  await expect(row(names.now)).toContainText(/[A-Z][a-z]{2} \d+ to ([A-Z][a-z]{2} )?\d+ · Now/);
  await expect(row(names.soon)).toContainText(/[A-Z][a-z]{2} \d+ to \d+ · In 10 days/);
  await expect(row(names.later)).toContainText(/[A-Z][a-z]{2} \d+ to \d+ · In 20 days/);
  await expect(row(names.undated)).toContainText("No dates yet");

  const rows = await main.getByRole("listitem").allInnerTexts();
  const index = (name: string) => rows.findIndex((r) => r.startsWith(name));
  for (const name of Object.values(names)) expect(index(name), name).toBeGreaterThanOrEqual(0);
  expect(index(names.now)).toBeLessThan(index(names.soon));
  expect(index(names.soon)).toBeLessThan(index(names.later));
  expect(index(names.later)).toBeLessThan(index(names.undated));
  expect(index(names.undated)).toBeLessThan(index(names.past));

  const pastSection = main.locator("section").filter({ has: page.getByRole("heading", { level: 2, name: "Past trips" }) });
  await expect(pastSection.getByRole("listitem").filter({ has: page.getByRole("link", { name: names.past, exact: true }) })).toContainText("May 2 to 4");
  await expect(pastSection.getByRole("link", { name: names.now, exact: true })).toHaveCount(0);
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
