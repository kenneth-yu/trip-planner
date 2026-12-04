import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { DECEMBER_TRIP } from "./trips";

const PACKED_TRIP = "00000000-0000-4000-8300-000000000103";
const PACKED_FIRST_DAY = `/trips/${PACKED_TRIP}?day=2027-03-07`;

const stripOf = (page: Page) => page.getByRole("navigation", { name: "Days of the trip" });
const chipFor = (page: Page, day: string) => stripOf(page).locator(`a[href$="day=${day}"]`);

async function gapUnderStrip(strip: Locator, target: Locator): Promise<number | null> {
  const stripBox = await strip.boundingBox();
  const targetBox = await target.boundingBox();
  if (!stripBox || !targetBox) return null;
  return targetBox.y - (stripBox.y + stripBox.height);
}

function settledScroll(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        let last = window.scrollY;
        let still = 0;
        const tick = () => {
          const y = window.scrollY;
          still = y === last ? still + 1 : 0;
          last = y;
          if (still >= 12) resolve(Math.round(y));
          else requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      }),
  );
}

function atPageEnd(page: Page): Promise<boolean> {
  return page.evaluate(() => window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2);
}

test("tapping a day keeps the chosen day just under the strip, with its rows in view", async ({ pageSignedInAs }) => {
  const page = await pageSignedInAs("kenny", PACKED_FIRST_DAY);
  const strip = stripOf(page);
  await expect(strip).toBeVisible();
  await chipFor(page, "2027-03-10").click();
  await expect(page).toHaveURL(/day=2027-03-10/);
  const panel = page.locator("#day-panel");
  await expect
    .poll(async () => {
      const gap = await gapUnderStrip(strip, panel);
      if (gap === null) return false;
      return gap >= 0 && (gap < 24 || (await atPageEnd(page)));
    })
    .toBe(true);
  await expect(strip).toBeInViewport();
  await expect(panel.locator("summary").first()).toContainText("Wed Mar 10");
  await expect(panel.locator("summary").first()).toBeInViewport();
  await expect(panel.locator("a").first()).toBeInViewport();
});

function newYorkDate(daysFromToday: number): string {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
  const ms = Date.parse(`${today}T00:00:00Z`) + daysFromToday * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}

async function backAndForwardReturnToTheirPlaces(page: Page, day: string): Promise<void> {
  const strip = stripOf(page);
  const first = await strip.locator("[aria-current=date]").getAttribute("aria-label");
  const startUrl = page.url();
  const scrollY = () => page.evaluate(() => Math.round(window.scrollY));
  await chipFor(page, day).scrollIntoViewIfNeeded();
  const before = await settledScroll(page);
  const room = (await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight)) - before;
  expect(room, "the page can scroll on past the strip").toBeGreaterThan(60);
  const step = Math.min(120, Math.floor(room / 3));
  await page.mouse.wheel(0, step);
  await expect.poll(scrollY).toBeGreaterThan(before + step / 2);
  const earlier = await settledScroll(page);
  await chipFor(page, day).click();
  await expect(page).toHaveURL(new RegExp(`day=${day}`));
  await page.mouse.wheel(0, 400);
  await expect(strip).toBeInViewport();
  await expect.poll(scrollY).toBeGreaterThan(earlier + step / 2);
  const later = await settledScroll(page);
  await page.goBack();
  await expect(page).toHaveURL(startUrl);
  await expect(strip.locator("[aria-current=date]")).toHaveAttribute("aria-label", first ?? "");
  await expect(strip).toHaveAttribute("data-scroll-restored", /\|/);
  expect(Math.abs((await settledScroll(page)) - earlier), "back returns to the place before the tap").toBeLessThanOrEqual(2);
  await page.goForward();
  await expect(page).toHaveURL(new RegExp(`day=${day}`));
  await expect(chipFor(page, day)).toHaveAttribute("aria-current", "date");
  await expect(strip).toHaveAttribute("data-scroll-restored", new RegExp(`day=${day}`));
  expect(Math.abs((await settledScroll(page)) - later), "forward returns to the place it was left").toBeLessThanOrEqual(2);
}

test("the strip stays visible while a day is read, and back and forward each return to their own place", async ({ pageSignedInAs }) => {
  const page = await pageSignedInAs("kenny", `/trips/${DECEMBER_TRIP}?day=2026-12-05`);
  await expect(stripOf(page)).toBeVisible();
  await backAndForwardReturnToTheirPlaces(page, "2026-12-13");
});

