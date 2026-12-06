import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";

test.setTimeout(180_000);
test.use({ viewport: { width: 1280, height: 900 } });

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

async function addStay(page: Page, tripUrl: string, stay: { name: string; place: string; checkIn: string; checkOut: string; cancelBy?: string }): Promise<void> {
  await page.goto(`${tripUrl}/add`);
  await page.getByLabel("Stay", { exact: true }).check();
  await page.getByRole("group", { name: "Is it booked?" }).getByLabel("Yes", { exact: true }).check();
  await page.locator("[name=name]").fill(stay.name);
  await page.locator("[name=place]").fill(stay.place);
  await page.locator("[name=checkInDate]").fill(stay.checkIn);
  await page.locator("[name=checkOutDate]").fill(stay.checkOut);
  if (stay.cancelBy) {
    const more = page.getByRole("button", { name: "More details" });
    if (await more.count()) await more.click();
    await page.locator("[name=deadlineDate]").fill(stay.cancelBy);
  }
  await page.getByRole("button", { name: "Add stay" }).click();
  await expect(page).toHaveURL(/added=/);
}

const sleepingIn = (page: Page, city: string) => page.locator("a").filter({ has: page.locator("b", { hasText: new RegExp(`^${city}$`) }) }).filter({ hasText: /nights?,/ }).filter({ visible: true });

const DAY_MS = 86400_000;
const dayOffset = (days: number) => new Date(Date.now() + days * DAY_MS).toISOString().slice(0, 10);
const short = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric" });
const header = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" }).replace(",", "");

