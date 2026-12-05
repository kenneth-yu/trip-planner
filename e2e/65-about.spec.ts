import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "./fixtures";

const OWN_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//;

for (const path of ["/", "/about", "/sign-in"]) {
  test(`${path} loads nothing from any other origin, signed out`, async ({ browser }) => {
    const context = await browser.newContext();
    const page = await context.newPage();
    const outside: string[] = [];
    page.on("request", (request) => {
      if (!OWN_ORIGIN.test(request.url()) && !request.url().startsWith("data:")) outside.push(request.url());
    });
    await page.goto(path, { waitUntil: "networkidle" });
    expect(outside).toEqual([]);
    await context.close();
  });
}

test("the landing page leads with Sign in, keeps the invite line quiet and the installed app opens on sign in", async ({ page, request }) => {
  await page.goto("/");
  await expect(page).toHaveTitle("Seecha");
  await expect(page.getByRole("link", { name: "Sign in", exact: true })).toHaveAttribute("href", "/sign-in");
  await expect(page.getByText("Got an invite or a link? Open it from your message.")).toBeVisible();
  await expect(page.getByRole("heading", { level: 2, name: "Privacy first" })).toBeVisible();
  await expect(page.locator('span[lang="yue-Hant"]')).toHaveText("時差");
  const manifest = await (await request.get("/manifest.webmanifest")).json();
  expect(manifest.start_url).toBe("/sign-in");
});

test("robots.txt allows only the landing page and the about page", async ({ request }) => {
  const text = await (await request.get("/robots.txt")).text();
  expect(text).toContain("Allow: /$");
  expect(text).toContain("Allow: /about$");
  expect(text).toContain("Disallow: /");
});

test("signed in people go from sign in to Your trips, and from Your trips and Account to about", async ({ page, signIn }) => {
  await signIn("kenny", "/sign-in");
  await expect(page.getByRole("heading", { name: "Your trips" })).toBeVisible();
  await page.getByRole("link", { name: "About Seecha" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "About Seecha" })).toBeVisible();
  await page.goto("/account");
  await page.getByRole("link", { name: /^About Seecha/ }).click();
  await expect(page).toHaveURL(/\/about$/);
});

test("the sign in page links to about, above its last line", async ({ page }) => {
  await page.goto("/sign-in");
  await page.getByRole("link", { name: "About Seecha" }).click();
  await expect(page).toHaveURL(/\/about$/);
});

for (const scheme of ["light", "dark"] as const) {
  for (const width of [320, 390, 1280]) {
    for (const path of ["/", "/about"]) {
      test(`${path} has no serious axe findings and no sideways scroll, ${scheme}, ${width}px wide`, async ({ browser }) => {
        const context = await browser.newContext({ colorScheme: scheme, viewport: { width, height: 800 } });
        const page = await context.newPage();
        await page.goto(path, { waitUntil: "load" });
        await expect(page.getByRole("heading", { level: 2, name: "Privacy first" })).toBeVisible();
        const results = await new AxeBuilder({ page }).analyze();
        expect(results.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => v.id)).toEqual([]);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
        await context.close();
      });
    }
  }
}
