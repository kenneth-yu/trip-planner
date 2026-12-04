import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { LISBON_TRIP } from "./trips";

const DAY_MS = 86400_000;
const dayOffset = (days: number) => new Date(Date.now() + days * DAY_MS).toISOString().slice(0, 10);

async function expectNoSeriousViolations(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations.filter((v) => v.impact === "serious" || v.impact === "critical")).toEqual([]);
}

async function addStay(page: Page, trip: string, stay: { name: string; place?: string; checkIn: string; checkOut: string }): Promise<void> {
  await page.goto(`${trip}/add`);
  await page.getByLabel("Stay", { exact: true }).check();
  await page.getByRole("group", { name: "Is it booked?" }).getByLabel("Yes", { exact: true }).check();
  await page.locator("[name=name]").fill(stay.name);
  await page.locator("[name=place]").fill(stay.place ?? "Hong Kong");
  await page.locator("[name=checkInDate]").fill(stay.checkIn);
  await page.locator("[name=checkOutDate]").fill(stay.checkOut);
  await page.getByRole("button", { name: "Add stay" }).click();
  await expect(page).toHaveURL(/added=/);
}

async function tripWithOverlap(kenny: Page, name: string): Promise<string> {
  await kenny.goto("/trips/new");
  await kenny.getByLabel("Trip name").fill(name);
  await kenny.getByRole("button", { name: "Create trip" }).click();
  await expect(kenny).toHaveURL(/\/trips\/[0-9a-f-]{36}/);
  const trip = new URL(kenny.url()).pathname;
  await addStay(kenny, trip, { name: "Sample Flat Kowloon", checkIn: dayOffset(5), checkOut: dayOffset(8) });
  await addStay(kenny, trip, { name: "Sample Rooms Mong Kok", checkIn: dayOffset(7), checkOut: dayOffset(10) });
  return trip;
}

const deadlinesCountSettled = (page: Page) => page.getByRole("navigation", { name: "Trip", exact: true }).getByRole("link", { name: "Deadlines", exact: true });

async function addShenzhenStayWithNoWayThere(kenny: Page, trip: string): Promise<void> {
  await addStay(kenny, trip, { name: "Sample Hotel Futian", place: "Shenzhen", checkIn: dayOffset(10), checkOut: dayOffset(12) });
}

async function addJacobAsEditor(kenny: Page, jacob: Page, trip: string): Promise<void> {
  await kenny.goto(`${trip}/share`);
  await kenny.getByRole("button", { name: "Jacob Feldman Invite" }).click();
  const link = await kenny.getByLabel("Invite link").inputValue();
  await jacob.goto(link);
  await jacob.getByRole("button", { name: "Join this trip" }).click();
  await expect(jacob).toHaveURL(new RegExp(trip));
  await tapJoinedLineAwaySoLaterTapsLandWhereAimed(jacob);
}

async function tapJoinedLineAwaySoLaterTapsLandWhereAimed(jacob: Page): Promise<void> {
  const joined = jacob.getByRole("status").filter({ hasText: /^You joined as / });
  await expect(joined).toBeVisible();
  const cleared = jacob.waitForResponse((r) => r.request().method() === "POST" && r.ok());
  await joined.click();
  await expect(joined).toHaveCount(0);
  await cleared;
}

async function deleteTrip(kenny: Page, trip: string, name: string): Promise<void> {
  await kenny.goto(`${trip}/settings/delete`);
  await kenny.getByLabel("Type the trip name to confirm").fill(name);
  await kenny.getByRole("button", { name: "Delete trip" }).click();
  await expect(kenny).not.toHaveURL(new RegExp(trip));
}

