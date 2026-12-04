import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { DEMO_TRIPS } from "./a11y-pages";
import { DECEMBER_TRIP, LISBON_TRIP } from "./trips";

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
    test(`${trip.name} at ${width} wide: Your trips above the name, one nav line, 44px targets, axe clean`, async ({ pageSignedInAs }) => {
      const page = await pageSignedInAs("kenny", `/trips/${trip.id}`);
      await page.setViewportSize({ width, height: 800 });
      await page.goto(`/trips/${trip.id}`);
      const back = page.getByRole("link", { name: "Your trips", exact: true });
      await expect(back).toHaveAttribute("href", "/");
      const backBox = await back.boundingBox();
      const nameBox = await page.getByRole("heading", { level: 1 }).boundingBox();
      expect(backBox && nameBox && backBox.y + backBox.height <= nameBox.y + 1).toBe(true);

      const navBox = await page.getByRole("navigation", { name: "Trip" }).boundingBox();
      expect(navBox?.height).toBeLessThan(88);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      expect(await undersizedTargets(page)).toEqual([]);
      expect(await seriousViolations(page)).toEqual([]);
    });
  }
}

test("Inbox shows its count only on a trip with waiting entries", async ({ pageSignedInAs }) => {
  const december = await pageSignedInAs("kenny", `/trips/${DECEMBER_TRIP}`);
  await expect(december.getByRole("navigation", { name: "Trip" }).getByRole("link", { name: /^Inbox \(\d+\)$/ })).toBeVisible();
  const lisbon = await pageSignedInAs("kenny", `/trips/${LISBON_TRIP}`);
  await expect(lisbon.getByRole("navigation", { name: "Trip" }).getByRole("link", { name: /^Inbox/ })).toHaveCount(0);
});

test("Activity, Connect and Share are under More, which shows as current on Connect", async ({ pageSignedInAs }) => {
  const page = await pageSignedInAs("kenny", `/trips/${DECEMBER_TRIP}`);
  const nav = page.getByRole("navigation", { name: "Trip" });
  await nav.getByText("More", { exact: true }).click();
  for (const name of ["Activity", "Connect", "Share"]) await expect(nav.getByRole("link", { name })).toBeVisible();
  expect(await undersizedTargets(page)).toEqual([]);
  expect(await seriousViolations(page)).toEqual([]);
  await nav.getByRole("link", { name: "Connect" }).click();
  await expect(page).toHaveURL(new RegExp(`/trips/${DECEMBER_TRIP}/connect$`));
  await expect(nav.locator("summary")).toHaveAttribute("aria-current", "page");
  await expect(nav.locator("details")).not.toHaveAttribute("open", "");
});