test("Forward to a day whose page is taller than the one left still returns to its place", async ({ pageSignedInAs }) => {
  const page = await pageSignedInAs("kenny", PACKED_FIRST_DAY);
  await expect(stripOf(page)).toBeVisible();
  await backAndForwardReturnToTheirPlaces(page, "2027-03-10");
});

async function deleteTrip(page: Page, trip: { url: string; name: string }): Promise<void> {
  await page.goto(`${trip.url}/settings/delete`);
  await page.getByLabel("Type the trip name to confirm").fill(trip.name);
  await page.getByRole("button", { name: "Delete trip" }).click();
  await expect(page).not.toHaveURL(new RegExp(trip.url));
}

async function bostonTripUnderWay(page: Page, plansToday = 0): Promise<{ url: string; name: string }> {
  const name = `Boston today ${Date.now().toString(36)}`;
  await page.goto("/trips/new");
  await page.getByLabel("Trip name").fill(name);
  await page.getByRole("button", { name: "Create trip" }).click();
  await expect(page).toHaveURL(/\/trips\/[0-9a-f-]{36}/);
  const tripUrl = new URL(page.url()).pathname;
  for (const flight of [
    { number: "B6415", date: newYorkDate(-1), from: "JFK", to: "BOS", departs: "09:00", arrives: "10:20" },
    { number: "B6416", date: newYorkDate(2), from: "BOS", to: "JFK", departs: "18:00", arrives: "19:25" },
  ]) {
    await page.goto(`${tripUrl}/add`);
    await page.locator("[name=flightNumber]").fill(flight.number);
    await page.locator("[name=date]").fill(flight.date);
    await page.locator("[name=from]").fill(flight.from);
    await page.locator("[name=to]").fill(flight.to);
    await page.locator("[name=departs]").fill(flight.departs);
    await page.locator("[name=arrives]").fill(flight.arrives);
    await page.getByRole("button", { name: "Add flight" }).click();
    await expect(page).toHaveURL(/added=/);
  }
  for (let n = 0; n < plansToday; n++) {
    await page.goto(`${tripUrl}/add`);
    await page.getByLabel("Plan").check();
    await page.locator("[name=title]").fill(`Boston stop ${n + 1}`);
    await page.locator("[name=place]").fill("Boston");
    await page.locator("[name=date]").fill(newYorkDate(0));
    await page.locator("[name=starts]").fill(`${String(8 + n).padStart(2, "0")}:00`);
    await page.locator("[name=ends]").fill(`${String(8 + n).padStart(2, "0")}:45`);
    await page.getByRole("button", { name: "Add plan" }).click();
    await expect(page).toHaveURL(/added=/);
  }
  return { url: tripUrl, name };
}

async function forwardOntoAPageThatGrowsLate(page: Page): Promise<{ target: number; growUp: () => Promise<void> }> {
  await expect(stripOf(page)).toBeVisible();
  await chipFor(page, "2027-03-10").click();
  await expect(page).toHaveURL(/day=2027-03-10/);
  await settledScroll(page);
  await page.mouse.wheel(0, 500);
  const target = await settledScroll(page);
  expect(target).toBeGreaterThan(100);
  await page.goBack();
  await expect(page).toHaveURL(/day=2027-03-07/);
  await page.evaluate(() => {
    const held = document.createElement("style");
    held.id = "e2e-held-back";
    held.textContent = "#day-panel { display: none; }";
    document.head.append(held);
  });
  await page.goForward();
  await expect(page).toHaveURL(/day=2027-03-10/);
  expect(await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight)).toBeLessThan(target);
  return { target, growUp: () => page.evaluate(() => document.getElementById("e2e-held-back")?.remove()) };
}

test("Forward onto a page that grows only after it is shown still returns to its place once it is tall enough", async ({ pageSignedInAs }) => {
  const page = await pageSignedInAs("kenny", PACKED_FIRST_DAY);
  const { target, growUp } = await forwardOntoAPageThatGrowsLate(page);
  await growUp();
  await expect(stripOf(page)).toHaveAttribute("data-scroll-restored", /day=2027-03-10/);
  expect(Math.abs((await settledScroll(page)) - target)).toBeLessThanOrEqual(2);
});

