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

async function addStay(page: Page, tripUrl: string, stay: { name: string; place: string; checkIn: string; checkOut: string }): Promise<void> {
  await page.goto(`${tripUrl}/add`);
  await page.getByLabel("Stay", { exact: true }).check();
  await page.getByRole("group", { name: "Is it booked?" }).getByLabel("Yes", { exact: true }).check();
  await page.locator("[name=name]").fill(stay.name);
  await page.locator("[name=place]").fill(stay.place);
  await page.locator("[name=checkInDate]").fill(stay.checkIn);
  await page.locator("[name=checkOutDate]").fill(stay.checkOut);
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

  await addFlight(page, tripUrl, { number: "CX845", date: out, from: "JFK", to: "HKG", departs: "09:00", arrives: "14:00" });
  await addStay(page, tripUrl, { name: "Sample Flat Kowloon", place: "Hong Kong", checkIn, checkOut: phantomEnd });
  await addFlight(page, tripUrl, { number: "CX520", date: leave, from: "HKG", to: "NRT", departs: "10:30", arrives: "15:30" });
  await addStay(page, tripUrl, { name: "Sample Hotel Ueno", place: "Tokyo", checkIn: leave, checkOut: home });
  await addFlight(page, tripUrl, { number: "NH160", date: home, from: "HND", to: "JFK", departs: "22:55", arrives: "21:55" });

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
