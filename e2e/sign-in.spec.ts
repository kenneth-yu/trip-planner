import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "./fixtures";
import { DECEMBER_TRIP } from "./trips";

const MEANING = "Seecha comes from 時差, Cantonese for the time difference.";

test("dev sign in as Kenny lands on the trip list", async ({ page, signIn }) => {
  await signIn("kenny");
  await expect(page).toHaveURL("/");
  await expect(page.getByRole("heading", { name: "Your trips" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Asia, December 2026", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
});

test("the sign in page names the app seecha in its lockup and ends with where the name comes from", async ({ page }) => {
  await page.goto("/sign-in");
  await expect(page).toHaveTitle("Sign in · Seecha");
  const main = page.getByRole("main");
  await expect(main.getByText("seecha", { exact: true })).toBeVisible();
  await expect(main.getByRole("heading", { level: 1 })).toHaveText("Sign in");
  const meaning = main.locator("p").last();
  await expect(meaning).toHaveText(MEANING);
  await expect(meaning.locator('span[lang="yue-Hant"]')).toHaveText("時差");
  const colors = await meaning.evaluate((el) => ({ line: getComputedStyle(el).color, muted: getComputedStyle(document.documentElement).getPropertyValue("--muted").trim() }));
  const probe = await page.evaluate((muted) => {
    const span = document.createElement("span");
    span.style.color = muted;
    document.body.append(span);
    const resolved = getComputedStyle(span).color;
    span.remove();
    return resolved;
  }, colors.muted);
  expect(colors.line).toBe(probe);
});

for (const scheme of ["light", "dark"] as const) {
  for (const width of [320, 1280]) {
    test(`the sign in page has no serious axe findings and no sideways scroll, ${scheme}, ${width}px wide`, async ({ browser }) => {
      const context = await browser.newContext({ colorScheme: scheme, viewport: { width, height: 800 } });
      const page = await context.newPage();
      await page.goto("/sign-in", { waitUntil: "load" });
      await expect(page.getByText(MEANING)).toBeVisible();
      const results = await new AxeBuilder({ page }).analyze();
      const serious = results.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join("; ")}`);
      expect(serious).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await context.close();
    });
  }
}

test("a trip's tab title is the trip name, then · Seecha", async ({ page, signIn }) => {
  await signIn("kenny", `/trips/${DECEMBER_TRIP}`);
  await expect(page.getByRole("heading", { level: 1, name: "Asia, December 2026" })).toBeVisible();
  await expect(page).toHaveTitle("Asia, December 2026 · Seecha");
  await page.goto(`/trips/${DECEMBER_TRIP}/deadlines`);
  await expect(page).toHaveTitle(/ · Seecha$/);
});
