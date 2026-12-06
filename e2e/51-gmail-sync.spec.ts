import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";

test.setTimeout(180_000);

async function seriousViolations(page: Page) {
  const results = await new AxeBuilder({ page }).analyze();
  return results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
}

async function tallEnough(page: Page, names: string[]) {
  for (const name of names) expect((await page.getByRole("button", { name, exact: true }).boundingBox())?.height, name).toBeGreaterThanOrEqual(44);
}

async function filledControls(page: Page) {
  return page.locator("main button, main a").evaluateAll((els) =>
    els.filter((el) => el.getBoundingClientRect().width > 0 && getComputedStyle(el).backgroundColor !== "rgba(0, 0, 0, 0)").map((el) => el.textContent),
  );
}

const section = (page: Page) => page.getByRole("region", { name: "Bookings from Gmail" });

test("turn on Gmail sync, check, see the bookings in the inbox, pause, connect again and disconnect, at 390 and 1280, and axe is clean", async ({ page, signIn }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await signIn("kenny", "/trips/new");
  await page.getByLabel("Trip name").fill("Gmail sync check");
  await page.getByRole("button", { name: "Create trip" }).click();
  await expect(page).toHaveURL(/\/trips\/[0-9a-f-]{36}/);
  const tripUrl = new URL(page.url()).pathname;

  await page.goto(`${tripUrl}/import`);
  await expect(section(page).getByText("Add a flight or stay first, so Seecha knows which dates to look at.")).toBeVisible();

  await page.goto(`${tripUrl}/add`);
  await page.getByLabel("Plan").check();
  await page.locator("[name=title]").fill("Sample garden visit");
  await page.locator("[name=place]").fill("Tokyo");
  await page.locator("[name=date]").fill("2026-12-07");
  await page.locator("[name=starts]").fill("10:00");
  await page.locator("[name=ends]").fill("11:00");
  await page.getByRole("button", { name: "Add plan" }).click();
  await expect(page).toHaveURL(/added=/);

  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`${tripUrl}/import`);
    await expect(section(page).getByText("Read only. Only you see what it finds until you add it. You can stop it any time.")).toBeVisible();
    await tallEnough(page, ["Keep in sync with Gmail"]);
    expect(await filledControls(page)).toEqual(["Find bookings"]);
    expect(await seriousViolations(page)).toEqual([]);
  }

  await section(page).getByRole("button", { name: "Keep in sync with Gmail" }).click();
  await expect(page).toHaveURL(new RegExp(`${tripUrl}/import$`));
  await expect(section(page).getByText(/^Keeping this trip in sync with Gmail bookings\. Last checked/)).toBeVisible();
  await expect(section(page).getByText("Not checked yet")).toHaveCount(0);

  await section(page).getByRole("button", { name: "Check now" }).click();
  await expect(section(page).getByRole("status")).toHaveText(/^Checked\./);
  await expect(section(page).getByText(/Last checked/)).toBeVisible();

  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`${tripUrl}/import`);
    await tallEnough(page, ["Check now", "Stop syncing this trip", "Disconnect Gmail sync"]);
    expect(await seriousViolations(page)).toEqual([]);
  }

  await page.goto(`${tripUrl}/inbox`);
  await expect(page.getByText("From Gmail").first()).toBeVisible();
  await expect(page.getByText(/Gmail/).filter({ hasText: "@" })).toHaveCount(0);
  expect(await seriousViolations(page)).toEqual([]);

  await page.goto(`/api/google/import/connect?trip=${tripUrl.split("/")[2]}&mode=sync&fake=refused`);
  await expect(page).toHaveURL(new RegExp(`${tripUrl}/import$`));
  await page.goto(`${tripUrl}/import`);
  const check = section(page).getByRole("button", { name: "Check now" });
  if (await check.count()) {
    await check.click();
    await expect(section(page).getByRole("link", { name: "Connect again" })).toBeVisible();
  }
  await page.goto(`${tripUrl}/import`);
  await expect(section(page).getByText(/so syncing is paused\. Connect again to keep it going\.$/)).toBeVisible();
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`${tripUrl}/import`);
    expect((await section(page).getByRole("link", { name: "Connect again" }).boundingBox())?.height).toBeGreaterThanOrEqual(44);
    expect(await filledControls(page)).toEqual(["Find bookings"]);
    expect(await seriousViolations(page)).toEqual([]);
  }

  await page.goto(`${tripUrl}/inbox`);
  await expect(page.getByText("Gmail sync is paused.")).toBeVisible();
  expect(await seriousViolations(page)).toEqual([]);

  await page.goto(`${tripUrl}/import`);
  await section(page).getByRole("link", { name: "Connect again" }).click();
  await expect(page).toHaveURL(new RegExp(`${tripUrl}/import$`));
  await expect(section(page).getByText(/^Keeping this trip in sync with Gmail bookings\./)).toBeVisible();

  await section(page).getByRole("button", { name: "Disconnect Gmail sync" }).click();
  await expect(section(page).getByRole("status")).toHaveText("Gmail sync is off on all your trips, and Seecha no longer has access.");
  await page.goto(`${tripUrl}/import`);
  await expect(section(page).getByRole("button", { name: "Keep in sync with Gmail" })).toBeVisible();
});