test("a stay that runs past the flight out shows in Worth a look, End it on the flight's day fixes it with Undo, and Sleeping in updates at once", async ({ page, signIn }) => {
  const [out, checkIn, leave, phantomEnd, home] = [dayOffset(4), dayOffset(5), dayOffset(8), dayOffset(9), dayOffset(10)];
  await signIn("kenny", "/trips/new");
  await page.getByLabel("Trip name").fill("Hong Kong then Tokyo");
  await page.getByRole("button", { name: "Create trip" }).click();
  await expect(page).toHaveURL(/\/trips\/[0-9a-f-]{36}/);
  const tripUrl = new URL(page.url()).pathname;

  await addFlight(page, tripUrl, { number: "CX816", date: out, from: "JFK", to: "HKG", departs: "09:00", arrives: "14:00" });
  await addStay(page, tripUrl, { name: "Sample Flat Kowloon", place: "Hong Kong", checkIn, checkOut: phantomEnd });
  await addFlight(page, tripUrl, { number: "CX573", date: leave, from: "HKG", to: "NRT", departs: "10:30", arrives: "15:30" });
  await addStay(page, tripUrl, { name: "Sample Hotel Asakusa", place: "Tokyo", checkIn: leave, checkOut: home });
  await addFlight(page, tripUrl, { number: "NH148", date: home, from: "HND", to: "JFK", departs: "22:55", arrives: "21:55" });

  await page.goto(`${tripUrl}?day=${leave}`);
  const line = page.getByText(`Sample Flat Kowloon runs to ${header(phantomEnd)}, but you fly to Tokyo on ${header(leave)}.`).filter({ visible: true });
  await expect(line).toBeVisible();
  await expect(page.getByText(/^Two stays overlap/).filter({ visible: true })).toHaveCount(0);
  await expect(sleepingIn(page, "Tokyo")).toContainText("1 night,");
  await expect(sleepingIn(page, "Hong Kong")).toContainText("4 nights,");
  const results = await new AxeBuilder({ page }).include("aside").analyze();
  expect(results.violations.filter((v) => v.impact === "serious" || v.impact === "critical")).toEqual([]);

  const fix = page.getByRole("button", { name: new RegExp(`^End it on ${short(leave)}`) }).filter({ visible: true });
  await expect(page.getByRole("button", { name: /^That's right/ }).filter({ visible: true }).first()).toBeVisible();
  expect((await fix.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  await fix.click();
  await expect(page.getByRole("status").filter({ hasText: `Sample Flat Kowloon now ends ${short(leave)}.` })).toBeVisible();
  const undo = page.getByRole("button", { name: "Undo" }).filter({ visible: true });
  await expect(undo).toBeFocused();

  await expect(sleepingIn(page, "Tokyo")).toContainText("2 nights,");
  await expect(sleepingIn(page, "Hong Kong")).toContainText("3 nights,");

  await undo.click();
  await expect(page.getByRole("status").filter({ hasText: "Sample Flat Kowloon is back to how it was." })).toBeVisible();
  await expect(sleepingIn(page, "Tokyo")).toContainText("1 night,");
});

async function newTrip(page: Page, signIn: (who: "kenny", path: string) => Promise<unknown>, name: string): Promise<string> {
  await signIn("kenny", "/trips/new");
  await page.getByLabel("Trip name").fill(name);
  await page.getByRole("button", { name: "Create trip" }).click();
  await expect(page).toHaveURL(/\/trips\/[0-9a-f-]{36}/);
  return new URL(page.url()).pathname;
}

test("Delete on two overlapping stays updates Sleeping in at once, Undo stays on screen when it was the last check, and Undo restores both", async ({ page, signIn }) => {
  const [checkIn, secondIn, firstOut, secondOut] = [dayOffset(5), dayOffset(7), dayOffset(8), dayOffset(10)];
  const tripUrl = await newTrip(page, signIn, "Two flats in Hong Kong");
  await addStay(page, tripUrl, { name: "Sample Flat Kowloon", place: "Hong Kong", checkIn, checkOut: firstOut });
  await addStay(page, tripUrl, { name: "Sample Hostel Jordan", place: "Hong Kong", checkIn: secondIn, checkOut: secondOut });

  await page.goto(`${tripUrl}?day=${secondIn}`);
  const overlap = page.getByText(/^Two stays overlap/).filter({ visible: true });
  await expect(overlap).toHaveCount(1);
  await expect(sleepingIn(page, "Hong Kong")).toContainText("5 nights,");

  const del = page.getByRole("button", { name: /^Delete Sample Hostel Jordan/ }).filter({ visible: true });
  await del.click();
  await expect(page.getByRole("status").filter({ hasText: "Deleted Sample Hostel Jordan." })).toBeVisible();
  const undo = page.getByRole("button", { name: "Undo" }).filter({ visible: true });
  await expect(undo).toBeFocused();
  await expect(sleepingIn(page, "Hong Kong")).toContainText("3 nights,");
  await expect(del).toHaveCount(0);

  await undo.click();
  await expect(page.getByRole("status").filter({ hasText: "Sample Hostel Jordan is back." })).toBeVisible();
  await expect(sleepingIn(page, "Hong Kong")).toContainText("5 nights,");
  await expect(overlap).toHaveCount(1);
  await expect(del).toBeVisible();
  await page.reload();
  await expect(overlap).toHaveCount(1);
});

test("Keep on the same booking twice deletes the other, updates Sleeping in at once, and Undo restores it", async ({ page, signIn }) => {
  const [checkIn, firstOut, secondOut] = [dayOffset(5), dayOffset(8), dayOffset(10)];
  const tripUrl = await newTrip(page, signIn, "One flat, two records");
  await addStay(page, tripUrl, { name: "Sample Flat Kowloon", place: "Hong Kong", checkIn, checkOut: firstOut });
  await addStay(page, tripUrl, { name: "Sample Flat Kowloon", place: "Hong Kong", checkIn, checkOut: secondOut });

  await page.goto(`${tripUrl}?day=${checkIn}`);
  const same = page.getByText("These look like the same booking: Sample Flat Kowloon.").filter({ visible: true });
  await expect(same).toBeVisible();
  await expect(page.getByText(/^Two stays overlap/).filter({ visible: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^They're different/ }).filter({ visible: true })).toBeVisible();
  await expect(sleepingIn(page, "Hong Kong")).toContainText("5 nights,");

  const keep = page.getByRole("button", { name: /^Keep Sample Flat Kowloon/ }).filter({ visible: true });
  expect((await keep.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  await keep.click();
  await expect(page.getByRole("status").filter({ hasText: "Deleted Sample Flat Kowloon." })).toBeVisible();
  const undo = page.getByRole("button", { name: "Undo" }).filter({ visible: true });
  await expect(undo).toBeFocused();
  await expect(sleepingIn(page, "Hong Kong")).toContainText("3 nights,");
  await expect(keep).toHaveCount(0);

  await undo.click();
  await expect(page.getByRole("status").filter({ hasText: "Sample Flat Kowloon is back." })).toBeVisible();
  await expect(sleepingIn(page, "Hong Kong")).toContainText("5 nights,");
  await expect(same).toBeVisible();
  await expect(keep).toBeVisible();
});

test("an imported stay that is already on the trip reads as the same booking and Same booking, keep the one I have adds nothing", async ({ page, signIn }) => {
  const [checkIn, checkOut] = [dayOffset(5), dayOffset(8)];
  const tripUrl = await newTrip(page, signIn, "Flat booked twice");
  await addStay(page, tripUrl, { name: "Sample Flat Kowloon", place: "Hong Kong", checkIn, checkOut });

  const compact = (iso: string) => iso.replaceAll("-", "");
  const calendar = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//e2e//EN",
    "BEGIN:VEVENT",
    "UID:e2e-57-same-booking@example.test",
    `DTSTART;VALUE=DATE:${compact(checkIn)}`,
    `DTEND;VALUE=DATE:${compact(checkOut)}`,
    "SUMMARY:Sample Flat Kowloon (Hong Kong)",
    "DESCRIPTION:Check-in: after 4:00pm",
    "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n");
  await page.goto(`${tripUrl}/import`);
  const file = page.getByRole("form", { name: "File or link import" });
  await file.getByLabel("Or choose a file (.eml or .ics)").setInputFiles({ name: "flat.ics", mimeType: "text/calendar", buffer: Buffer.from(calendar) });
  await file.getByRole("button", { name: "Import file" }).click();
  await expect(page).toHaveURL(/\/inbox\?imported=1/);

  await expect(page.getByText("Looks like Sample Flat Kowloon, which you already have.").first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Update Sample Flat Kowloon" }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Discard" })).toHaveCount(0);
  const results = await new AxeBuilder({ page }).include("main").analyze();
  expect(results.violations.filter((v) => v.impact === "serious" || v.impact === "critical")).toEqual([]);

  await page.getByRole("button", { name: "Same booking, keep the one I have" }).first().click();
  await expect(page.locator("p[role=status]").filter({ hasText: /^Kept / })).toBeVisible();

  await page.goto(`${tripUrl}?day=${checkIn}`);
  await expect(sleepingIn(page, "Hong Kong")).toContainText("3 nights,");
  await expect(page.getByText(/^These look like the same booking|^Two stays overlap/).filter({ visible: true })).toHaveCount(0);
});

test("an editor with no checks and only a later deadline gets no lone See more card on the trip page", async ({ page, signIn }) => {
  const tripUrl = await newTrip(page, signIn, "One flat, cancel later");
  await addStay(page, tripUrl, { name: "Sample Flat Later", place: "Hong Kong", checkIn: dayOffset(60), checkOut: dayOffset(63), cancelBy: dayOffset(40) });

  await page.goto(`${tripUrl}/deadlines`);
  await expect(page.getByText(/Sample Flat Later/).filter({ visible: true }).first()).toBeVisible();

  await page.goto(tripUrl);
  await expect(page.getByText("Sample Flat Later").filter({ visible: true }).first()).toBeVisible();
  await expect(page.getByRole("link", { name: /^See \d+ more$/ }).filter({ visible: true })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Worth a look" }).filter({ visible: true })).toHaveCount(0);
});
