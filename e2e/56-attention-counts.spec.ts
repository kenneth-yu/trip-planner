import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { DECEMBER_TRIP } from "./trips";

const TRIP = `/trips/${DECEMBER_TRIP}`;
const DEADLINES = `${TRIP}/deadlines`;
const DAY_MS = 86400_000;

const dayOffset = (days: number) => new Date(Date.now() + days * DAY_MS).toISOString().slice(0, 10);

async function addStay(page: Page, stay: { name: string; checkIn: string; checkOut: string; cancelBy: string }, trip = TRIP): Promise<void> {
  await page.goto(`${trip}/add`);
  await page.getByLabel("Stay", { exact: true }).check();
  await page.getByRole("group", { name: "Is it booked?" }).getByLabel("Yes", { exact: true }).check();
  await page.locator("[name=name]").fill(stay.name);
  await page.locator("[name=place]").fill("Hong Kong");
  await page.locator("[name=checkInDate]").fill(stay.checkIn);
  await page.locator("[name=checkOutDate]").fill(stay.checkOut);
  const more = page.getByRole("button", { name: "More details" });
  if (await more.count()) await more.click();
  await page.locator("[name=deadlineDate]").fill(stay.cancelBy);
  await page.getByRole("button", { name: "Add stay" }).click();
  await expect(page).toHaveURL(/added=/);
}

const navOf = (page: Page) => page.getByRole("navigation", { name: "Trip", exact: true });
const newLink = (page: Page) => navOf(page).getByRole("link", { name: /^Deadlines, (\d|9\+) new$/ });
const plainLink = (page: Page) => navOf(page).getByRole("link", { name: "Deadlines", exact: true });

async function sectionCount(page: Page, title: string): Promise<number> {
  const heading = page.getByRole("heading", { level: 2, name: new RegExp(`^${title}( \\d+)?$`) });
  if ((await heading.count()) === 0) return 0;
  return Number(/(\d+)$/.exec((await heading.innerText()).trim())?.[1] ?? 0);
}

async function expectCount(page: Page, title: string, expected: number): Promise<void> {
  await expect.poll(() => sectionCount(page, title)).toBe(expected);
}

async function seriousViolations(page: Page) {
  const results = await new AxeBuilder({ page }).analyze();
  return results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
}

async function undersizedTargets(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    for (const el of Array.from(document.querySelectorAll("nav a[href], nav summary"))) {
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) continue;
      if (rect.height < 44 || rect.width < 44) out.push(`${el.textContent}: ${rect.width}x${rect.height}`);
    }
    return out;
  });
}

test.describe.configure({ mode: "serial" });

const CALENDAR = [
  "BEGIN:VCALENDAR",
  "VERSION:2.0",
  "PRODID:-//e2e//EN",
  "BEGIN:VEVENT",
  "UID:e2e-attention-inbox-1@example.test",
  "DTSTART;TZID=Asia/Hong_Kong:20261214T190000",
  "DTEND;TZID=Asia/Hong_Kong:20261214T210000",
  "SUMMARY:Dinner at Tim Ho Wan",
  "END:VEVENT",
  "END:VCALENDAR",
].join("\r\n");

async function expectOneRow(page: Page, label: string): Promise<void> {
  const nav = navOf(page);
  const more = nav.locator("summary");
  for (const width of [320, 341, 361, 390, 410, 420, 440]) {
    await page.setViewportSize({ width, height: 800 });
    const navBox = await nav.boundingBox();
    const moreBox = await more.boundingBox();
    if (!navBox || !moreBox) throw new Error("The trip nav or its More is not on the page.");
    const row = { height: navBox.height, navRight: navBox.x + navBox.width, moreRight: moreBox.x + moreBox.width };
    expect(row.height, `${label} at ${width}`).toBeLessThan(88);
    expect(row.moreRight, `${label} at ${width}`).toBeLessThanOrEqual(row.navRight);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    expect(await undersizedTargets(page)).toEqual([]);
    await expect(nav.getByRole("link", { name: /^Inbox/ })).toHaveCount(0);
    await expect(more).toHaveAccessibleName(/^More ?, Inbox \(1\)$/);
    expect(await more.evaluate((el) => getComputedStyle(el, "::after").content)).not.toBe("none");
  }
  expect(await seriousViolations(page)).toEqual([]);
}

const OWN_TRIP_NAME = "Hong Kong nav check";
const STAYS_ON_ONE_NIGHT_FOR_15_NEW = 5;

async function ownTrip(page: Page): Promise<string> {
  await page.goto("/trips/new");
  await page.getByLabel("Trip name").fill(OWN_TRIP_NAME);
  await page.getByRole("button", { name: "Create trip" }).click();
  await expect(page).toHaveURL(/\/trips\/[0-9a-f-]{36}/);
  return new URL(page.url()).pathname;
}

