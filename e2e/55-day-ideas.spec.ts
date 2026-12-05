import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { DECEMBER_TRIP } from "./trips";

async function seriousViolations(page: Page) {
  const results = await new AxeBuilder({ page }).analyze();
  return results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
}

async function addFlight(page: Page, tripUrl: string, flight: { number: string; date: string; from: string; to: string; departs: string; arrives: string }) {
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

async function ownTripIn2029(page: Page): Promise<string> {
  await page.goto("/trips/new");
  await page.getByLabel("Trip name").fill("Tokyo and Hong Kong in March");
  await page.getByRole("button", { name: "Create trip" }).click();
  await expect(page).toHaveURL(/\/trips\/[0-9a-f-]{36}/);
  const tripUrl = new URL(page.url()).pathname;
  await addFlight(page, tripUrl, { number: "JL5", date: "2029-03-01", from: "JFK", to: "HND", departs: "13:00", arrives: "16:30" });
  await addFlight(page, tripUrl, { number: "CX509", date: "2029-03-05", from: "NRT", to: "HKG", departs: "10:00", arrives: "14:00" });
  await addFlight(page, tripUrl, { number: "CX840", date: "2029-03-09", from: "HKG", to: "JFK", departs: "16:00", arrives: "18:30" });
  return tripUrl;
}

async function addIdea(page: Page, tripUrl: string, what: string, where: string) {
  await page.goto(`${tripUrl}/ideas`);
  await page.getByRole("button", { name: "Add an idea" }).click();
  await page.getByLabel("What").fill(what);
  await page.getByLabel("Where").fill(where);
  await page.getByRole("button", { name: "Add idea" }).click();
  await expect(page.getByRole("listitem").filter({ hasText: what })).toBeVisible();
}

async function noOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
}

const visible = (page: Page, text: string | RegExp) => page.getByText(text).filter({ visible: true }).first();

for (const width of [390, 1280]) {
  test(`at ${width} px a Tokyo idea shows under each Tokyo day, and on the travel day with the Hong Kong ones`, async ({ pageSignedInAs }) => {
    const kenny = await pageSignedInAs("kenny", "/");
    await kenny.setViewportSize({ width, height: 900 });
    const trip = await ownTripIn2029(kenny);
    await addIdea(kenny, trip, "Tsukiji breakfast", "Tokyo");
    await addIdea(kenny, trip, "Victoria Peak at night", "Hong Kong");
    await addIdea(kenny, trip, "Dim sum lunch", "hong kong");
    for (const key of ["2029-03-03", "2029-03-04"]) {
      await kenny.goto(`${trip}?day=${key}`);
      await expect(kenny.getByRole("heading", { name: "Ideas for Tokyo" }).filter({ visible: true })).toBeVisible();
      await expect(kenny.getByRole("link", { name: "Tsukiji breakfast", exact: true }).filter({ visible: true })).toBeVisible();
      await expect(kenny.getByRole("link", { name: "Victoria Peak at night", exact: true })).toHaveCount(0);
    }
    await kenny.goto(`${trip}?day=2029-03-05`);
    await expect(kenny.getByRole("heading", { name: "Ideas for Tokyo" }).filter({ visible: true })).toBeVisible();
    await expect(kenny.getByRole("heading", { name: "Ideas for Hong Kong" }).filter({ visible: true })).toBeVisible();
    await expect(kenny.getByRole("link", { name: "Tsukiji breakfast", exact: true }).filter({ visible: true })).toBeVisible();
    await expect(kenny.getByRole("link", { name: "Victoria Peak at night", exact: true }).filter({ visible: true })).toBeVisible();
    await expect(kenny.getByRole("link", { name: "Dim sum lunch", exact: true }).filter({ visible: true })).toBeVisible();
    expect(await seriousViolations(kenny)).toEqual([]);
    const title = await kenny.getByRole("link", { name: "Tsukiji breakfast", exact: true }).filter({ visible: true }).boundingBox();
    expect(title?.height).toBeGreaterThanOrEqual(44);
    const add = await visible(kenny, "Add to Mar 5").boundingBox();
    expect(add?.height).toBeGreaterThanOrEqual(44);
    await noOverflow(kenny);
  });
}

