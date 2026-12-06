import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { expect, signInAs, test } from "./fixtures";

test.setTimeout(180_000);
test.describe.configure({ mode: "serial" });

// This spec builds its own trip with the owner's two shapes (land early, then check in at 3:00pm;
// check out at an estimated 11:00am, then NH160 at 10:55pm), so nothing another spec leaves on the
// December trip can change what it sees.
const DAY_MS = 86400_000;
const dayOffset = (days: number) => new Date(Date.now() + days * DAY_MS).toISOString().slice(0, 10);
const header = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" }).replace(",", "");
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const LAND = dayOffset(3);
const LEAVE = dayOffset(9);
const TRIP_NAME = `Tokyo, no base ${Date.now().toString(36)}`;
const HOTEL = "Sample Hotel Ueno";
const OUT_DAY_TEXT = `Probably 8 hours with no room on ${header(LEAVE)}: check-out at 11:00am, be at the airport by 7:55pm.`;
const OUT_DAY = new RegExp(`^${escape(OUT_DAY_TEXT)}`);
const IN_DAY = new RegExp(`^${escape(`8 hours with no room on ${header(LAND)}: land at 5:25am, check-in from 3:00pm.`)}`);
const AIRPORT_TIP = "Be at the airport by 7:55pm.";

let trip = "";
const deadlines = () => `${trip}/deadlines`;

async function expectNoSeriousViolations(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations.filter((v) => v.impact === "serious" || v.impact === "critical")).toEqual([]);
}

const check = (page: Page, text: RegExp) => page.locator("li[id^=check-]").filter({ hasText: text }).first();

async function worthALook(page: Page): Promise<number> {
  const heading = page.getByRole("heading", { level: 2, name: /^Worth a look( \d+)?$/ });
  if ((await heading.count()) === 0) return 0;
  return Number(/(\d+)$/.exec((await heading.innerText()).trim())?.[1] ?? 0);
}

async function addFlight(page: Page, flight: { number: string; date: string; from: string; to: string; departs: string; arrives: string }): Promise<void> {
  await page.goto(`${trip}/add`);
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

async function addHotel(page: Page): Promise<void> {
  await page.goto(`${trip}/add`);
  await page.getByLabel("Stay", { exact: true }).check();
  await page.getByRole("group", { name: "Is it booked?" }).getByLabel("Yes", { exact: true }).check();
  await page.locator("[name=name]").fill(HOTEL);
  await page.locator("[name=place]").fill("Tokyo");
  await page.locator("[name=checkInDate]").fill(LAND);
  await page.locator("[name=checkOutDate]").fill(LEAVE);
  // The check-in time is real (the hotel says 3:00pm); the check-out time is left at its estimate.
  await page.locator("[name=checkInTime]").fill("14:00");
  await page.locator("[name=checkInTime]").fill("15:00");
  await page.getByRole("button", { name: "Add stay" }).click();
  await expect(page).toHaveURL(/added=/);
}

test.beforeAll(async ({ browser }) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await signInAs(page, "kenny", "/trips/new");
  await page.getByLabel("Trip name").fill(TRIP_NAME);
  await page.getByRole("button", { name: "Create trip" }).click();
  await expect(page).toHaveURL(/\/trips\/[0-9a-f-]{36}/);
  trip = new URL(page.url()).pathname;
  await addFlight(page, { number: "NH860", date: LAND, from: "HKG", to: "HND", departs: "00:30", arrives: "05:25" });
  await addHotel(page);
  await addFlight(page, { number: "NH160", date: LEAVE, from: "HND", to: "JFK", departs: "22:55", arrives: "21:55" });
  await context.close();
});

test.afterAll(async ({ browser }) => {
  if (!trip) return;
  const context = await browser.newContext();
  const page = await context.newPage();
  await signInAs(page, "kenny", `${trip}/settings/delete`);
  await page.getByLabel("Type the trip name to confirm").fill(TRIP_NAME);
  await page.getByRole("button", { name: "Delete trip" }).click();
  await expect(page).not.toHaveURL(new RegExp(trip));
  await context.close();
});