test("a scroll by the person while Forward waits for the page to grow, even with no wheel, touch or key, cancels the restore", async ({ pageSignedInAs }) => {
  const page = await pageSignedInAs("kenny", PACKED_FIRST_DAY);
  const { target, growUp } = await forwardOntoAPageThatGrowsLate(page);
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "auto" }));
  await growUp();
  await page.waitForTimeout(500);
  const left = await settledScroll(page);
  expect(left, "the page stays where the person scrolled").toBeLessThanOrEqual(20);
  expect(target - left).toBeGreaterThan(100);
  await expect(stripOf(page)).not.toHaveAttribute("data-scroll-restored", /\|/);
});

test("tapping the day the page opened on (today, during the trip) still lets back and forward each return to their own place", async ({ page, signIn }) => {
  await signIn("kenny", "/");
  const trip = await bostonTripUnderWay(page, 8);
  try {
    await page.goto(trip.url);
    await expect(chipFor(page, newYorkDate(0))).toHaveAttribute("aria-current", "date");
    await backAndForwardReturnToTheirPlaces(page, newYorkDate(0));
  } finally {
    await deleteTrip(page, trip);
  }
});

test("during a trip the strip opens on today, and tapping another day then Back comes back to today", async ({ page, signIn }) => {
  await signIn("kenny", "/");
  const trip = await bostonTripUnderWay(page);
  const tripUrl = trip.url;
  try {
    await page.goto(tripUrl);
    const today = newYorkDate(0);
    await expect(chipFor(page, newYorkDate(-1))).toBeVisible();
    await expect(chipFor(page, today)).toHaveAttribute("aria-current", "date");
    await chipFor(page, newYorkDate(1)).click();
    await expect(page).toHaveURL(new RegExp(`day=${newYorkDate(1)}`));
    await expect(chipFor(page, newYorkDate(1))).toHaveAttribute("aria-current", "date");
    await page.goBack();
    await expect(page).not.toHaveURL(/day=/);
    await expect(chipFor(page, today)).toHaveAttribute("aria-current", "date");
  } finally {
    await deleteTrip(page, trip);
  }
});

