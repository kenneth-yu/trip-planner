import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { addPlan, DECEMBER_TRIP, readStayTime, setStayTime, KESTREL_HOTEL, type StayTime } from "./trips";

test.setTimeout(180_000);

async function expectNoSeriousViolations(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations.filter((v) => v.impact === "serious" || v.impact === "critical")).toEqual([]);
}

const visible = (page: Page, text: string | RegExp) => page.getByText(text).filter({ visible: true }).first();

const daysFromToday = (days: number) => new Date(Date.now() + days * 86400_000).toISOString().slice(0, 10);

async function withOwnTrip(page: Page, name: string, run: (tripId: string) => Promise<void>): Promise<void> {
  await page.goto("/trips/new");
  await page.getByLabel("Trip name").fill(name);
  await page.getByRole("button", { name: "Create trip" }).click();
  await expect(page).toHaveURL(/\/trips\/[0-9a-f-]{36}/);
  const tripId = new URL(page.url()).pathname.split("/")[2] ?? "";
  try {
    await run(tripId);
  } finally {
    await page.goto(`/trips/${tripId}/settings/delete`);
    await page.getByLabel("Type the trip name to confirm").fill(name);
    await page.getByRole("button", { name: "Delete trip" }).click();
    await expect(page).not.toHaveURL(new RegExp(tripId));
  }
}

