import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { DECEMBER_TRIP } from "./trips";

test.setTimeout(180_000);

const TRIP = `/trips/${DECEMBER_TRIP}`;
const DEADLINES = `${TRIP}/deadlines`;
const RESOL_UENO_LAST = "00000000-0000-4000-8400-000000000012";
const DEC_15 = /^(Probably )?8 hours with no room on Tue Dec 15: check-out at 11:00am, leave for the airport around 7:55pm\./;
const DEC_2 = /^8 hours with no room on Wed Dec 2: land at 5:25am, check-in from 3:00pm\./;

async function expectNoSeriousViolations(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations.filter((v) => v.impact === "serious" || v.impact === "critical")).toEqual([]);
}

const check = (page: Page, text: RegExp) => page.locator("li[id^=check-]").filter({ hasText: text }).first();

async function worthALook(page: Page): Promise<number> {
  const heading = page.getByRole("heading", { level: 2, name: /^Worth a look( \d+)?$/ });
  if ((await heading.count()) === 0) return 0;
  return Number(/(\d+)$/.exec((await heading.innerText()).trim())?.[1] ?? 0);
}

test("Dec 15 and Dec 2 show in Worth a look with their fixes, 44 px targets and no axe problems; Dec 13 does not", async ({ pageSignedInAs }) => {
  const kenny = await pageSignedInAs("kenny", DEADLINES);
  const dec15 = check(kenny, DEC_15);
  await expect(dec15).toBeVisible();
  await expect(check(kenny, DEC_2)).toBeVisible();
  await expect(kenny.locator("li[id^=check-]").filter({ hasText: /no room on Sun Dec 13/ })).toHaveCount(0);
  for (const name of [/^Ask for a late check-out/, /^Add a day room or lounge/, /^Add a plan/]) {
    const link = dec15.getByRole("link", { name });
    await expect(link).toBeVisible();
    expect((await link.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  }
  const dismiss = dec15.getByRole("button", { name: /^I have a plan for it/ });
  await expect(dismiss).toBeVisible();
  expect((await dismiss.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  await expect(check(kenny, DEC_2).getByRole("link", { name: /^Ask for an early check-in/ })).toBeVisible();
  await expectNoSeriousViolations(kenny);
});

test("one window, one line: Dec 15 has no Store your bags? tip under the check-out", async ({ pageSignedInAs }) => {
  const kenny = await pageSignedInAs("kenny", `${TRIP}?day=2026-12-15`);
  await expect(kenny.getByText(/Check-out|Check out/).filter({ visible: true }).first()).toBeVisible();
  await expect(kenny.getByText(/hours between check-out and leaving/)).toHaveCount(0);
});

test("Ask for a late check-out opens Edit on the Tokyo hotel with the check-out time focused", async ({ pageSignedInAs }) => {
  const kenny = await pageSignedInAs("kenny", DEADLINES);
  await check(kenny, DEC_15).getByRole("link", { name: /^Ask for a late check-out/ }).click();
  await expect(kenny).toHaveURL(new RegExp(`/items/${RESOL_UENO_LAST}/edit\\?focus=end$`));
  await expect(kenny.locator("[name=checkOutTime]")).toBeFocused();
});

test("Add a day room or lounge opens Add with a stay in Tokyo for the window", async ({ pageSignedInAs }) => {
  const kenny = await pageSignedInAs("kenny", DEADLINES);
  await check(kenny, DEC_15).getByRole("link", { name: /^Add a day room or lounge/ }).click();
  await expect(kenny).toHaveURL(/\/add\?type=stay/);
  await expect(kenny.getByLabel("Stay", { exact: true })).toBeChecked();
  await expect(kenny.locator("[name=place]")).toHaveValue("Tokyo");
  await expect(kenny.locator("[name=checkInDate]")).toHaveValue("2026-12-15");
  await expect(kenny.locator("[name=checkOutDate]")).toHaveValue("2026-12-15");
  await expect(kenny.locator("[name=checkInTime]")).toHaveValue("11:00");
  await expect(kenny.locator("[name=checkOutTime]")).toHaveValue("19:55");
});

test("I have a plan for it hides the check for the trip, leaves the Worth a look count, and Undo brings it back", async ({ pageSignedInAs }) => {
  const kenny = await pageSignedInAs("kenny", DEADLINES);
  await expect(check(kenny, DEC_15)).toBeVisible();
  const before = await worthALook(kenny);
  expect(before).toBeGreaterThan(0);
  await check(kenny, DEC_15).getByRole("button", { name: /^I have a plan for it/ }).click();
  await expect(kenny.getByRole("status").filter({ hasText: "Marked as fine." })).toBeVisible();
  await expect.poll(() => worthALook(kenny)).toBe(before - 1);
  const undo = kenny.getByRole("button", { name: "Undo" }).first();
  await expect(undo).toBeFocused();
  await undo.click();
  await expect.poll(() => worthALook(kenny)).toBe(before);
  await kenny.goto(DEADLINES);
  await expect(check(kenny, DEC_15)).toBeVisible();
  expect(await worthALook(kenny)).toBe(before);
});