async function deleteTrip(page: Page, trip: string): Promise<void> {
  await page.goto(`${trip}/settings/delete`);
  await page.getByLabel("Type the trip name to confirm").fill(OWN_TRIP_NAME);
  await page.getByRole("button", { name: "Delete trip" }).click();
  await expect(page).not.toHaveURL(new RegExp(trip));
}

test("with an Inbox entry waiting and Deadlines at 9+ (in bold on Deadlines, with mark-seen held back), the nav stays one row from 320 to 440 wide", async ({ pageSignedInAs }) => {
  const jacob = await pageSignedInAs("jacob", "/");
  const trip = await ownTrip(jacob);
  try {
    const deadlines = `${trip}/deadlines`;
    const pill = newLink(jacob).locator("span[aria-hidden]");
    await jacob.goto(trip);
    await expect(newLink(jacob)).toHaveCount(0);
    for (let n = 1; n <= STAYS_ON_ONE_NIGHT_FOR_15_NEW; n++) {
      await addStay(jacob, { name: `Harbour Rooms ${n}`, checkIn: "2026-12-14", checkOut: "2026-12-15", cancelBy: dayOffset(6) }, trip);
    }
    await jacob.goto(trip);
    await expect(pill).toHaveText("9+");

    await jacob.goto(`${trip}/import`);
    const file = jacob.getByRole("form", { name: "File or link import" });
    await file.getByLabel("Or choose a file (.eml or .ics)").setInputFiles({ name: "hk.ics", mimeType: "text/calendar", buffer: Buffer.from(CALENDAR) });
    await file.getByRole("button", { name: "Import file" }).click();
    await expect(jacob).toHaveURL(new RegExp(`${trip}/inbox`));

    await jacob.goto(trip);
    await expect(pill).toHaveText("9+");
    await expectOneRow(jacob, "trip page");

    await jacob.route(`**${deadlines}`, (route) => (route.request().method() === "POST" ? route.abort() : route.continue()));
    await jacob.goto(deadlines);
    await expect(pill).toHaveText("9+");
    await expect(newLink(jacob)).toHaveCSS("font-weight", "700");
    await expectOneRow(jacob, "Deadlines page");
    await jacob.unroute(`**${deadlines}`);

    await jacob.setViewportSize({ width: 600, height: 800 });
    await expect(navOf(jacob).getByRole("link", { name: "Inbox (1)" })).toBeVisible();
    expect((await navOf(jacob).boundingBox())?.height).toBeLessThan(88);

    await jacob.goto(`${trip}/inbox`);
    await jacob.getByRole("button", { name: "Discard" }).click();
    await expect(navOf(jacob).getByRole("link", { name: /^Inbox/ })).toHaveCount(0);
  } finally {
    await deleteTrip(jacob, trip);
  }
});