test("back from an item's details returns to the earlier place on the trip page", async ({ pageSignedInAs }) => {
  const page = await pageSignedInAs("kenny", PACKED_FIRST_DAY);
  await chipFor(page, "2027-03-09").click();
  await expect(page).toHaveURL(/day=2027-03-09/);
  await page.mouse.wheel(0, 500);
  const earlier = await settledScroll(page);
  expect(earlier).toBeGreaterThan(100);
  const row = page.locator("#day-panel a[href*='/items/']").last();
  await row.scrollIntoViewIfNeeded();
  const leftAt = await settledScroll(page);
  await row.click();
  await expect(page).toHaveURL(/\/items\//);
  await page.goBack();
  await expect(page).toHaveURL(/day=2027-03-09/);
  await expect(stripOf(page)).toHaveAttribute("data-scroll-restored", /day=2027-03-09/);
  expect(Math.abs((await settledScroll(page)) - leftAt), "back from the details page returns to where the row was tapped").toBeLessThanOrEqual(2);
});

test("going Forward into the details and Back again returns to the same place", async ({ pageSignedInAs }) => {
  const page = await pageSignedInAs("kenny", PACKED_FIRST_DAY);
  await chipFor(page, "2027-03-09").click();
  await expect(page).toHaveURL(/day=2027-03-09/);
  await page.mouse.wheel(0, 500);
  const row = page.locator("#day-panel a[href*='/items/']").last();
  await row.scrollIntoViewIfNeeded();
  const leftAt = await settledScroll(page);
  await row.click();
  await expect(page).toHaveURL(/\/items\//);
  await page.goBack();
  await expect(page).toHaveURL(/day=2027-03-09/);
  await expect(stripOf(page)).toHaveAttribute("data-scroll-restored", /day=2027-03-09/);
  await page.goForward();
  await expect(page).toHaveURL(/\/items\//);
  await page.goBack();
  await expect(page).toHaveURL(/day=2027-03-09/);
  await expect(stripOf(page)).toHaveAttribute("data-scroll-restored", /day=2027-03-09/);
  expect(Math.abs((await settledScroll(page)) - leftAt), "the second Back returns to the same place").toBeLessThanOrEqual(2);
});

test("a reload keeps the place, because the browser restores it again once the page is going away", async ({ pageSignedInAs }) => {
  const page = await pageSignedInAs("kenny", PACKED_FIRST_DAY);
  await chipFor(page, "2027-03-09").click();
  await expect(page).toHaveURL(/day=2027-03-09/);
  await page.mouse.wheel(0, 500);
  const before = await settledScroll(page);
  expect(before).toBeGreaterThan(100);
  await page.reload();
  await expect(stripOf(page)).toBeVisible();
  await expect.poll(async () => Math.abs((await settledScroll(page)) - before), { message: "the reload keeps the place" }).toBeLessThanOrEqual(2);
});

test("a Back that leaves the strip mounted does not make a later fresh mount restore an old place", async ({ pageSignedInAs }) => {
  const page = await pageSignedInAs("kenny", PACKED_FIRST_DAY);
  const router = () => page.evaluate(() => typeof Reflect.get(Reflect.get(window, "next") ?? {}, "router")?.push === "function");
  await chipFor(page, "2027-03-09").click();
  await expect(page).toHaveURL(/day=2027-03-09/);
  await page.mouse.wheel(0, 500);
  await chipFor(page, "2027-03-10").click();
  await expect(page).toHaveURL(/day=2027-03-10/);
  await page.goBack();
  await expect(page).toHaveURL(/day=2027-03-09/);
  await expect(stripOf(page)).toHaveAttribute("data-scroll-restored", /day=2027-03-09/);
  expect(await router(), "the app router is reachable from the page").toBe(true);
  const itemHref = await page.locator("#day-panel a[href*='/items/']").first().getAttribute("href");
  await page.evaluate((href) => Reflect.get(Reflect.get(window, "next"), "router").push(href), itemHref);
  await expect(page).toHaveURL(/\/items\//);
  await page.evaluate((url) => Reflect.get(Reflect.get(window, "next"), "router").push(url), `/trips/${PACKED_TRIP}?day=2027-03-09`);
  await expect(page).toHaveURL(/day=2027-03-09/);
  await expect(stripOf(page)).toBeVisible();
  await expect(stripOf(page)).not.toHaveAttribute("data-scroll-restored", /.+/);
});

test("while a long day scrolls, its date stays pinned just under the strip", async ({ pageSignedInAs }) => {
  const page = await pageSignedInAs("kenny", PACKED_FIRST_DAY);
  const strip = stripOf(page);
  await chipFor(page, "2027-03-09").click();
  await expect(page).toHaveURL(/day=2027-03-09/);
  const header = page.locator("#day-panel summary").first();
  await expect(header).toContainText("Tue Mar 9");
  await page.mouse.wheel(0, 700);
  await expect.poll(async () => Math.abs((await gapUnderStrip(strip, header)) ?? 99) <= 1).toBe(true);
  await expect(strip).toBeInViewport();
  await expect(header).toBeInViewport();
});

for (const [reduced, behavior] of [
  ["reduce", "auto"],
  ["no-preference", "smooth"],
] as const) {
  test(`the scroll after a tap is ${behavior} with reduced motion set to ${reduced}`, async ({ pageSignedInAs }) => {
    const page = await pageSignedInAs("kenny", PACKED_FIRST_DAY);
    await page.emulateMedia({ reducedMotion: reduced });
    await page.evaluate(() => {
      const original = window.scrollTo.bind(window);
      Reflect.set(window, "scrollBehaviors", []);
      window.scrollTo = (options?: ScrollToOptions | number, y?: number) => {
        if (typeof options === "object") Reflect.get(window, "scrollBehaviors").push(options.behavior);
        if (typeof options === "object") original(options);
        else original(options ?? 0, y ?? 0);
      };
    });
    await chipFor(page, "2027-03-10").click();
    await expect(page).toHaveURL(/day=2027-03-10/);
    await expect.poll(() => page.evaluate(() => Reflect.get(window, "scrollBehaviors"))).toEqual([behavior]);
  });
}

test("on a very short viewport the strip scrolls away so rows keep the room", async ({ pageSignedInAs }) => {
  const page = await pageSignedInAs("kenny", PACKED_FIRST_DAY);
  await page.setViewportSize({ width: 390, height: 422 });
  const strip = stripOf(page);
  await expect(strip).toBeVisible();
  expect(await strip.evaluate((el) => getComputedStyle(el).position)).toBe("static");
  await chipFor(page, "2027-03-09").click();
  await expect(page).toHaveURL(/day=2027-03-09/);
  const header = page.locator("#day-panel summary").first();
  await expect
    .poll(async () => {
      await page.mouse.wheel(0, 150);
      return header.evaluate((el) => Math.round(el.getBoundingClientRect().top));
    })
    .toBeLessThanOrEqual(1);
  await expect(header).toBeInViewport();
});
