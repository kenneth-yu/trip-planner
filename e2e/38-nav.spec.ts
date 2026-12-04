import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { DEMO_TRIPS } from "./a11y-pages";
import { DECEMBER_TRIP, LISBON_TRIP, STANFORD_HOTEL } from "./trips";

const WIDTHS = [320, 390];

async function seriousViolations(page: Page) {
  const results = await new AxeBuilder({ page }).analyze();
  return results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
}

async function undersizedTargets(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    for (const el of Array.from(document.querySelectorAll("nav a[href], nav summary, main > a[href]"))) {
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) continue;
      if (rect.height < 44 || rect.width < 44) out.push(`${el.textContent}: ${rect.width}x${rect.height}`);
    }
    return out;
  });
}

for (const width of WIDTHS) {
  for (const trip of DEMO_TRIPS) {
    test(`${trip.name} at ${width} wide: a "‹ Your trips" back link above the name, one nav line, 44px targets, axe clean`, async ({ pageSignedInAs }) => {
      const page = await pageSignedInAs("kenny", `/trips/${trip.id}`);
      await page.setViewportSize({ width, height: 800 });
      await page.goto(`/trips/${trip.id}`);
      const back = page.getByRole("link", { name: "Your trips", exact: true });
      await expect(back).toHaveAttribute("href", "/");
      const look = await back.evaluate((el) => {
        const chevron = getComputedStyle(el, "::before");
        const own = getComputedStyle(el);
        return { chevron: chevron.borderLeftStyle, weight: own.fontWeight, color: own.color, text: getComputedStyle(document.body).color };
      });
      expect(look).toMatchObject({ chevron: "solid", weight: "600" });
      expect(look.color).toBe(look.text);
      const backBox = await back.boundingBox();
      const nameBox = await page.getByRole("heading", { level: 1 }).boundingBox();
      expect(backBox && nameBox && backBox.y + backBox.height <= nameBox.y + 1).toBe(true);

      const navBox = await page.getByRole("navigation", { name: "Trip", exact: true }).boundingBox();
      expect(navBox?.height).toBeLessThan(88);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      expect(await undersizedTargets(page)).toEqual([]);
      expect(await seriousViolations(page)).toEqual([]);
    });
  }
}

const TOKYO_TRIP = DEMO_TRIPS[3].id;

const CALENDAR = [
  "BEGIN:VCALENDAR",
  "VERSION:2.0",
  "PRODID:-//e2e//EN",
  "BEGIN:VEVENT",
  "UID:e2e-nav-1@example.test",
  "DTSTART;TZID=Asia/Tokyo:20270309T190000",
  "DTEND;TZID=Asia/Tokyo:20270309T210000",
  "SUMMARY:Dinner in Omoide Yokocho",
  "END:VEVENT",
  "END:VCALENDAR",
].join("\r\n");

test("Inbox shows its count only while entries wait", async ({ pageSignedInAs }) => {
  const kenny = await pageSignedInAs("kenny", `/trips/${TOKYO_TRIP}/import`);
  const nav = kenny.getByRole("navigation", { name: "Trip", exact: true });
  await expect(nav.getByRole("link", { name: /^Inbox/ })).toHaveCount(0);
  const file = kenny.getByRole("form", { name: "Calendar file import" });
  await file.getByLabel("Calendar file").setInputFiles({ name: "tokyo.ics", mimeType: "text/calendar", buffer: Buffer.from(CALENDAR) });
  await file.getByRole("button", { name: "Import" }).click();
  await expect(kenny).toHaveURL(new RegExp(`/trips/${TOKYO_TRIP}/inbox`));
  await expect(nav.getByRole("link", { name: "Inbox (1)" })).toBeVisible();
  for (const width of WIDTHS) {
    await kenny.setViewportSize({ width, height: 800 });
    expect((await nav.boundingBox())?.height).toBeLessThan(88);
    expect(await kenny.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    expect(await undersizedTargets(kenny)).toEqual([]);
  }
  await kenny.setViewportSize({ width: 320, height: 800 });
  await nav.getByText("More", { exact: true }).click();
  await expect(nav.getByRole("link", { name: "Inbox (1)" })).toHaveCount(1);
  await expect(nav.getByRole("link", { name: "Inbox (1)" })).toBeVisible();
  await nav.getByText("More", { exact: true }).click();
  await kenny.setViewportSize({ width: 390, height: 800 });
  await kenny.getByRole("button", { name: "Discard" }).click();
  await expect(nav.getByRole("link", { name: /^Inbox/ })).toHaveCount(0);
  const lisbon = await pageSignedInAs("kenny", `/trips/${LISBON_TRIP}`);
  await expect(lisbon.getByRole("navigation", { name: "Trip", exact: true }).getByRole("link", { name: /^Inbox/ })).toHaveCount(0);
});

test("Activity, Connect and Share are under More, which shows as current on Connect", async ({ pageSignedInAs }) => {
  const page = await pageSignedInAs("kenny", `/trips/${DECEMBER_TRIP}`);
  const nav = page.getByRole("navigation", { name: "Trip", exact: true });
  await nav.getByText("More", { exact: true }).click();
  for (const name of ["Activity", "Connect", "Share"]) await expect(nav.getByRole("link", { name })).toBeVisible();
  expect(await undersizedTargets(page)).toEqual([]);
  expect(await seriousViolations(page)).toEqual([]);
  await nav.getByRole("link", { name: "Connect" }).click();
  await expect(page).toHaveURL(new RegExp(`/trips/${DECEMBER_TRIP}/connect$`));
  await expect(nav.locator("summary")).toHaveAttribute("aria-current", "page");
  await expect(nav.locator("details")).not.toHaveAttribute("open", "");
});

const BACK_LINKS = [
  { screen: "Account", path: "/account", name: "Your trips", chevron: true, weight: "600" },
  { screen: "New trip", path: "/trips/new", name: "Back to trips", chevron: true, weight: "400" },
  { screen: "Delete trip", path: `/trips/${DECEMBER_TRIP}/settings/delete`, name: "Back to the trip", chevron: true, weight: "400" },
  { screen: "Add", path: `/trips/${DECEMBER_TRIP}/add`, name: "Back to trip", chevron: true, weight: "400" },
  { screen: "Item", path: `/trips/${DECEMBER_TRIP}/items/${STANFORD_HOTEL}`, name: /^Back to /, chevron: true, weight: "400" },
  { screen: "Edit item, Cancel", path: `/trips/${DECEMBER_TRIP}/items/${STANFORD_HOTEL}/edit`, name: "Cancel", chevron: false, weight: "400" },
];

for (const link of BACK_LINKS) {
  test(`${link.screen}: ${link.chevron ? "the back link has a chevron" : "Cancel has no chevron"}`, async ({ pageSignedInAs }) => {
    const page = await pageSignedInAs("kenny", link.path);
    const back = page.getByRole("link", { name: link.name, exact: typeof link.name === "string" });
    const look = await back.evaluate((el) => ({ chevron: getComputedStyle(el, "::before").borderLeftStyle, weight: getComputedStyle(el).fontWeight }));
    expect(look).toEqual({ chevron: link.chevron ? "solid" : "none", weight: link.weight });
  });
}