test("the Deadlines nav item counts what is new to each person and clears once they have seen the page", async ({ pageSignedInAs }) => {
  const kenny = await pageSignedInAs("kenny", TRIP);
  await addStay(kenny, { name: "Hotel Panorama Kowloon", checkIn: "2026-12-14", checkOut: "2026-12-15", cancelBy: dayOffset(2) });
  await kenny.goto(TRIP);
  await expect(newLink(kenny)).toBeVisible();
  await expect(newLink(kenny).locator("span[aria-hidden]")).toHaveText(/^([1-9]|9\+)$/);

  for (const width of [320, 390]) {
    await kenny.setViewportSize({ width, height: 800 });
    expect((await navOf(kenny).boundingBox())?.height).toBeLessThan(88);
    expect(await kenny.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    expect(await undersizedTargets(kenny)).toEqual([]);
    expect(await seriousViolations(kenny)).toEqual([]);
  }

  const jacob = await pageSignedInAs("jacob", TRIP);
  await expect(newLink(jacob)).toBeVisible();

  await newLink(kenny).click();
  await expect(kenny).toHaveURL(new RegExp(`${DEADLINES}$`));
  await expect(plainLink(kenny)).toBeVisible();
  await kenny.goto(TRIP);
  await expect(plainLink(kenny)).toBeVisible();
  await expect(newLink(kenny)).toHaveCount(0);
  await kenny.reload();
  await expect(newLink(kenny)).toHaveCount(0);

  await jacob.reload();
  await expect(newLink(jacob)).toBeVisible();
  await jacob.goto(DEADLINES);
  await expect(plainLink(jacob)).toBeVisible();

  await addStay(kenny, { name: "Sheung Wan Rooms", checkIn: "2026-12-15", checkOut: "2026-12-16", cancelBy: dayOffset(8) });
  await kenny.goto(TRIP);
  await expect(newLink(kenny)).toBeVisible();
});

test("each section on Deadlines shows its open count, and Done and Undo move it", async ({ pageSignedInAs }) => {
  const kenny = await pageSignedInAs("kenny", DEADLINES);
  await expect(kenny.getByRole("heading", { level: 2, name: /^Worth a look \d+$/ })).toBeVisible();
  await expect(kenny.getByRole("heading", { level: 2, name: /^Decide soon \d+$/ })).toBeVisible();
  const soon = await sectionCount(kenny, "Decide soon");
  const worth = await sectionCount(kenny, "Worth a look");
  const later = await sectionCount(kenny, "Later");
  expect(soon).toBeGreaterThan(0);
  expect(worth).toBeGreaterThan(0);
  expect(later).toBeGreaterThan(0);

  const check = kenny.getByRole("listitem").filter({ hasText: "Two stays overlap" }).first();
  await check.getByRole("button", { name: /^Both are right: Two stays overlap/ }).click();
  await expect(kenny.getByRole("status").filter({ hasText: "Marked as fine." })).toBeVisible();
  await expectCount(kenny, "Worth a look", worth - 1);
  await kenny.getByRole("button", { name: "Undo" }).first().click();
  await expectCount(kenny, "Worth a look", worth);

  const deadline = kenny.getByRole("listitem").filter({ hasText: "Hotel Panorama Kowloon" }).first();
  const done = deadline.getByRole("button", { name: /^Decided: Hotel Panorama Kowloon/ });
  expect((await done.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  await done.click();
  await expect(kenny.getByRole("status").filter({ hasText: "Marked as decided." })).toBeVisible();
  await expectCount(kenny, "Decide soon", soon - 1);
  await expect(kenny.getByRole("button", { name: "Undo" }).first()).toBeFocused();
  await kenny.getByRole("button", { name: "Undo" }).first().click();
  await expectCount(kenny, "Decide soon", soon);

  await done.click();
  await expectCount(kenny, "Decide soon", soon - 1);
  await kenny.goto(DEADLINES);
  await expectCount(kenny, "Decide soon", soon - 1);
  const folded = kenny.getByText("Done or passed", { exact: true });
  await folded.click();
  await expect(kenny.getByText("Marked as decided.", { exact: true })).toBeVisible();
  await kenny.getByRole("button", { name: /^Undo: Hotel Panorama Kowloon/ }).click();
  await expectCount(kenny, "Decide soon", soon);
  await kenny.goto(DEADLINES);
  await expectCount(kenny, "Decide soon", soon);
});

test("the other editor has the same counts and Done buttons for the same deadlines", async ({ pageSignedInAs }) => {
  const jacob = await pageSignedInAs("jacob", DEADLINES);
  await expect(jacob.getByRole("button", { name: /^Decided: Hotel Panorama Kowloon/ })).toBeVisible();
  await expect(jacob.getByRole("heading", { level: 2, name: /^Decide soon \d+$/ })).toBeVisible();
});

for (const scheme of ["light", "dark"] as const) {
  for (const width of [320, 390]) {
    test(`Deadlines at ${width} wide in ${scheme}: counts in the nav and on the page, one nav line, axe clean`, async ({ pageSignedInAs }) => {
      const kenny = await pageSignedInAs("kenny", TRIP);
      await kenny.emulateMedia({ colorScheme: scheme });
      await kenny.setViewportSize({ width, height: 800 });
      await addStay(kenny, { name: `Hotel Soon ${scheme} ${width}`, checkIn: "2026-12-14", checkOut: "2026-12-15", cancelBy: dayOffset(1) });
      await kenny.goto(TRIP);
      const link = newLink(kenny);
      await expect(link).toBeVisible();
      const pill = link.locator("span[aria-hidden]");
      const colors = await pill.evaluate((el) => ({ pill: getComputedStyle(el).color, text: getComputedStyle(el.parentElement ?? el).color, bg: getComputedStyle(el).backgroundColor }));
      expect(colors.bg).not.toBe("rgba(0, 0, 0, 0)");
      expect(colors.pill).not.toBe(colors.text);
      expect((await navOf(kenny).boundingBox())?.height).toBeLessThan(88);
      expect(await seriousViolations(kenny)).toEqual([]);
      await link.click();
      await expect(plainLink(kenny)).toBeVisible();
      expect((await navOf(kenny).boundingBox())?.height).toBeLessThan(88);
      expect(await undersizedTargets(kenny)).toEqual([]);
      expect(await seriousViolations(kenny)).toEqual([]);
    });
  }
}

