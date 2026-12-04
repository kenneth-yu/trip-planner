import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { addPlan, DECEMBER_TRIP } from "./trips";

async function seriousProblems(page: Page): Promise<string[]> {
  const result = await new AxeBuilder({ page }).analyze();
  return result.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => `${v.id}: ${v.help}`);
}

async function turnOn(page: Page, tripId = DECEMBER_TRIP): Promise<string> {
  await page.goto(`/trips/${tripId}/share`);
  const link = page.getByRole("switch", { name: /Anyone with the link can see this trip/ });
  if (await link.isChecked()) {
    await link.click();
    await expect(link).not.toBeChecked();
  }
  await link.click();
  await expect(link).toBeChecked();
  const field = page.getByLabel("Link for family and friends");
  await expect(field).toBeVisible();
  return field.inputValue();
}

test("a visitor opens the link, sees where they are and nothing private, and a new link replaces the old one", async ({ page, signIn, browser }) => {
  await signIn("kenny");
  const link = await turnOn(page);
  expect(link).toMatch(/\/v\/tpv_/);
  expect(await seriousProblems(page)).toEqual([]);

  const visitor = await browser.newContext({ timezoneId: "Europe/London" });
  const guest = await visitor.newPage();
  await guest.goto(new URL(link).pathname);
  await expect(guest.getByRole("heading", { name: "Asia, December 2026" })).toBeVisible();
  await expect(guest.getByText(/^(They leave (today|in \d+ days?)\.|They were back on .+\.|In the air.*\.|In .+\. It is .+ there\.|It is .+ where they are\.)$/)).toBeVisible();
  await expect(guest.getByRole("navigation", { name: "Days of the trip", exact: true })).toBeVisible();
  const html = await guest.content();
  for (const secret of ["PLACEHOLDER_", "30K", "30C", "Busy", "Worth a look", "Decisions"]) expect(html).not.toContain(secret);
  await expect(guest.getByRole("link", { name: "Share" })).toHaveCount(0);
  expect(await seriousProblems(guest)).toEqual([]);

  await page.getByRole("button", { name: "Make a new link" }).click();
  await expect(page.getByText("Make a new link? The current one stops working right away.")).toBeVisible();
  await page.getByRole("button", { name: "Make new link" }).click();
  await expect(page.getByLabel("Link for family and friends")).not.toHaveValue(link);

  const response = await guest.goto(new URL(link).pathname);
  expect(response?.status()).toBe(404);
  await expect(guest.getByText("This link no longer works.")).toBeVisible();
  await expect(guest.getByText("Ask whoever sent it for a new one.")).toBeVisible();
  expect(await seriousProblems(guest)).toEqual([]);
  await visitor.close();
});

const DAY_MS = 86_400_000;
const daysFromToday = (days: number) => new Date(Date.now() + days * DAY_MS).toISOString().slice(0, 10);
const DEADLINE_TRIP = "View link deadlines check";

async function addStayWithDeadline(page: Page, trip: string, stay: { name: string; checkIn: string; checkOut: string; cancelBy: string; code: string; price: string }): Promise<void> {
  await page.goto(`${trip}/add`);
  await page.getByLabel("Stay", { exact: true }).check();
  await page.getByRole("group", { name: "Is it booked?" }).getByLabel("Yes", { exact: true }).check();
  await page.locator("[name=name]").fill(stay.name);
  await page.locator("[name=place]").fill("Hong Kong");
  await page.locator("[name=checkInDate]").fill(stay.checkIn);
  await page.locator("[name=checkOutDate]").fill(stay.checkOut);
  const more = page.getByRole("button", { name: "More details" });
  if (await more.count()) await more.click();
  await page.locator("[name=confirmationCode]").fill(stay.code);
  await page.locator("[name=price]").fill(stay.price);
  await page.locator("[name=deadlineDate]").fill(stay.cancelBy);
  await page.getByRole("button", { name: "Add stay" }).click();
  await expect(page).toHaveURL(/added=/);
}

