import AxeBuilder from "@axe-core/playwright";
import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { DECEMBER_TRIP } from "./trips";

test.setTimeout(240_000);

const RESOL_UENO_LAST = "00000000-0000-4000-8400-000000000012";
const BAGS = /hours between check-out and leaving\. Store your bags\?/;
const day15 = `/trips/${DECEMBER_TRIP}?day=2026-12-15`;

async function expectNoSeriousViolations(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations.filter((v) => v.impact === "serious" || v.impact === "critical")).toEqual([]);
}

async function expectTapTarget(target: Locator): Promise<void> {
  const box = await target.boundingBox();
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  expect(box?.width ?? 0).toBeGreaterThanOrEqual(44);
}

const bagsTip = (page: Page) => page.getByRole("note", { name: "Tip" }).filter({ hasText: BAGS }).filter({ visible: true }).first();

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

async function setCheckOut(page: Page, time: string): Promise<void> {
  await page.goto(`/trips/${DECEMBER_TRIP}/items/${RESOL_UENO_LAST}/edit`);
  await page.locator("[name=checkOutTime]").fill(time);
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page).toHaveURL(/\/items\/[0-9a-f-]+$/);
}

test("Got it hides the Dec 15 Store your bags? tip for Kenny only, Undo and Show again bring it back, and a new check-out time brings it back too", async ({ pageSignedInAs }) => {
  const kenny = await pageSignedInAs("kenny", day15);
  const jacob = await pageSignedInAs("jacob", day15);
  await kenny.goto(`/trips/${DECEMBER_TRIP}/items/${RESOL_UENO_LAST}/edit`);
  const before = await kenny.locator("[name=checkOutTime]").inputValue();
  try {
    await setCheckOut(kenny, "17:00");
    await kenny.goto(day15);
    await bagsTipFlow(kenny, jacob);
  } finally {
    await setCheckOut(kenny, before);
  }
});

async function bagsTipFlow(kenny: Page, jacob: Page): Promise<void> {
  await jacob.reload();
  await expect(bagsTip(kenny)).toBeVisible();

  const gotIt = bagsTip(kenny).getByRole("button", { name: /^Got it: \d+ hours between check-out and leaving/ });
  await expect(gotIt).toBeVisible();
  await expectTapTarget(gotIt);
  await expectNoSeriousViolations(kenny);
  await gotIt.click();
  const hidden = kenny.getByRole("status").filter({ hasText: /^Hidden\./ }).filter({ visible: true });
  await expect(hidden).toBeVisible();
  const undo = hidden.getByRole("button", { name: /^Undo: \d+ hours between check-out/ });
  await expect(undo).toBeFocused();
  await expectTapTarget(undo);
  await expectNoSeriousViolations(kenny);
  await undo.click();
  await expect(bagsTip(kenny)).toBeVisible();
  await expect(bagsTip(kenny).getByRole("button", { name: /^Got it:/ })).toBeFocused();

  await bagsTip(kenny).getByRole("button", { name: /^Got it:/ }).click();
  await expect(hidden).toBeVisible();
  await kenny.reload();
  await expect(kenny.getByText(BAGS)).toHaveCount(0);
  await jacob.reload();
  await expect(bagsTip(jacob)).toBeVisible();

  await kenny.goto(`/trips/${DECEMBER_TRIP}/deadlines`);
  const folded = kenny.getByText(/^Hidden \(\d+\)$/);
  await folded.click();
  const entry = kenny.getByRole("listitem").filter({ hasText: BAGS });
  await expect(entry.getByText("Hidden for you.")).toBeVisible();
  await expectNoSeriousViolations(kenny);
  await entry.getByRole("button", { name: "Show again" }).click();
  await expect(entry.getByRole("status").filter({ hasText: "Showing again." })).toBeVisible();
  await kenny.goto(day15);
  await expect(bagsTip(kenny)).toBeVisible();

  await bagsTip(kenny).getByRole("button", { name: /^Got it:/ }).click();
  await expect(hidden).toBeVisible();
  await setCheckOut(kenny, "17:30");
  await kenny.goto(day15);
  await expect(bagsTip(kenny)).toBeVisible();
}