test("both gaps show in Worth a look with one fix per time field, Probably on the estimated one, 44 px targets and no axe problems", async ({ pageSignedInAs }) => {
  const kenny = await pageSignedInAs("kenny", deadlines());
  const out = check(kenny, OUT_DAY);
  const into = check(kenny, IN_DAY);
  await expect(out).toBeVisible();
  await expect(into).toBeVisible();
  await expect(kenny.locator("li[id^=check-]").filter({ hasText: /with no room on/ })).toHaveCount(2);

  const outFixes = out.getByRole("link");
  await expect(outFixes).toHaveText([/^Set the real check-out time/, /^Add a day room or lounge/, /^Add a plan/]);
  for (const link of await outFixes.all()) expect((await link.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  const hrefs = await outFixes.evaluateAll((links) => links.map((a) => a.getAttribute("href")));
  expect(new Set(hrefs).size).toBe(hrefs.length);
  await expect(out.getByRole("link", { name: /^Ask for a late check-out/ })).toHaveCount(0);

  await expect(into.getByRole("link")).toHaveText([/^Ask for an early check-in/, /^Add a day room or lounge/, /^Add a plan/]);
  const dismiss = out.getByRole("button", { name: /^I have a plan for it/ });
  await expect(dismiss).toBeVisible();
  expect((await dismiss.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  await expectNoSeriousViolations(kenny);
});

test("Set the real check-out time opens Edit on the hotel with the estimated check-out time focused", async ({ pageSignedInAs }) => {
  const kenny = await pageSignedInAs("kenny", deadlines());
  await check(kenny, OUT_DAY).getByRole("link", { name: /^Set the real check-out time/ }).click();
  await expect(kenny).toHaveURL(/\/items\/[0-9a-f-]{36}\/edit\?focus=end$/);
  await expect(kenny.locator("[name=name]")).toHaveValue(HOTEL);
  await expect(kenny.locator("[name=checkOutTime]")).toBeFocused();
  await expect(kenny.locator("[name=checkOutTime]")).toHaveValue("11:00");
  await expect(kenny.getByText("Estimated. Change it if you know.")).toHaveCount(1);
});

test("Ask for an early check-in opens Edit with the check-in time focused", async ({ pageSignedInAs }) => {
  const kenny = await pageSignedInAs("kenny", deadlines());
  await check(kenny, IN_DAY).getByRole("link", { name: /^Ask for an early check-in/ }).click();
  await expect(kenny).toHaveURL(/\/items\/[0-9a-f-]{36}\/edit\?focus=start$/);
  await expect(kenny.locator("[name=checkInTime]")).toBeFocused();
});

test("Add a day room or lounge opens Add with a stay in Tokyo for the window", async ({ pageSignedInAs }) => {
  const kenny = await pageSignedInAs("kenny", deadlines());
  await check(kenny, OUT_DAY).getByRole("link", { name: /^Add a day room or lounge/ }).click();
  await expect(kenny).toHaveURL(/\/add\?type=stay/);
  await expect(kenny.getByLabel("Stay", { exact: true })).toBeChecked();
  await expect(kenny.locator("[name=place]")).toHaveValue("Tokyo");
  await expect(kenny.locator("[name=checkInDate]")).toHaveValue(LEAVE);
  await expect(kenny.locator("[name=checkOutDate]")).toHaveValue(LEAVE);
  await expect(kenny.locator("[name=checkInTime]")).toHaveValue("11:00");
  await expect(kenny.locator("[name=checkOutTime]")).toHaveValue("19:55");
});

test("one window, one line: the day of the flight home has neither the Store your bags? tip nor the airport tip while the check is open", async ({ pageSignedInAs }) => {
  const kenny = await pageSignedInAs("kenny", `${trip}?day=${LEAVE}`);
  await expect(kenny.getByText(/Check-out|Check out/).filter({ visible: true }).first()).toBeVisible();
  await expect(kenny.getByText(/hours between check-out and leaving/)).toHaveCount(0);
  await expect(kenny.getByText(AIRPORT_TIP)).toHaveCount(0);
});

test("I have a plan for it hides the check for the trip, leaves the Worth a look count, Undo brings it back, and while it is hidden the airport tip is back", async ({ pageSignedInAs }) => {
  const kenny = await pageSignedInAs("kenny", deadlines());
  await expect(check(kenny, OUT_DAY)).toBeVisible();
  const before = await worthALook(kenny);
  expect(before).toBeGreaterThan(0);
  await check(kenny, OUT_DAY).getByRole("button", { name: /^I have a plan for it/ }).click();
  await expect(kenny.getByRole("status").filter({ hasText: "Marked as fine." })).toBeVisible();
  await expect.poll(() => worthALook(kenny)).toBe(before - 1);
  const undo = kenny.getByRole("button", { name: "Undo" }).first();
  await expect(undo).toBeFocused();
  await undo.click();
  await expect.poll(() => worthALook(kenny)).toBe(before);
  await kenny.goto(deadlines());
  await expect(check(kenny, OUT_DAY)).toBeVisible();
  expect(await worthALook(kenny)).toBe(before);

  await check(kenny, OUT_DAY).getByRole("button", { name: /^I have a plan for it/ }).click();
  await expect.poll(() => worthALook(kenny)).toBe(before - 1);
  await kenny.goto(`${trip}?day=${LEAVE}`);
  await expect(kenny.getByText(AIRPORT_TIP).filter({ visible: true }).first()).toBeVisible();
  await kenny.goto(deadlines());
  await kenny.getByText(/^Hidden \(\d+\)$/).click();
  const entry = kenny.getByRole("listitem").filter({ hasText: OUT_DAY_TEXT });
  await entry.getByRole("button", { name: "Show again" }).click();
  await expect(kenny.getByRole("status").filter({ hasText: "Showing again." })).toBeVisible();
  await kenny.goto(deadlines());
  await expect(check(kenny, OUT_DAY)).toBeVisible();
  expect(await worthALook(kenny)).toBe(before);
});