async function addJacobAsEditor(kenny: Page, jacob: Page, trip: string): Promise<void> {
  await kenny.goto(`${trip}/share`);
  await kenny.getByRole("button", { name: "Jacob Feldman Invite" }).click();
  const invite = await kenny.getByLabel("Invite link").inputValue();
  await jacob.goto(invite);
  await jacob.getByRole("button", { name: "Join this trip" }).click();
  await expect(jacob).toHaveURL(new RegExp(trip));
  const joined = jacob.getByRole("status").filter({ hasText: /^You joined as / });
  await expect(joined).toBeVisible();
  const cleared = jacob.waitForResponse((r) => r.request().method() === "POST" && r.ok());
  await joined.click();
  await expect(joined).toHaveCount(0);
  await cleared;
}

test("turning on Show deadlines adds a Decisions section for the visitor, still with no codes, prices or hidden items", async ({ page, signIn, pageSignedInAs, browser }) => {
  test.setTimeout(120_000);
  await signIn("kenny", "/trips/new");
  await page.getByLabel("Trip name").fill(DEADLINE_TRIP);
  await page.getByRole("button", { name: "Create trip" }).click();
  await expect(page).toHaveURL(/\/trips\/[0-9a-f-]{36}/);
  const trip = new URL(page.url()).pathname;
  const tripId = trip.split("/")[2];
  const secrets = { code: "VLDCODE42", price: "$987.65", hidden: "Surprise party for Jacob", busy: "Ring shopping for Jacob" };
  const visitor = await browser.newContext();
  try {
    await addStayWithDeadline(page, trip, { name: "Harbour Deadline Rooms", checkIn: daysFromToday(40), checkOut: daysFromToday(43), cancelBy: daysFromToday(30), code: secrets.code, price: secrets.price });
    const jacob = await pageSignedInAs("jacob", "/");
    await addJacobAsEditor(page, jacob, trip);
    await addPlan(jacob, tripId, { title: secrets.hidden, date: daysFromToday(41), starts: "19:00", ends: "21:00", onlyMe: true });
    await addPlan(jacob, tripId, { title: secrets.busy, date: daysFromToday(42), starts: "14:00", ends: "15:00", onlyMe: true, showAsBusy: true });
    await page.goto(`${trip}/deadlines`);
    await expect(page.getByText(/Harbour Deadline Rooms becomes non refundable/).first()).toBeVisible();

    const link = await turnOn(page, tripId);
    const guest = await visitor.newPage();
    const expectNothingPrivate = async () => {
      const html = await guest.content();
      for (const secret of [secrets.code, "987.65", secrets.hidden, secrets.busy, "Busy", "Worth a look"]) expect(html, secret).not.toContain(secret);
    };
    await guest.goto(new URL(link).pathname);
    await expect(guest.getByRole("heading", { name: DEADLINE_TRIP })).toBeVisible();
    await expect(guest.getByRole("heading", { name: "Decisions" })).toHaveCount(0);
    expect(await guest.content()).not.toContain("becomes non refundable");
    await expectNothingPrivate();

    const show = page.getByRole("switch", { name: /Show deadlines on the link/ });
    await expect(show).not.toBeChecked();
    await show.click();
    await expect(show).toBeChecked();
    await expect(page.getByText("Saved")).toBeVisible();

    await guest.reload();
    const decisions = guest.locator("section").filter({ has: guest.getByRole("heading", { name: "Decisions" }) });
    await expect(decisions).toBeVisible();
    await expect(decisions.getByText(/^Harbour Deadline Rooms becomes non refundable in /)).toBeVisible();
    await expectNothingPrivate();
    expect(await seriousProblems(guest)).toEqual([]);
  } finally {
    await visitor.close();
    await page.goto(`${trip}/settings/delete`);
    await page.getByLabel("Type the trip name to confirm").fill(DEADLINE_TRIP);
    await page.getByRole("button", { name: "Delete trip" }).click();
    await expect(page).not.toHaveURL(new RegExp(trip));
  }
});

test("junk, unknown and malformed links all give the same not working page", async ({ browser }) => {
  const visitor = await browser.newContext();
  const guest = await visitor.newPage();
  for (const path of ["/v/nonsense", `/v/tpv_${"A".repeat(43)}`, "/v/tpv_"]) {
    const response = await guest.goto(path);
    expect(response?.status()).toBe(404);
    await expect(guest.getByText("This link no longer works.")).toBeVisible();
  }
  await visitor.close();
});