test("a Where you'll sleep hint and warning dismiss the same way, and leave after 10 seconds", async ({ pageSignedInAs, browser }) => {
  const name = "Hong Kong, dismissed";
  const kenny = await pageSignedInAs("kenny", "/trips/new");
  await kenny.getByLabel("Trip name").fill(name);
  await kenny.getByRole("button", { name: "Create trip" }).click();
  await expect(kenny).toHaveURL(/\/trips\/[0-9a-f-]{36}/);
  const trip = new URL(kenny.url()).pathname;
  try {
    await addFlight(kenny, trip, { number: "CX845", date: "2027-01-15", from: "JFK", to: "HKG", departs: "09:00", arrives: "14:00" });
    await addFlight(kenny, trip, { number: "CX846", date: "2027-01-27", from: "HKG", to: "JFK", departs: "16:00", arrives: "18:30" });
    await kenny.goto(trip);
    const hint = "Not Fri Jan 15: you're on the plane.";
    await expect(kenny.getByText(hint).filter({ visible: true })).toBeVisible();
    const gotIt = kenny.getByRole("button", { name: "Got it: Not Fri Jan 15: you're on the plane" }).filter({ visible: true });
    await expectTapTarget(gotIt);
    await expectNoSeriousViolations(kenny);
    await gotIt.click();
    const hidden = kenny.getByRole("status").filter({ hasText: /^Hidden\./ }).filter({ visible: true });
    await expect(hidden).toBeVisible();
    await expect(hidden).toHaveCount(0, { timeout: 15_000 });
    await expect(kenny.getByText(hint).filter({ visible: true })).toHaveCount(0);
    await kenny.reload();
    await expect(kenny.getByText(hint).filter({ visible: true })).toHaveCount(0);

    await kenny.getByText("Night by night").filter({ visible: true }).first().click();
    const warning = kenny.getByRole("button", { name: /^Got it: Check-out is usually 11:00am/ }).filter({ visible: true });
    await warning.click();
    await expect(hidden).toBeVisible();
    await kenny.reload();
    await expect(kenny.getByText(/Ask for a late check-out/).filter({ visible: true })).toHaveCount(0);

    await kenny.goto(`${trip}/deadlines`);
    await kenny.getByText(/^Hidden \(2\)$/).click();
    const entry = kenny.getByRole("listitem").filter({ hasText: hint });
    await expect(entry.getByText("Hidden for you.")).toBeVisible();
    await expectNoSeriousViolations(kenny);
    await entry.getByRole("button", { name: "Show again" }).click();
    await expect(entry.getByRole("status").filter({ hasText: "Showing again." })).toBeVisible();
    await kenny.goto(trip);
    await expect(kenny.getByText(hint).filter({ visible: true })).toBeVisible();

    const needStay = /^You need a place to stay: \d+ nights?$/;
    await expect(kenny.getByText(needStay).filter({ visible: true }).first()).toBeVisible();
    await kenny.goto(`${trip}/share`);
    const toggle = kenny.getByRole("switch", { name: /Anyone with the link can see this trip/ });
    await toggle.click();
    await expect(toggle).toBeChecked();
    const link = new URL(await kenny.getByLabel("Link for family and friends").inputValue()).pathname;
    const visitor = await browser.newContext();
    const guest = await visitor.newPage();
    await guest.goto(`${link}?view=grid`);
    await expect(guest.getByText("Need a bed").first()).toBeAttached();

    const somewhere = kenny.getByRole("button", { name: /^I have somewhere: Nowhere booked/ });
    await kenny.goto(`${trip}/deadlines`);
    while ((await somewhere.count()) > 0) {
      await somewhere.first().click();
      await expect(kenny.getByRole("button", { name: "Undo" }).first()).toBeFocused();
      await kenny.reload();
    }
    await kenny.goto(trip);
    await expect(kenny.getByText(needStay)).toHaveCount(0);
    await expect(kenny.getByText("Nowhere booked", { exact: true })).toHaveCount(0);
    await expectNoSeriousViolations(kenny);
    await guest.goto(`${link}?view=grid`);
    await expect(guest.getByText("Need a bed")).toHaveCount(0);
    await visitor.close();

    await kenny.goto(`${trip}/deadlines`);
    await kenny.getByText(/^Hidden \(\d+\)$/).click();
    const night = kenny.getByRole("listitem").filter({ hasText: /^Nowhere booked for the night of/ }).first();
    await night.getByRole("button", { name: "Show again" }).click();
    await expect(night.getByRole("status").filter({ hasText: "Showing again." })).toBeVisible();
    await kenny.goto(trip);
    await expect(kenny.getByText("You need a place to stay: 1 night").filter({ visible: true }).first()).toBeVisible();
  } finally {
    await kenny.goto(`${trip}/settings/delete`);
    await kenny.getByLabel("Type the trip name to confirm").fill(name);
    await kenny.getByRole("button", { name: "Delete trip" }).click();
    await expect(kenny).not.toHaveURL(new RegExp(trip));
  }
});
