import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { addPlan, DECEMBER_TRIP } from "./trips";

test.setTimeout(180_000);

const DEADLINES = `/trips/${DECEMBER_TRIP}/deadlines`;

async function expectNoSeriousViolations(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations.filter((v) => v.impact === "serious" || v.impact === "critical")).toEqual([]);
}

const row = (page: Page, text: string | RegExp) => page.getByRole("listitem").filter({ hasText: text }).first();

test("every check in Worth a look has a fix and a worded dismiss, none says This is fine, and the targets are 44 px", async ({ pageSignedInAs }) => {
  const kenny = await pageSignedInAs("kenny", DEADLINES);
  await expect(kenny.getByRole("heading", { name: "Worth a look" })).toBeVisible();
  const checks = kenny.locator("li[id^=check-]");
  const count = await checks.count();
  expect(count).toBeGreaterThan(0);
  for (let i = 0; i < count; i++) {
    const check = checks.nth(i);
    const controls = check.locator("a, button").filter({ hasNotText: /^Undo$/ });
    expect(await controls.count()).toBeGreaterThanOrEqual(2);
    for (let j = 0; j < (await controls.count()); j++) expect((await controls.nth(j).boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  }
  await expect(kenny.getByText("This is fine")).toHaveCount(0);
  await expect(kenny.getByRole("button", { name: /^Both are right/ }).first()).toBeVisible();
  await expectNoSeriousViolations(kenny);
});

test("Delete on overlapping stays says what it deleted and Undo brings it back", async ({ pageSignedInAs }) => {
  const kenny = await pageSignedInAs("kenny", DEADLINES);
  const found = row(kenny, /^Two stays overlap Dec 10 to 13/);
  await expect(found.getByText("Is one a duplicate?")).toBeVisible();
  const overlap = kenny.locator(`#${await found.getAttribute("id")}`);
  const del = overlap.getByRole("button", { name: /^Delete / }).first();
  const label = (await del.innerText()).replace(/^Delete /, "");
  await del.click();
  const status = overlap.getByRole("status").filter({ hasText: /^Deleted / });
  await expect(status).toBeVisible();
  expect((await status.innerText()).startsWith("Deleted ")).toBe(true);
  const undo = overlap.getByRole("button", { name: "Undo" });
  await expect(undo).toBeFocused();
  await undo.click();
  await expect(overlap.getByRole("status").filter({ hasText: / is back\.$/ })).toBeVisible();
  await kenny.goto(DEADLINES);
  await expect(row(kenny, /^Two stays overlap Dec 10 to 13/)).toBeVisible();
  await kenny.goto(`/trips/${DECEMBER_TRIP}/activity`);
  await expect(kenny.getByText(new RegExp(label.slice(0, 12))).first()).toBeVisible();
});

test("Add a train or bus on the way to Shenzhen opens Add transfer from Hong Kong to Shenzhen on that date", async ({ pageSignedInAs }) => {
  const kenny = await pageSignedInAs("kenny", DEADLINES);
  const way = row(kenny, /^Nothing booked to get from Hong Kong to Shenzhen/);
  await expect(way.getByText("How are you getting to Shenzhen?")).toBeVisible();
  await expect(way.getByRole("link", { name: /^Add a flight/ })).toBeVisible();
  await way.getByRole("link", { name: /^Add a train or bus/ }).click();
  await expect(kenny).toHaveURL(/\/add\?type=transfer/);
  await expect(kenny.getByLabel("Transfer", { exact: true })).toBeChecked();
  await expect(kenny.locator("[name=from]")).toHaveValue("Hong Kong");
  await expect(kenny.locator("[name=to]")).toHaveValue("Shenzhen");
  await expect(kenny.locator("[name=date]")).toHaveValue("2026-12-06");
});

test("Add a stay on the Dec 6 night opens Add with Stay, the city and Dec 6 to 7 filled", async ({ pageSignedInAs }) => {
  const kenny = await pageSignedInAs("kenny", `/trips/${DECEMBER_TRIP}?day=2026-12-06`);
  await kenny.locator("main a[href*=\"/items/\"]").filter({ hasText: /Mumian Hotel/, visible: true }).first().click();
  await kenny.getByRole("button", { name: "Delete" }).click();
  await kenny.getByRole("button", { name: "Delete" }).click();
  await expect(kenny).toHaveURL(new RegExp(`/trips/${DECEMBER_TRIP}\\?day=`));
  try {
    await kenny.goto(DEADLINES);
    const night = row(kenny, /^Nowhere booked for the night of Dec 6/);
    await expect(night).toBeVisible();
    const city = /in (.+)\.$/.exec((await night.getByText(/^Nowhere booked/).innerText()).trim())?.[1] ?? "";
    expect(city).not.toBe("");
    await night.getByRole("link", { name: /^Add a stay/ }).click();
    await expect(kenny).toHaveURL(/\/add\?type=stay/);
    await expect(kenny.getByLabel("Stay", { exact: true })).toBeChecked();
    await expect(kenny.locator("[name=place]")).toHaveValue(city);
    await expect(kenny.locator("[name=checkInDate]")).toHaveValue("2026-12-06");
    await expect(kenny.locator("[name=checkOutDate]")).toHaveValue("2026-12-07");
  } finally {
    await kenny.goto(`/trips/${DECEMBER_TRIP}/activity`);
    await kenny.getByRole("button", { name: "Undo: You deleted Mumian Hotel Luohu" }).first().click();
    await expect(kenny.getByRole("main").getByRole("status")).toContainText("Mumian Hotel Luohu is back on");
  }
});

const WIDE_SCREEN_TRIP = "Tokyo by two airports, panel check";
const daysFromToday = (days: number) => new Date(Date.now() + days * 86400_000).toISOString().slice(0, 10);

async function addFlight(page: Page, trip: string, flight: { number: string; date: string; from: string; to: string; departs: string; arrives: string }): Promise<void> {
  await page.goto(`${trip}/add`);
  await page.locator("[name=flightNumber]").fill(flight.number);
  await page.locator("[name=date]").fill(flight.date);
  await page.locator("[name=from]").fill(flight.from);
  await page.locator("[name=to]").fill(flight.to);
  await page.locator("[name=departs]").fill(flight.departs);
  await page.locator("[name=arrives]").fill(flight.arrives);
  await page.getByRole("button", { name: "Add flight" }).click();
  await expect(page).toHaveURL(/added=/);
}

test("on a wide screen the trip page panel has the buttons, not only links", async ({ pageSignedInAs }) => {
  const kenny = await pageSignedInAs("kenny", "/trips/new");
  await kenny.getByLabel("Trip name").fill(WIDE_SCREEN_TRIP);
  await kenny.getByRole("button", { name: "Create trip" }).click();
  await expect(kenny).toHaveURL(/\/trips\/[0-9a-f-]{36}/);
  const trip = new URL(kenny.url()).pathname;
  try {
    await addFlight(kenny, trip, { number: "JL5", date: daysFromToday(3), from: "JFK", to: "HND", departs: "13:25", arrives: "16:55" });
    await addFlight(kenny, trip, { number: "NH10", date: daysFromToday(7), from: "NRT", to: "JFK", departs: "11:05", arrives: "10:20" });
    await kenny.goto(trip);
    await kenny.setViewportSize({ width: 1280, height: 900 });
    const panel = kenny.locator("section").filter({ has: kenny.getByRole("heading", { name: "Worth a look" }) }).filter({ visible: true }).first();
    await expect(panel).toBeVisible();
    await expect(panel.getByRole("button", { name: /^Both are right|^Already sorted|^That's planned|^I told them|^I have somewhere|^That's right|^I'll make it/ }).first()).toBeVisible();
    await expect(panel.getByRole("link", { name: /^Add |^Edit |^Delete |^Change |^Move |^Fix / }).first()).toBeVisible();
    await expectNoSeriousViolations(kenny);
  } finally {
    await kenny.goto(`${trip}/settings/delete`);
    await kenny.getByLabel("Type the trip name to confirm").fill(WIDE_SCREEN_TRIP);
    await kenny.getByRole("button", { name: "Delete trip" }).click();
    await expect(kenny).not.toHaveURL(new RegExp(trip));
  }
});

const FOCUS_TRIP = "Tokyo ramen after landing, focus check";

test("Edit opens with the field that needs attention focused", async ({ pageSignedInAs }) => {
  const kenny = await pageSignedInAs("kenny", "/trips/new");
  await kenny.getByLabel("Trip name").fill(FOCUS_TRIP);
  await kenny.getByRole("button", { name: "Create trip" }).click();
  await expect(kenny).toHaveURL(/\/trips\/[0-9a-f-]{36}/);
  const trip = new URL(kenny.url()).pathname;
  try {
    await addFlight(kenny, trip, { number: "JL5", date: daysFromToday(3), from: "JFK", to: "HND", departs: "13:25", arrives: "16:55" });
    await addPlan(kenny, trip.replace("/trips/", ""), { title: "Ramen at Ichiran", date: daysFromToday(4), starts: "17:30", ends: "18:30" });
    await kenny.goto(`${trip}/deadlines`);
    await row(kenny, /^You land at 4:55pm/).getByRole("link", { name: /^Move Ramen at Ichiran later/ }).click();
    await expect(kenny).toHaveURL(/\/edit\?focus=start/);
    await expect(kenny.locator("[name=starts]")).toBeFocused();
  } finally {
    await kenny.goto(`${trip}/settings/delete`);
    await kenny.getByLabel("Type the trip name to confirm").fill(FOCUS_TRIP);
    await kenny.getByRole("button", { name: "Delete trip" }).click();
    await expect(kenny).not.toHaveURL(new RegExp(trip));
  }
});

const deadlinesSeen = (page: Page) => page.getByRole("navigation", { name: "Trip", exact: true }).getByRole("link", { name: "Deadlines", exact: true });

test("a fix for a check that changed since changes nothing and says so", async ({ pageSignedInAs }) => {
  const first = await pageSignedInAs("kenny", DEADLINES);
  const second = await pageSignedInAs("kenny", DEADLINES);
  await expect(deadlinesSeen(first)).toBeVisible();
  await expect(deadlinesSeen(second)).toBeVisible();
  const overlapOn = (page: Page) => row(page, /^Two stays overlap Dec 10 to 13/);
  await expect(overlapOn(first)).toBeVisible();
  await expect(overlapOn(second)).toBeVisible();
  await overlapOn(first).getByRole("button", { name: /^Both are right/ }).click();
  await expect(first.getByRole("status").filter({ hasText: "Marked as fine." })).toBeVisible();
  await overlapOn(second).getByRole("button", { name: /^Delete / }).first().click();
  await expect(second.getByRole("alert").filter({ hasText: "That changed since. Nothing was done." })).toBeVisible();
  await second.goto(`/trips/${DECEMBER_TRIP}?day=2026-12-10`);
  await expect(second.getByText(/Stay at Total/).filter({ visible: true }).first()).toBeVisible();
  await expect(second.getByText(/Cordis, 555 Shanghai Street/).filter({ visible: true }).first()).toBeVisible();
});
