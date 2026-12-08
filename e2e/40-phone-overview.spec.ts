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
      const page = await pageSignedInAs(trip.owner, `/trips/${trip.id}`);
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

function newYorkDate(daysFromToday: number): string {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
  return new Date(Date.parse(`${today}T00:00:00Z`) + daysFromToday * 86_400_000).toISOString().slice(0, 10);
}

async function addFlight(page: Page, tripUrl: string, flight: { number: string; date: string; from: string; to: string; departs: string; arrives: string }): Promise<void> {
  await page.goto(`${tripUrl}/add`);
  await page.getByLabel("Flight", { exact: true }).check();
  await page.locator("[name=flightNumber]").fill(flight.number);
  await page.locator("[name=date]").fill(flight.date);
  await page.locator("[name=from]").fill(flight.from);
  await page.locator("[name=to]").fill(flight.to);
  await page.locator("[name=departs]").fill(flight.departs);
  await page.locator("[name=arrives]").fill(flight.arrives);
  await page.getByRole("button", { name: "Add flight" }).click();
  await expect(page).toHaveURL(/added=/);
}

async function addStay(page: Page, tripUrl: string, stay: { name: string; checkIn: string; checkOut: string }): Promise<void> {
  await page.goto(`${tripUrl}/add`);
  await page.getByLabel("Stay", { exact: true }).check();
  await page.getByRole("group", { name: "Is it booked?" }).getByLabel("Yes", { exact: true }).check();
  await page.locator("[name=name]").fill(stay.name);
  await page.locator("[name=place]").fill("Hong Kong");
  await page.locator("[name=checkInDate]").fill(stay.checkIn);
  await page.locator("[name=checkOutDate]").fill(stay.checkOut);
  await page.getByRole("button", { name: "Add stay" }).click();
  await expect(page).toHaveURL(/added=/);
}

const FOLDED_TRIP = "Hong Kong, stay began days ago";

test("the first row shown names the city it sleeps in, even when the stay began on a folded day", async ({ pageSignedInAs }) => {
  const page = await pageSignedInAs("kenny", "/trips/new");
  await page.getByLabel("Trip name").fill(FOLDED_TRIP);
  await page.getByRole("button", { name: "Create trip" }).click();
  await expect(page).toHaveURL(/\/trips\/[0-9a-f-]{36}/);
  const trip = new URL(page.url()).pathname;
  try {
    await addFlight(page, trip, { number: "CX816", date: newYorkDate(-4), from: "JFK", to: "HKG", departs: "09:00", arrives: "14:00" });
    await addStay(page, trip, { name: "Harbour Rooms", checkIn: newYorkDate(-3), checkOut: newYorkDate(3) });
    await addFlight(page, trip, { number: "CX846", date: newYorkDate(3), from: "HKG", to: "JFK", departs: "16:00", arrives: "18:30" });
    await page.goto(trip);
    await expect(overviewOf(page).getByRole("button", { name: /^Show \d+ earlier days?$/ })).toBeVisible();
    const first = overviewOf(page).locator("li a").first();
    await expect(first).toBeVisible();
    await expect(first).toHaveAccessibleName(/, today, sleeping in Hong Kong/);
    await expect(first).toContainText("Hong Kong");
  } finally {
    await page.goto(`${trip}/settings/delete`);
    await page.getByLabel("Type the trip name to confirm").fill(FOLDED_TRIP);
    await page.getByRole("button", { name: "Delete trip" }).click();
    await expect(page).not.toHaveURL(new RegExp(trip));
  }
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
