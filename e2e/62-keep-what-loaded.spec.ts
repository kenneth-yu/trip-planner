import AxeBuilder from "@axe-core/playwright";
import type { BrowserContext, Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { DECEMBER_TRIP } from "./trips";

const TRIP = `/trips/${DECEMBER_TRIP}`;
const LINE = /^No connection\. Showing what loaded at (\d{1,2}:\d{2}(am|pm)|noon|midnight)\.$/;
const NOT_SAVED = "Not saved. No connection. Your changes are still here.";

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
  await page.getByRole("link", { name: /^Sun (Dec )?6, sleeping in Shenzhen/ }).first().click();

  await expect(line(page).locator("span")).toHaveText(LINE);
  await expectTripStillThere(page);
  const retry = line(page).getByRole("button", { name: "Try again" });
  expect((await retry.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  const lineBox = await line(page).boundingBox();
  const headingBox = await page.getByRole("heading", { name: "Asia, December 2026" }).boundingBox();
  expect((lineBox?.y ?? 0) + (lineBox?.height ?? 0)).toBeLessThanOrEqual(headingBox?.y ?? 0);
  expect(await line(page).evaluate((el) => getComputedStyle(el).position)).not.toBe("fixed");

  const refresh = page.waitForRequest((request) => request.headers()["rsc"] === "1" && request.url().includes(TRIP));
  await context.setOffline(false);
  await refresh;
  await expect(line(page)).toHaveCount(0);
  await expectTripStillThere(page);
});

test("dismissing a check offline keeps the trip and the check, with the line and the not saved words", async ({ context }) => {
  const page = await signedIn(context, TRIP);
  await page.setViewportSize({ width: 1280, height: 900 });
  const panel = page.locator("section").filter({ has: page.getByRole("heading", { name: "Worth a look" }) }).filter({ visible: true }).first();
  const dismissals = panel.getByRole("button", { name: /^(Both are right|Already sorted|That's planned|I told them|I have somewhere|That's right|I'll make it)/ });
  await expect(dismissals.first()).toBeVisible();
  const before = await dismissals.count();
  await context.setOffline(true);
  await dismissals.first().click();

  await expect(page.getByRole("alert").filter({ hasText: NOT_SAVED })).toBeVisible();
  await expect(line(page).locator("span")).toHaveText(LINE);
  await expect(page.getByRole("heading", { name: "Asia, December 2026" })).toBeVisible();
  await expect(page.getByText("Sleeping in", { exact: true }).first()).toBeVisible();
  await expect(dismissals).toHaveCount(before);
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

  await page.goto(`${TRIP}/ideas`);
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
