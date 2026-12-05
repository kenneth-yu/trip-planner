import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { DECEMBER_TRIP, LISBON_TRIP } from "./trips";

test("quick add NH159 from the Add link shows both local times and the Added marker", async ({ page, signIn }) => {
  await signIn("kenny", `/trips/${LISBON_TRIP}`);
  await page.getByRole("navigation").getByRole("link", { name: "Add" }).click();
  await expect(page.getByRole("heading", { name: "Add to trip" })).toBeVisible();

  await page.locator("[name=flightNumber]").fill("NH159");
  await page.locator("[name=date]").fill("2026-12-01");
  await page.locator("[name=from]").fill("JFK");
  await page.locator("[name=to]").fill("HND");
  await page.locator("[name=departs]").fill("00:55");
  await page.locator("[name=arrives]").fill("05:25");
  await expect(page.getByText("Departs (New York time)")).toBeVisible();
  await expect(page.getByText("Arrives (Tokyo time)")).toBeVisible();
  await page.getByRole("button", { name: "Add flight" }).click();

  await expect(page).toHaveURL(/day=2026-12-01&added=/);
  await expect(page.getByText("Added", { exact: true }).filter({ visible: true }).first()).toBeVisible();
  const card = page.getByRole("listitem").filter({ hasText: "NH159" }).filter({ visible: true }).first();
  await expect(card).toContainText("12:55am");
  await expect(card).toContainText("New York");
  await expect(card).toContainText("5:25am");
  await expect(card).toContainText("Tokyo");
});

async function seriousProblems(page: Page): Promise<string[]> {
  const result = await new AxeBuilder({ page }).analyze();
  return result.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => `${v.id}: ${v.help}`);
}

test("a remembered Plan stays Plan with what was typed after an error, axe is clean, and the added row lands on screen", async ({ page, signIn }) => {
  await signIn("kenny", `/trips/${DECEMBER_TRIP}/add`);
  await page.getByLabel("Plan").check();
  await page.locator("[name=title]").fill("Lin Heung Tea House");
  await page.locator("[name=place]").fill("Hong Kong");
  await page.locator("[name=date]").fill("2026-12-09");
  await page.locator("[name=starts]").fill("10:00");
  await page.getByRole("button", { name: "Add plan" }).click();
  await expect(page).toHaveURL(/added=/);

  await page.goto(`/trips/${DECEMBER_TRIP}/add`);
  await expect(page.getByLabel("Plan")).toBeChecked();
  await page.locator("[name=title]").fill("Temple Street Night Market");
  await page.getByRole("button", { name: "Add plan" }).click();

  await expect(page.getByText("Check the 3 fields marked below.")).toBeVisible();
  await expect(page.getByLabel("Plan")).toBeChecked();
  await expect(page.locator("[name=title]")).toHaveValue("Temple Street Night Market");
  await expect(page.locator("[name=flightNumber]")).toHaveCount(0);
  expect(await seriousProblems(page)).toEqual([]);

  await page.locator("[name=place]").fill("Hong Kong");
  await page.locator("[name=date]").fill("2026-12-10");
  await page.locator("[name=starts]").fill("19:00");
  await page.getByRole("button", { name: "Add plan" }).click();
  await expect(page).toHaveURL(/day=2026-12-10&added=/);
  const row = page.getByRole("listitem").filter({ hasText: "Temple Street Night Market" }).filter({ visible: true }).first();
  await expect(row.getByText("Added", { exact: true })).toBeInViewport();
});

test("a tapped Stay stays the checked type with its fields after an error", async ({ page, signIn }) => {
  await signIn("kenny", `/trips/${LISBON_TRIP}/add`);
  await page.getByLabel("Stay").check();
  await page.locator("[name=name]").fill("Memmo Alfama");
  await page.getByRole("button", { name: "Add stay" }).click();

  await expect(page.getByText(/^Check the \d fields marked below\.$/)).toBeVisible();
  await expect(page.getByLabel("Stay")).toBeChecked();
  await expect(page.getByLabel("Flight")).not.toBeChecked();
  await expect(page.locator("[name=name]")).toHaveValue("Memmo Alfama");
});