test("at 320 px the ideas and the open form do not overflow, in light and dark", async ({ pageSignedInAs }) => {
  const kenny = await pageSignedInAs("kenny", "/");
  const trip = await ownTripIn2029(kenny);
  await addIdea(kenny, trip, "Tsukiji breakfast", "Tokyo");
  await kenny.goto(`${trip}?day=2029-03-03`);
  await kenny.setViewportSize({ width: 320, height: 700 });
  await visible(kenny, "Add to Mar 3").click();
  await expect(kenny.getByLabel("Starts").filter({ visible: true })).toBeVisible();
  await noOverflow(kenny);
  expect(await seriousViolations(kenny)).toEqual([]);
  await kenny.emulateMedia({ colorScheme: "dark" });
  await expect(kenny.getByLabel("Starts").filter({ visible: true })).toBeVisible();
  expect(await seriousViolations(kenny)).toEqual([]);
});

test("under a day, Add to the date skips choosing the day, takes a suggested time and leaves the list; a travel day says why it suggests none", async ({ pageSignedInAs }) => {
  const kenny = await pageSignedInAs("kenny", "/");
  const trip = await ownTripIn2029(kenny);
  await addIdea(kenny, trip, "Tsukiji breakfast", "Tokyo");

  await kenny.goto(`${trip}?day=2029-03-05`);
  await visible(kenny, "Add to Mar 5").click();
  await expect(visible(kenny, "You're travelling this day, so there are no times to suggest. Pick a time.")).toBeVisible();
  await expect(kenny.getByText(/Nothing free for two hours/)).toHaveCount(0);

  await kenny.goto(`${trip}?day=2029-03-03`);
  await visible(kenny, "Add to Mar 3").click();
  await expect(kenny.getByText("Which day").filter({ visible: true })).toHaveCount(0);
  await expect(visible(kenny, "Free time on Sat Mar 3")).toBeVisible();
  const suggestion = kenny.getByRole("button", { name: "From 9:00am, free all day" }).filter({ visible: true });
  await suggestion.click();
  await expect(suggestion).toHaveAttribute("aria-pressed", "true");
  await expect(kenny.getByLabel("Starts").filter({ visible: true })).toHaveValue("09:00");
  await kenny.getByRole("button", { name: "Add", exact: true }).filter({ visible: true }).click();
  const status = kenny.getByRole("status").filter({ hasText: /^Added Tsukiji breakfast to Sat Mar 3, 9:00am\./ }).filter({ visible: true });
  await expect(status).toBeVisible();
  await expect(status.getByRole("link", { name: "See the day" })).toHaveAttribute("href", `${trip}?day=2029-03-03`);
  await expect(kenny.getByRole("link", { name: "Tsukiji breakfast", exact: true })).toHaveCount(0);
  await expect(kenny.getByRole("link", { name: /Tsukiji breakfast/ }).filter({ visible: true }).first()).toBeVisible();
  expect(kenny.url()).not.toContain("Tsukiji");
  expect(await seriousViolations(kenny)).toEqual([]);
});

