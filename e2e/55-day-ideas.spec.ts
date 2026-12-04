import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { DECEMBER_TRIP } from "./trips";

const IDEAS = `/trips/${DECEMBER_TRIP}/ideas`;
const day = (key: string) => `/trips/${DECEMBER_TRIP}?day=${key}`;

async function seriousViolations(page: Page) {
  const results = await new AxeBuilder({ page }).analyze();
  return results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
}

async function addIdea(page: Page, what: string, where: string) {
  await page.goto(IDEAS);
  await page.getByRole("button", { name: "Add an idea" }).click();
  await page.getByLabel("What").fill(what);
  await page.getByLabel("Where").fill(where);
  await page.getByRole("button", { name: "Add idea" }).click();
  await expect(page.getByRole("listitem").filter({ hasText: what })).toBeVisible();
}

async function noOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
}

for (const width of [390, 1280]) {
  test(`at ${width} px a Tokyo idea shows under each Tokyo day, and on the travel day with the Hong Kong ones`, async ({ pageSignedInAs }) => {
    const kenny = await pageSignedInAs("kenny", IDEAS);
    await kenny.setViewportSize({ width, height: 900 });
    if (width === 390) {
      await addIdea(kenny, "Tsukiji breakfast", "Tokyo");
      await addIdea(kenny, "Victoria Peak at night", "Hong Kong");
    }
    for (const key of ["2026-12-02", "2026-12-03", "2026-12-14"]) {
      await kenny.goto(day(key));
      await expect(kenny.getByRole("heading", { name: "Ideas for Tokyo" })).toBeVisible();
      await expect(kenny.getByRole("link", { name: "Tsukiji breakfast", exact: true })).toBeVisible();
      await expect(kenny.getByRole("link", { name: "Victoria Peak at night", exact: true })).toHaveCount(0);
    }
    await kenny.goto(day("2026-12-05"));
    await expect(kenny.getByRole("heading", { name: "Ideas for Tokyo" })).toBeVisible();
    await expect(kenny.getByRole("heading", { name: "Ideas for Hong Kong" })).toBeVisible();
    await expect(kenny.getByRole("link", { name: "Tsukiji breakfast", exact: true })).toBeVisible();
    await expect(kenny.getByRole("link", { name: "Victoria Peak at night", exact: true })).toBeVisible();
    expect(await seriousViolations(kenny)).toEqual([]);
    const title = await kenny.getByRole("link", { name: "Tsukiji breakfast", exact: true }).boundingBox();
    expect(title?.height).toBeGreaterThanOrEqual(44);
    const add = await kenny.getByText("Add to Dec 5").filter({ visible: true }).first().boundingBox();
    expect(add?.height).toBeGreaterThanOrEqual(44);
    await noOverflow(kenny);
  });
}

test("at 320 px the ideas and the open form do not overflow", async ({ pageSignedInAs }) => {
  const kenny = await pageSignedInAs("kenny", day("2026-12-03"));
  await kenny.setViewportSize({ width: 320, height: 700 });
  await kenny.getByText("Add to Dec 3").filter({ visible: true }).first().click();
  await expect(kenny.getByLabel("Starts").filter({ visible: true })).toBeVisible();
  await noOverflow(kenny);
  expect(await seriousViolations(kenny)).toEqual([]);
});

test("under a day, Add to the date skips choosing the day, takes a suggested time and leaves the list", async ({ pageSignedInAs }) => {
  const kenny = await pageSignedInAs("kenny", day("2026-12-03"));
  await kenny.getByText("Add to Dec 3").filter({ visible: true }).first().click();
  await expect(kenny.getByText("Which day").filter({ visible: true })).toHaveCount(0);
  await expect(kenny.getByText("Free time on Thu Dec 3").filter({ visible: true })).toBeVisible();
  const suggestion = kenny.getByRole("button", { name: "all day" });
  await suggestion.click();
  await expect(suggestion).toHaveAttribute("aria-pressed", "true");
  await expect(kenny.getByLabel("Starts").filter({ visible: true })).toHaveValue("09:00");
  await kenny.getByRole("button", { name: "Add", exact: true }).click();
  const status = kenny.getByRole("status").filter({ hasText: /^Added Tsukiji breakfast to Thu Dec 3, 9:00am\./ });
  await expect(status).toBeVisible();
  await expect(status.getByRole("link", { name: "See the day" })).toHaveAttribute("href", `/trips/${DECEMBER_TRIP}?day=2026-12-03`);
  await expect(kenny.getByRole("link", { name: "Tsukiji breakfast", exact: true })).toHaveCount(0);
  await expect(kenny.getByRole("link", { name: /Tsukiji breakfast/ }).first()).toBeVisible();
  expect(kenny.url()).not.toContain("Tsukiji");
  expect(await seriousViolations(kenny)).toEqual([]);
});