async function addFlight(page: Page, tripId: string, flight: { number: string; date: string; from: string; to: string; departs: string; arrives: string }): Promise<void> {
  await page.goto(`/trips/${tripId}/add`);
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

test("a dinner set for the morning gets a line with Why? and a one tap fix, and the change is announced after the refresh", async ({ pageSignedInAs }) => {
  const kenny = await pageSignedInAs("kenny", "/trips/new");
  const date = daysFromToday(5);
  await withOwnTrip(kenny, "Tokyo dinner, wrong time check", async (trip) => {
    await addPlan(kenny, trip, { title: "Dinner at Gonpachi", date, starts: "06:30", ends: "08:00" });
    await kenny.goto(`/trips/${trip}?day=${date}`);
    await expect(visible(kenny, "Dinner at 6:30am? Did you mean 6:30pm?")).toBeVisible();

    const why = kenny.getByRole("button", { name: "Why? Dinner at 6:30am? Did you mean 6:30pm?" }).filter({ visible: true }).first();
    expect((await why.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    await expect(why).toHaveAttribute("aria-expanded", "false");
    await why.click();
    await expect(why).toHaveAttribute("aria-expanded", "true");
    await expect(visible(kenny, /Dinner at Gonpachi is set for 6:30am/)).toBeVisible();
    await expectNoSeriousViolations(kenny);

    await kenny.getByRole("button", { name: "Change to 6:30pm" }).filter({ visible: true }).first().click();
    await expect(kenny.getByRole("status").filter({ hasText: "Time changed." })).toBeVisible();
    await expect(kenny.getByText("Dinner at 6:30am? Did you mean 6:30pm?")).toHaveCount(0);
    await kenny.goto(`/trips/${trip}?day=${date}`);
    await expect(visible(kenny, "6:30pm")).toBeVisible();
  });
});

test("the same line is in Worth a look and That's right hides it", async ({ pageSignedInAs }) => {
  const kenny = await pageSignedInAs("kenny", "/trips/new");
  await withOwnTrip(kenny, "Tokyo ramen, worth a look check", async (trip) => {
    await addPlan(kenny, trip, { title: "Dinner at Ramen Street", date: daysFromToday(5), starts: "05:45", ends: "07:00" });
    await kenny.goto(`/trips/${trip}/deadlines`);
    const row = kenny.getByRole("listitem").filter({ hasText: "Dinner at 5:45am? Did you mean 5:45pm?" }).first();
    await expect(row).toBeVisible();
    await row.getByRole("button", { name: /^That's right/ }).click();
    await expect(kenny.getByRole("status").filter({ hasText: "Marked as fine." })).toBeVisible();
  });
});

test("a short connection reads under the second flight with Why?", async ({ pageSignedInAs }) => {
  const kenny = await pageSignedInAs("kenny", "/trips/new");
  const date = daysFromToday(5);
  await withOwnTrip(kenny, "Hong Kong to Taipei, connection check", async (trip) => {
    await addFlight(kenny, trip, { number: "CX562", date, from: "NRT", to: "HKG", departs: "08:50", arrives: "13:25" });
    await addFlight(kenny, trip, { number: "BR 892", date, from: "HKG", to: "TPE", departs: "14:15", arrives: "16:05" });
    await kenny.goto(`/trips/${trip}?day=${date}`);
    const line = "Tight: 50 min to change planes at HKG.";
    await expect(visible(kenny, line)).toBeVisible();
    const why = kenny.getByRole("button", { name: `Why? ${line}` }).filter({ visible: true }).first();
    await why.click();
    await expect(why).toHaveAttribute("aria-expanded", "true");
    await expectNoSeriousViolations(kenny);
  });
});

const KIKYO_ASAKUSA_FIRST = "00000000-0000-4000-8400-000000000002";

const setCheckIn = (page: Page, time: string | StayTime) => setStayTime(page, DECEMBER_TRIP, KIKYO_ASAKUSA_FIRST, "checkInTime", time);

const weekdayHeader = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" }).replace(",", "");

async function addTokyoHotel(page: Page, tripId: string, stay: { checkIn: string; checkOut: string; checkInTime: string }): Promise<void> {
  await page.goto(`/trips/${tripId}/add`);
  await page.getByLabel("Stay", { exact: true }).check();
  await page.getByRole("group", { name: "Is it booked?" }).getByLabel("Yes", { exact: true }).check();
  await page.locator("[name=name]").fill("Sample Hotel Asakusa");
  await page.locator("[name=place]").fill("Tokyo");
  await page.locator("[name=checkInDate]").fill(stay.checkIn);
  await page.locator("[name=checkOutDate]").fill(stay.checkOut);
  await page.locator("[name=checkInTime]").fill("14:00");
  await page.locator("[name=checkInTime]").fill(stay.checkInTime);
  await page.getByRole("button", { name: "Add stay" }).click();
  await expect(page).toHaveURL(/added=/);
}

test("from 3 hours the wait before check-in is a check, not a tip", async ({ pageSignedInAs }) => {
  const kenny = await pageSignedInAs("kenny", "/trips/new");
  const land = daysFromToday(5);
  await withOwnTrip(kenny, "Tokyo early landing, wait check", async (trip) => {
    await addFlight(kenny, trip, { number: "NH860", date: land, from: "HKG", to: "HND", departs: "00:30", arrives: "05:25" });
    await addTokyoHotel(kenny, trip, { checkIn: land, checkOut: daysFromToday(8), checkInTime: "15:00" });
    await kenny.goto(`/trips/${trip}?day=${land}`);
    await expect(visible(kenny, /5:25am/)).toBeVisible();
    await expect(kenny.getByText(/before check-in\. Store your bags\?/)).toHaveCount(0);
    await kenny.goto(`/trips/${trip}/deadlines`);
    await expect(kenny.locator("li[id^=check-]").filter({ hasText: new RegExp(`^8 hours with no room on ${weekdayHeader(land)}`) })).toBeVisible();
  });
});

test("tips show under flights and check ins, and Hide tips like this hides that kind with a message", async ({ pageSignedInAs }) => {
  const kenny = await pageSignedInAs("kenny", `/trips/${DECEMBER_TRIP}?day=2026-12-05`);
  await expect(visible(kenny, "Be at the airport by 5:50am.")).toBeVisible();
  const before = await readStayTime(kenny, DECEMBER_TRIP, KIKYO_ASAKUSA_FIRST, "checkInTime");
  try {
    await setCheckIn(kenny, "09:30");
    await bagTipFlow(kenny);
  } finally {
    await setCheckIn(kenny, before);
  }
});

async function bagTipFlow(kenny: Page): Promise<void> {
  await kenny.goto(`/trips/${DECEMBER_TRIP}?day=2026-12-02`);
  const tip = "About 2 hours before check-in. Store your bags?";
  await expect(visible(kenny, tip)).toBeVisible();
  const callout = kenny.getByRole("note", { name: "Tip" }).filter({ hasText: tip }).filter({ visible: true }).first();
  await expect(callout).toBeVisible();
  await expect(callout.locator("strong")).toHaveText("About 2 hours before check-in.");
  await expect(callout.locator("svg[aria-hidden=true]")).toBeVisible();
  await expectNoSeriousViolations(kenny);
  await kenny.getByRole("button", { name: `Why? ${tip}` }).filter({ visible: true }).first().click();
  await expect(callout.getByRole("button", { name: "Hide tips like this" })).toBeVisible();
  await kenny.getByRole("button", { name: "Hide tips like this" }).filter({ visible: true }).first().click();
  const message = kenny.getByRole("status").filter({ hasText: "Bag storage tips are off. Turn them back on in Account." });
  await expect(message).toBeVisible();
  await expect(message.getByRole("link", { name: "Account" })).toHaveAttribute("href", "/account#travel-smarts");
  await expect(kenny.getByText(tip)).toHaveCount(0);
  await kenny.goto("/account#travel-smarts");
  await expect(kenny.locator("#travel-smarts").getByLabel("Storing bags around check-in and check-out")).not.toBeChecked();
  await kenny.locator("#travel-smarts").getByLabel("Storing bags around check-in and check-out").check();
  await kenny.locator("#travel-smarts").getByRole("button", { name: "Save" }).click();
  await expect(kenny.locator("#travel-smarts").getByRole("status").filter({ hasText: "Saved." })).toBeVisible();
}

test("a view link visitor sees no tips and no travel smart buttons", async ({ page, signIn, browser }) => {
  await signIn("kenny");
  await page.goto(`/trips/${DECEMBER_TRIP}/share`);
  const toggle = page.getByRole("switch", { name: /Anyone with the link can see this trip/ });
  if (await toggle.isChecked()) {
    await toggle.click();
    await expect(toggle).not.toBeChecked();
  }
  await toggle.click();
  await expect(toggle).toBeChecked();
  const link = await page.getByLabel("Link for family and friends").inputValue();
  const visitor = await browser.newContext();
  const guest = await visitor.newPage();
  await guest.goto(new URL(link).pathname);
  await expect(guest.getByRole("heading", { name: "Asia, December 2026" })).toBeVisible();
  for (const text of ["Be at the airport by", "Store your bags?", "Hide tips like this", "Change to ", "That's right", "Tips like this are optional."]) {
    await expect(guest.getByText(text)).toHaveCount(0);
  }
  await visitor.close();
});

test("the stay has an About how long to the airport field that shows on its page", async ({ pageSignedInAs }) => {
  const kenny = await pageSignedInAs("kenny", `/trips/${DECEMBER_TRIP}/items/${KESTREL_HOTEL}/edit`);
  await kenny.getByRole("button", { name: "More details" }).click();
  await expect(kenny.getByText("About how long to the airport?")).toBeVisible();
  await kenny.getByLabel("Hours", { exact: true }).fill("1");
  await kenny.getByLabel("Minutes", { exact: true }).fill("15");
  await kenny.getByRole("button", { name: "Save changes" }).click();
  await expect(kenny).toHaveURL(/\/items\/[0-9a-f-]+$/);
  await expect(kenny.getByText("About 1 hour 15 minutes to the airport.")).toBeVisible();
  await expectNoSeriousViolations(kenny);
});

test("Travel tips on the account page: axe with tips on and off, and tips off hides a tip but not a warning", async ({ pageSignedInAs }) => {
  const kenny = await pageSignedInAs("kenny", "/trips/new");
  await withOwnTrip(kenny, "Tokyo omoide, tips off check", async (trip) => {
    const date = daysFromToday(5);
    await addPlan(kenny, trip, { title: "Dinner at Omoide", date, starts: "05:15", ends: "06:30" });
    const day = `/trips/${trip}?day=${date}`;
    const tipDay = `/trips/${DECEMBER_TRIP}?day=2026-12-05`;
    const warning = "Dinner at 5:15am? Did you mean 5:15pm?";

    await kenny.goto(tipDay);
    await expect(visible(kenny, "Be at the airport by 5:50am.")).toBeVisible();
    await kenny.goto(day);
    await expect(visible(kenny, warning)).toBeVisible();

    await kenny.goto("/account#travel-smarts");
    const section = kenny.locator("#travel-smarts");
    await expect(section.getByRole("heading", { name: "Travel smarts" })).toBeVisible();
    await expect(section.getByText(/always show/)).toBeVisible();
    await expect(section.getByRole("switch", { name: "Travel tips" })).toBeChecked();
    await expect(section.getByRole("checkbox")).toHaveCount(3);
    await expectNoSeriousViolations(kenny);
    await section.getByRole("switch", { name: "Travel tips" }).uncheck();
    await expect(section.getByRole("checkbox")).toHaveCount(0);
    await section.getByRole("button", { name: "Save" }).click();
    await expect(section.getByRole("status").filter({ hasText: "Saved." })).toBeVisible();
    await kenny.reload();
    await expect(kenny.locator("#travel-smarts").getByRole("switch", { name: "Travel tips" })).not.toBeChecked();
    await expectNoSeriousViolations(kenny);

    await kenny.goto(tipDay);
    await expect(kenny.getByText("Be at the airport by 5:50am.")).toHaveCount(0);
    await kenny.goto(day);
    await expect(visible(kenny, warning)).toBeVisible();

    await kenny.goto("/account#travel-smarts");
    await kenny.locator("#travel-smarts").getByRole("switch", { name: "Travel tips" }).check();
    await expect(kenny.locator("#travel-smarts").getByRole("checkbox")).toHaveCount(3);
    await kenny.locator("#travel-smarts").getByRole("button", { name: "Save" }).click();
    await expect(kenny.locator("#travel-smarts").getByRole("status").filter({ hasText: "Saved." })).toBeVisible();
    await kenny.goto(tipDay);
    await expect(visible(kenny, "Be at the airport by 5:50am.")).toBeVisible();
  });
});
