import AxeBuilder from "@axe-core/playwright";
import type { BrowserContext, Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { DECEMBER_TRIP, LISBON_TRIP } from "./trips";

const TRIP = `/trips/${DECEMBER_TRIP}`;
const LINE = /^No connection\. Showing what loaded at (\d{1,2}:\d{2}(am|pm)|noon|midnight)\.$/;
const NOT_SAVED = "May not have saved. No connection. Your changes are still here.";
const DAY_MS = 86400_000;
const OWN_TRIP_NAME = "Keep what loaded check";
const DISMISS = /^(Both are right|I have somewhere)/;

async function ready(page: Page): Promise<void> {
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await page.reload();
  await page.waitForLoadState("networkidle");
}

async function signedIn(context: BrowserContext, next: string): Promise<Page> {
  const page = await context.newPage();
  await page.goto(`/api/dev/sign-in?as=kenny&next=${encodeURIComponent(next)}`);
  await ready(page);
  return page;
}

const dayOffset = (days: number) => new Date(Date.now() + days * DAY_MS).toISOString().slice(0, 10);

async function addStay(page: Page, trip: string, name: string, checkIn: string, checkOut: string): Promise<void> {
  await page.goto(`${trip}/add`);
  await page.getByLabel("Stay", { exact: true }).check();
  await page.getByRole("group", { name: "Is it booked?" }).getByLabel("Yes", { exact: true }).check();
  await page.locator("[name=name]").fill(name);
  await page.locator("[name=place]").fill("Hong Kong");
  await page.locator("[name=checkInDate]").fill(checkIn);
  await page.locator("[name=checkOutDate]").fill(checkOut);
  await page.getByRole("button", { name: "Add stay" }).click();
  await expect(page).toHaveURL(/added=/);
}

async function withOwnTrip(page: Page, run: (trip: string) => Promise<void>): Promise<void> {
  await page.goto("/trips/new");
  await page.getByLabel("Trip name").fill(OWN_TRIP_NAME);
  await page.getByRole("button", { name: "Create trip" }).click();
  await expect(page).toHaveURL(/\/trips\/[0-9a-f-]{36}/);
  const trip = new URL(page.url()).pathname;
  try {
    await addStay(page, trip, "Harbour Rooms", dayOffset(5), dayOffset(7));
    await addStay(page, trip, "Peak Lodge", dayOffset(6), dayOffset(8));
    await addStay(page, trip, "Kowloon Inn", dayOffset(9), dayOffset(11));
    await run(trip);
  } finally {
    await page.context().setOffline(false);
    await page.context().unrouteAll();
    await page.goto(`${trip}/settings/delete`);
    await page.getByLabel("Type the trip name to confirm").fill(OWN_TRIP_NAME);
    await page.getByRole("button", { name: "Delete trip" }).click();
    await expect(page).not.toHaveURL(new RegExp(trip));
  }
}

const line = (page: Page) => page.getByRole("status").filter({ hasText: /^No connection/ });
const nav = (page: Page) => page.getByRole("navigation", { name: "Trip" });

async function expectTripStillThere(page: Page): Promise<void> {
  await expect(page.getByRole("heading", { name: "Asia, December 2026" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Trip at a glance" })).toBeVisible();
  const days = page.getByRole("navigation", { name: "Days of the trip" });
  await expect(days).toBeVisible();
  await expect(days.getByRole("link", { name: /sleeping in Tokyo/ }).first()).toBeVisible();
}

test("a failed navigation offline leaves the trip on screen with a quiet line, and coming back online refreshes once and clears it", async ({ context }) => {
  const page = await signedIn(context, TRIP);
  await context.setOffline(true);
  await page.getByRole("navigation", { name: "Days of the trip" }).locator("a[href]:not([aria-current])").nth(1).click();

  await expect(line(page).locator("span")).toHaveText(LINE);
  await expectTripStillThere(page);
  const retry = line(page).getByRole("button", { name: "Try again" });
  expect((await retry.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  const lineBox = await line(page).boundingBox();
  const headingBox = await page.getByRole("heading", { name: "Asia, December 2026" }).boundingBox();
  expect((lineBox?.y ?? 0) + (lineBox?.height ?? 0)).toBeLessThanOrEqual(headingBox?.y ?? 0);
  expect(await line(page).evaluate((el) => getComputedStyle(el).position)).not.toBe("fixed");

  const refreshes: string[] = [];
  page.on("request", (request) => {
    const headers = request.headers();
    if (headers["rsc"] === "1" && !headers["next-router-prefetch"]) refreshes.push(request.url());
  });
  await context.setOffline(false);
  await expect.poll(() => refreshes.length).toBeGreaterThan(0);
  await expect(line(page)).toHaveCount(0);
  await expectTripStillThere(page);
  await page.waitForTimeout(5000);
  expect(refreshes).toHaveLength(1);
});

test("dismissing a check offline keeps the trip and the check, with the line and the not saved words", async ({ context }) => {
  const page = await signedIn(context, "/");
  await withOwnTrip(page, async (trip) => {
    await page.goto(trip);
    await page.setViewportSize({ width: 1280, height: 900 });
    const panel = page.locator("section").filter({ has: page.getByRole("heading", { name: "Worth a look" }) }).filter({ visible: true }).first();
    const dismissals = panel.getByRole("button", { name: DISMISS });
    await expect(dismissals.first()).toBeVisible();
    const before = await dismissals.count();
    await context.setOffline(true);
    await dismissals.first().click();

    await expect(page.getByRole("alert").filter({ hasText: NOT_SAVED })).toBeVisible();
    await expect(line(page).locator("span")).toHaveText(LINE);
    await expect(page.getByRole("heading", { name: OWN_TRIP_NAME })).toBeVisible();
    await expect(page.getByText("Sleeping in", { exact: true }).first()).toBeVisible();
    await expect(dismissals).toHaveCount(before);
  });
});

test("dismissing a check on Deadlines at 390 with the server unreachable keeps the check, with the line and the not saved words", async ({ context }) => {
  const page = await signedIn(context, "/");
  await withOwnTrip(page, async (trip) => {
    await page.goto(`${trip}/deadlines`);
    await page.waitForLoadState("networkidle");
    const dismissals = page.getByRole("button", { name: DISMISS });
    await expect(dismissals.first()).toBeVisible();
    const before = await dismissals.count();
    await context.setOffline(true);
    await dismissals.first().click();

    await expect(page.getByRole("alert").filter({ hasText: NOT_SAVED })).toBeVisible();
    await expect(line(page).locator("span")).toHaveText(LINE);
    await expect(page.getByRole("heading", { name: "Deadlines and checks" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Worth a look" })).toBeVisible();
    await expect(dismissals).toHaveCount(before);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  });
});

for (const width of [320, 390]) {
  for (const colorScheme of ["light", "dark"] as const) {
    test(`the no connection line is axe clean at ${width} wide in ${colorScheme}`, async ({ context }) => {
      const page = await signedIn(context, TRIP);
      await page.setViewportSize({ width, height: 800 });
      await page.emulateMedia({ colorScheme });
      await context.setOffline(true);
      await expect(line(page).locator("span")).toHaveText(LINE);
      const results = await new AxeBuilder({ page }).analyze();
      expect(results.violations.filter((v) => v.impact === "serious" || v.impact === "critical")).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    });
  }
}

test("pages seen this session still show offline, from the router cache", async ({ context }) => {
  test.skip(process.env.E2E_PRODUCTION_BUILD !== "1", "Next turns prefetching off in dev, so only a production build knows the trip page's route tree.");
  const page = await signedIn(context, TRIP);
  await nav(page).getByRole("link", { name: /^Deadlines/ }).click();
  await expect(page.getByRole("heading", { name: "Deadlines and checks" })).toBeVisible();
  await nav(page).getByRole("link", { name: "Trip", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Trip at a glance" })).toBeVisible();
  await nav(page).getByRole("link", { name: /^Deadlines/ }).click();
  await expect(page.getByRole("heading", { name: "Deadlines and checks" })).toBeVisible();
  await page.waitForLoadState("networkidle");

  await context.setOffline(true);
  await nav(page).getByRole("link", { name: "Trip", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`${TRIP}$`));
  await expectTripStillThere(page);
  await nav(page).getByRole("link", { name: /^Deadlines/ }).click();
  await expect(page).toHaveURL(/\/deadlines$/);
  await expect(page.getByRole("heading", { name: "Deadlines and checks" })).toBeVisible();
});

test("a page never seen keeps the current page on a tap, and shows the offline page on a fresh load", async ({ context }) => {
  const page = await signedIn(context, TRIP);
  await context.setOffline(true);
  await nav(page).getByRole("link", { name: "Ideas", exact: true }).click();
  await expect(line(page).locator("span")).toHaveText(LINE);
  await expectTripStillThere(page);

  await expect(async () => {
    await page.goto(`${TRIP}/ideas`);
  }).toPass({ timeout: 15_000 });
  await expect(page.getByRole("heading", { level: 1, name: "Your trip can't load right now." })).toBeVisible();
  await expect(page.getByText("Asia, December 2026")).toHaveCount(0);
});

test("a form sent offline stays open with what was typed and says it was not saved", async ({ context }) => {
  const page = await signedIn(context, `${TRIP}/ideas`);
  await page.getByRole("button", { name: "Add an idea" }).click();
  await page.getByLabel("What").fill("Tsukiji outer market breakfast");
  await page.getByLabel("Where").fill("Tokyo");
  await context.setOffline(true);
  await page.getByRole("button", { name: "Add idea" }).click();

  await expect(page.getByRole("alert").filter({ hasText: NOT_SAVED })).toBeVisible();
  await expect(page.getByLabel("What")).toHaveValue("Tsukiji outer market breakfast");
  await expect(page.getByLabel("Where")).toHaveValue("Tokyo");
  await expect(line(page)).toBeVisible();
});

test("a slow navigation keeps the old page with a small loading cue, and is not called offline", async ({ context }) => {
  const page = await signedIn(context, TRIP);
  await context.route("**/deadlines**", async (route) => {
    if (route.request().headers()["rsc"] === "1") await new Promise((resolve) => setTimeout(resolve, 4000));
    await route.continue();
  });
  await nav(page).getByRole("link", { name: /^Deadlines/ }).click();
  await expect(page.locator('[aria-hidden="true"][class*="cue"]')).toBeVisible();
  await expectTripStillThere(page);
  await expect(line(page)).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Deadlines and checks" })).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('[class*="cue"]')).toHaveCount(0);
});

test("a connection that fails while the phone still says online shows the line from the service worker's message alone, and Try again brings the page back", async ({ context }) => {
  await context.addInitScript(() => {
    window.addEventListener("offline", (event) => event.stopImmediatePropagation(), { capture: true });
    Object.defineProperty(Navigator.prototype, "onLine", { get: () => true });
  });
  const page = await signedIn(context, TRIP);
  await context.setOffline(true);
  await nav(page).getByRole("link", { name: /^Deadlines/ }).click();

  await expect(line(page).locator("span")).toHaveText(LINE);
  expect(await page.evaluate(() => navigator.onLine)).toBe(true);
  await expectTripStillThere(page);
  await expect(page.getByText("Your trip can't load right now.")).toHaveCount(0);

  await context.setOffline(false);
  await line(page).getByRole("button", { name: "Try again" }).click();
  await expect(line(page)).toHaveCount(0);
  await expectTripStillThere(page);
});

test("a share link visitor at 390 keeps the trip on a failed tap, with the line", async ({ context, browser }) => {
  const owner = await signedIn(context, `${TRIP}/share`);
  const link = owner.getByRole("switch", { name: /Anyone with the link can see this trip/ });
  if (await link.isChecked()) {
    await link.click();
    await expect(link).not.toBeChecked();
  }
  await link.click();
  await expect(link).toBeChecked();
  const url = new URL(await owner.getByLabel("Link for family and friends").inputValue()).pathname;

  const visitorContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    const visitor = await visitorContext.newPage();
    const response = await visitor.goto(url);
    expect(response?.headers()["referrer-policy"]).toBe("same-origin");
    await ready(visitor);
    await expect(visitor.getByRole("heading", { name: "Asia, December 2026" })).toBeVisible();
    const day = visitor.getByRole("navigation", { name: "Days of the trip", exact: true }).locator("a[href]:not([aria-current])").nth(1);
    await expect(day).toBeVisible();

    const before = visitor.url();
    const target = new URL((await day.getAttribute("href")) ?? "", before).href;
    const fallback = visitor.waitForRequest((request) => request.isNavigationRequest() && request.url() === target);
    await visitorContext.setOffline(true);
    await day.click();
    await (await fallback).response();
    await expect(line(visitor).locator("span")).toHaveText(LINE);
    expect(visitor.url()).toBe(before);
    await expect(visitor.getByRole("heading", { name: "Asia, December 2026" })).toBeVisible();
    await expect(visitor.getByText("Your trip can't load right now.")).toHaveCount(0);
  } finally {
    await visitorContext.close();
  }
});

test("when one tab signs out and another account signs in, the other tab reloads and never shows the first account's pages", async ({ context }) => {
  const LISBON = `/trips/${LISBON_TRIP}`;
  const first = await signedIn(context, "/");
  const second = await context.newPage();
  await second.goto(LISBON);
  await expect(second.getByRole("heading", { name: "Lisbon, someday" })).toBeVisible();
  await nav(second).getByRole("link", { name: /^Deadlines/ }).click();
  await expect(second.getByRole("heading", { name: "Deadlines and checks" })).toBeVisible();
  await nav(second).getByRole("link", { name: "Trip", exact: true }).click();
  await expect(second.getByRole("heading", { name: "Lisbon, someday" })).toBeVisible();
  await second.evaluate(() => Object.assign(window, { sameDocument: true }));

  await first.getByRole("button", { name: "Sign out" }).click();
  await expect(first).toHaveURL(/\/sign-in/);
  await expect(second).toHaveURL(/\/sign-in/);
  expect(await second.evaluate(() => "sameDocument" in window)).toBe(false);

  const jacob = first.getByRole("link", { name: /^Continue as Jacob/ });
  if (await jacob.count()) await jacob.click();
  else await first.goto("/api/dev/sign-in?as=jacob&next=/");
  await expect(first.getByRole("heading", { name: "Your trips" })).toBeVisible();

  await second.waitForLoadState("networkidle");
  await expect(second.getByText("Lisbon, someday")).toHaveCount(0);
  await expect(second.getByRole("heading", { name: "Deadlines and checks" })).toHaveCount(0);
  await second.goto(LISBON);
  await expect(second.getByText("Lisbon, someday")).toHaveCount(0);
});