test("on the Ideas tab Add to a day is visible, offers the city's days and Other day, then that day's times", async ({ pageSignedInAs }) => {
  const kenny = await pageSignedInAs("kenny", IDEAS);
  await kenny.getByRole("button", { name: "Add an idea" }).click();
  await kenny.getByLabel("What").fill("Try the local beer");
  await kenny.getByRole("button", { name: "Add idea" }).click();
  await kenny.getByRole("button", { name: "Add to a day for Try the local beer" }).click();
  await expect(kenny.getByRole("button", { name: "Other day" })).toBeVisible();
  await expect(kenny.getByRole("button", { name: /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun) Dec \d+$/ })).toHaveCount(0);
  await kenny.getByRole("button", { name: "Mark Try the local beer as done" }).click();
  await expect(kenny.getByRole("status").filter({ hasText: "Marked Try the local beer as done." })).toBeVisible();

  await kenny.getByRole("button", { name: "Add to a day for Victoria Peak at night" }).click();
  expect((await kenny.getByRole("button", { name: "Add to a day for Victoria Peak at night" }).boundingBox())?.height).toBeGreaterThanOrEqual(44);
  await kenny.getByRole("button", { name: "Fri Dec 11", exact: true }).click();
  await expect(kenny.getByText("Free time on Fri Dec 11")).toBeVisible();
  await kenny.getByRole("button", { name: "all day" }).click();
  await kenny.getByRole("button", { name: "Add", exact: true }).click();
  const status = kenny.getByRole("status").filter({ hasText: /^Added Victoria Peak at night to Fri Dec 11, 9:00am\./ });
  await expect(status).toBeVisible();
  await status.getByRole("link", { name: "See the day" }).click();
  await expect(kenny).toHaveURL(new RegExp(`/trips/${DECEMBER_TRIP}\\?day=2026-12-11$`));
  await expect(kenny.getByRole("link", { name: /Victoria Peak at night/ }).first()).toBeVisible();
});

test("a viewer sees the ideas under a day with no button, and nothing is left behind", async ({ pageSignedInAs }) => {
  const kenny = await pageSignedInAs("kenny", `/trips/${DECEMBER_TRIP}/share`);
  const jacobRow = kenny.getByRole("listitem").filter({ hasText: "Jacob" });
  await jacobRow.getByRole("button", { name: "Change role" }).click();
  await jacobRow.getByLabel("Role").selectOption("viewer");
  await jacobRow.getByRole("button", { name: "Save" }).click();
  await expect(kenny.getByRole("listitem").filter({ hasText: "Jacob" })).toContainText("Viewer");
  try {
    await addIdea(kenny, "Ramen counter", "Tokyo");
    const jacob = await pageSignedInAs("jacob", day("2026-12-02"));
    await expect(jacob.getByRole("heading", { name: "Ideas for Tokyo" })).toBeVisible();
    await expect(jacob.getByRole("link", { name: "Ramen counter", exact: true })).toBeVisible();
    await expect(jacob.getByText(/^Add to /)).toHaveCount(0);
    await jacob.goto(IDEAS);
    await expect(jacob.getByText("Ramen counter")).toBeVisible();
    await expect(jacob.getByRole("button", { name: /Add to a day/ })).toHaveCount(0);
  } finally {
    await kenny.goto(`/trips/${DECEMBER_TRIP}/share`);
    const row = kenny.getByRole("listitem").filter({ hasText: "Jacob" });
    await row.getByRole("button", { name: "Change role" }).click();
    await row.getByLabel("Role").selectOption("editor");
    await row.getByRole("button", { name: "Save" }).click();
    await expect(kenny.getByRole("listitem").filter({ hasText: "Jacob" })).toContainText("Editor");
    await kenny.goto(IDEAS);
    await kenny.getByRole("button", { name: "More for Ramen counter" }).click();
    await kenny.getByRole("button", { name: "Delete" }).click();
    await expect(kenny.getByRole("status").filter({ hasText: "Deleted Ramen counter." })).toBeVisible();
  }
});