test("on the Ideas tab Add to a day is visible, offers the city's days and Other day, then that day's times, and a pinned date comes chosen", async ({ pageSignedInAs }) => {
  const kenny = await pageSignedInAs("kenny", "/");
  const trip = await ownTripIn2029(kenny);
  await addIdea(kenny, trip, "Victoria Peak at night", "Hong Kong");
  await kenny.getByRole("button", { name: "Add an idea" }).click();
  await expect(kenny.getByRole("combobox", { name: "Where" })).toHaveValue("Hong Kong");
  await kenny.getByRole("combobox", { name: "Where" }).fill("Anywhere");
  await kenny.getByLabel("What").fill("Try the local beer");
  await kenny.getByRole("button", { name: "Add idea" }).click();
  await kenny.getByRole("button", { name: "Add to a day for Try the local beer" }).click();
  await expect(kenny.getByRole("button", { name: "Other day" })).toBeVisible();
  await expect(kenny.getByRole("button", { name: /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun) Mar \d+$/ })).toHaveCount(0);
  await kenny.getByRole("button", { name: "Add to a day for Try the local beer" }).click();

  const add = kenny.getByRole("button", { name: "Add to a day for Victoria Peak at night" });
  await add.click();
  expect((await add.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  await expect(kenny.getByRole("button", { name: "Mon Mar 5", exact: true })).toBeVisible();
  await kenny.getByRole("button", { name: "Wed Mar 7", exact: true }).click();
  await expect(kenny.getByText("Free time on Wed Mar 7")).toBeVisible();
  await kenny.getByRole("button", { name: "From 9:00am, free all day" }).click();
  await kenny.getByRole("button", { name: "Add", exact: true }).click();
  const status = kenny.getByRole("status").filter({ hasText: /^Added Victoria Peak at night to Wed Mar 7, 9:00am\./ });
  await expect(status).toBeVisible();
  await status.getByRole("link", { name: "See the day" }).click();
  await expect(kenny).toHaveURL(new RegExp(`${trip}\\?day=2029-03-07$`));
  await expect(kenny.getByRole("link", { name: /Victoria Peak at night/ }).filter({ visible: true }).first()).toBeVisible();

  await kenny.goto(`${trip}/ideas`);
  await kenny.getByRole("button", { name: "Add an idea" }).click();
  await kenny.getByLabel("What").fill("Dated spa");
  await kenny.getByLabel("Where").fill("Hong Kong");
  await kenny.getByLabel("Date").fill("2029-03-06");
  await kenny.getByLabel("Time").fill("14:00");
  await kenny.getByRole("button", { name: "Add idea" }).click();
  await kenny.getByRole("button", { name: "Add to a day for Dated spa" }).click();
  await expect(kenny.getByRole("button", { name: "Tue Mar 6", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(kenny.getByLabel("Starts")).toHaveValue("14:00");
});

test("a viewer sees the ideas under a day with no button, past days offer no Add, and nothing is left behind", async ({ pageSignedInAs }) => {
  const kenny = await pageSignedInAs("kenny", `/trips/${DECEMBER_TRIP}/share`);
  const jacobRow = kenny.getByRole("listitem").filter({ hasText: "Jacob" });
  await jacobRow.getByRole("button", { name: "Change role" }).click();
  await jacobRow.getByLabel("Role").selectOption("viewer");
  await jacobRow.getByRole("button", { name: "Save" }).click();
  await expect(kenny.getByRole("listitem").filter({ hasText: "Jacob" })).toContainText("Viewer");
  try {
    await addIdea(kenny, `/trips/${DECEMBER_TRIP}`, "Ramen counter", "Tokyo");
    await kenny.getByRole("button", { name: "Add to a day for Ramen counter" }).click();
    await expect(kenny.getByRole("button", { name: "Other day" })).toBeVisible();
    await expect(kenny.getByRole("button", { name: "Wed Dec 2", exact: true })).toHaveCount(0);
    await kenny.goto(`/trips/${DECEMBER_TRIP}?day=2026-12-02`);
    await expect(kenny.getByRole("link", { name: "Ramen counter", exact: true }).filter({ visible: true })).toBeVisible();
    await expect(kenny.getByText(/^Add to /)).toHaveCount(0);

    const jacob = await pageSignedInAs("jacob", `/trips/${DECEMBER_TRIP}?day=2026-12-02`);
    await expect(jacob.getByRole("heading", { name: "Ideas for Tokyo" }).filter({ visible: true })).toBeVisible();
    await expect(jacob.getByRole("link", { name: "Ramen counter", exact: true }).filter({ visible: true })).toBeVisible();
    await expect(jacob.getByText(/^Add to /)).toHaveCount(0);
    await jacob.goto(`/trips/${DECEMBER_TRIP}/ideas`);
    await expect(jacob.getByText("Ramen counter")).toBeVisible();
    await expect(jacob.getByRole("button", { name: /Add to a day/ })).toHaveCount(0);
  } finally {
    await kenny.goto(`/trips/${DECEMBER_TRIP}/share`);
    const row = kenny.getByRole("listitem").filter({ hasText: "Jacob" });
    await row.getByRole("button", { name: "Change role" }).click();
    await row.getByLabel("Role").selectOption("editor");
    await row.getByRole("button", { name: "Save" }).click();
    await expect(kenny.getByRole("listitem").filter({ hasText: "Jacob" })).toContainText("Editor");
    await kenny.goto(`/trips/${DECEMBER_TRIP}/ideas`);
    await kenny.getByRole("button", { name: "More for Ramen counter" }).click();
    await kenny.getByRole("button", { name: "Delete" }).click();
    await expect(kenny.getByRole("status").filter({ hasText: "Deleted Ramen counter." })).toBeVisible();
  }
});