test("Both are right hides a check for the whole trip, can be undone, and is listed for the other editor, on a trip of its own", async ({ pageSignedInAs }) => {
  const name = "Two flats, both kept";
  const kenny = await pageSignedInAs("kenny", "/");
  const jacob = await pageSignedInAs("jacob", "/");
  const trip = await tripWithOverlap(kenny, name);
  const deadlines = `${trip}/deadlines`;
  try {
    await addJacobAsEditor(kenny, jacob, trip);
    await kenny.goto(deadlines);
    await expect(deadlinesCountSettled(kenny)).toBeVisible();
    await expect(kenny.getByRole("heading", { name: "Deadlines and checks" })).toBeVisible();
    await expect(kenny.getByRole("heading", { name: "Worth a look" })).toBeVisible();

    const overlap = kenny.getByRole("listitem").filter({ hasText: "Two stays overlap" }).first();
    const sentence = (await overlap.getByText(/^Two stays overlap/).first().innerText()).trim();
    const fine = overlap.getByRole("button", { name: /^Both are right: Two stays overlap/ });
    await expect(fine).toBeVisible();
    expect((await fine.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    await fine.click();
    await expect(kenny.getByRole("status").filter({ hasText: "Marked as fine." })).toBeVisible();
    const undo = kenny.getByRole("button", { name: "Undo" }).first();
    await expect(undo).toBeFocused();

    await kenny.goto(deadlines);
    await expect(kenny.getByText(sentence, { exact: true }).filter({ visible: true })).toHaveCount(0);
    const folded = kenny.getByText(/^Marked as fine \(\d+\)$/);
    await expect(folded).toBeVisible();
    await folded.click();
    await expect(kenny.getByText(/^You, [A-Z][a-z]{2} \d{1,2}$/).first()).toBeVisible();
    await expectNoSeriousViolations(kenny);

    await jacob.goto(deadlines);
    await expect(deadlinesCountSettled(jacob)).toBeVisible();
    await expect(jacob.getByText(sentence, { exact: true }).filter({ visible: true })).toHaveCount(0);
    await jacob.getByText(/^Marked as fine \(\d+\)$/).click();
    await expect(jacob.getByText(/^Kenneth, [A-Z][a-z]{2} \d{1,2}$/).first()).toBeVisible();
    const ours = jacob.getByRole("listitem").filter({ has: jacob.getByText(sentence, { exact: true }) });
    await ours.getByRole("button", { name: "Show again" }).click();
    await expect(jacob.getByRole("status").filter({ hasText: "Showing again." })).toBeVisible();
    await jacob.goto(deadlines);
    await expect(jacob.getByText(sentence, { exact: true }).filter({ visible: true }).first()).toBeVisible();
  } finally {
    await deleteTrip(kenny, trip, name);
  }
});

test("a check the trip page grid draws, no way booked to Shenzhen, links to its line on the deadlines page", async ({ pageSignedInAs }) => {
  const name = "Two flats, one link";
  const kenny = await pageSignedInAs("kenny", "/");
  const trip = await tripWithOverlap(kenny, name);
  try {
    await addShenzhenStayWithNoWayThere(kenny, trip);
    await kenny.goto(trip);
    const links = kenny.locator(`a[href*="/deadlines#check-"]`);
    await expect(links.first()).toBeAttached();
    const href = await links.first().getAttribute("href");
    expect(href).toMatch(/\/deadlines#check-[0-9a-f]{16}$/);
    await kenny.goto(href ?? `${trip}/deadlines`);
    const target = kenny.locator(":target");
    await expect(target).toBeVisible();
    expect(await target.evaluate((el) => getComputedStyle(el).boxShadow)).not.toBe("none");
  } finally {
    await deleteTrip(kenny, trip, name);
  }
});

test("an empty trip has no Worth a look and no folded list", async ({ pageSignedInAs }) => {
  const kenny = await pageSignedInAs("kenny", `/trips/${LISBON_TRIP}/deadlines`);
  await expect(kenny.getByRole("heading", { name: "Deadlines and checks" })).toBeVisible();
  await expect(kenny.getByRole("heading", { name: "Worth a look" })).toHaveCount(0);
  await expect(kenny.getByText(/^Marked as fine/)).toHaveCount(0);
});
