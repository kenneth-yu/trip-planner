import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { DECEMBER_TRIP } from "./trips";

const CALENDAR = [
  "BEGIN:VCALENDAR",
  "VERSION:2.0",
  "PRODID:-//e2e//EN",
  "BEGIN:VEVENT",
  "UID:e2e-41-cx562@example.test",
  "DTSTART;TZID=Asia/Tokyo:20261205T090000",
  "DTEND;TZID=Asia/Hong_Kong:20261205T132500",
  "SUMMARY:CX562 Tokyo Narita to Hong Kong",
  "LOCATION:Narita International Airport (NRT)",
  "END:VEVENT",
  "END:VCALENDAR",
].join("\r\n");

async function importChange(page: Page) {
  await page.goto(`/trips/${DECEMBER_TRIP}/import`);
  const file = page.getByRole("form", { name: "File or link import" });
  await file.getByLabel("Or choose a file (.eml or .ics)").setInputFiles({ name: "change.ics", mimeType: "text/calendar", buffer: Buffer.from(CALENDAR) });
  await file.getByRole("button", { name: "Import file" }).click();
  await expect(page).toHaveURL(new RegExp(`/trips/${DECEMBER_TRIP}/inbox`));
}

test("a changed flight leads with Update, shows what moved, and is axe clean", async ({ pageSignedInAs }) => {
  const kenny = await pageSignedInAs("kenny", `/trips/${DECEMBER_TRIP}/inbox`);
  await importChange(kenny);
  await expect(kenny.getByText(/This looks like a change to .*, already on the trip\./)).toBeVisible();
  await expect(kenny.getByLabel("Use 9:00am")).toBeChecked();
  await expect(kenny.getByText("Departure 8:50am → 9:00am")).toBeVisible();
  await expect(kenny.getByRole("button", { name: /^Update / })).toBeVisible();
  await expect(kenny.getByRole("button", { name: "Add as a new item" })).toBeVisible();
  const results = await new AxeBuilder({ page: kenny }).analyze();
  expect(results.violations.filter((v) => v.impact === "serious" || v.impact === "critical")).toEqual([]);
  await kenny.getByRole("button", { name: "Discard" }).click();
  await expect(kenny.locator("p[role=status]").filter({ hasText: /^Discarded / })).toBeVisible();
});

test("unchecking the change turns the button into Keep as it is", async ({ pageSignedInAs }) => {
  const kenny = await pageSignedInAs("kenny", `/trips/${DECEMBER_TRIP}/inbox`);
  await importChange(kenny);
  await kenny.getByLabel("Use 9:00am").uncheck();
  await kenny.getByRole("button", { name: /^Keep .* as it is$/ }).click();
  await expect(kenny.locator("p[role=status]").filter({ hasText: "as it is." })).toBeVisible();
});

test("Update changes the flight and Undo puts it back", async ({ pageSignedInAs }) => {
  const kenny = await pageSignedInAs("kenny", `/trips/${DECEMBER_TRIP}/inbox`);
  await importChange(kenny);
  await kenny.getByRole("button", { name: /^Update / }).click();
  await expect(kenny.locator("p[role=status]").filter({ hasText: /^Updated / })).toBeVisible();
  await kenny.getByRole("button", { name: "Undo" }).click();
  await expect(kenny.locator("p[role=status]").filter({ hasText: "back to how it was" })).toBeVisible();
});

test("Edit first opens the prefilled form with the type to choose, and Cancel closes it", async ({ pageSignedInAs }) => {
  const kenny = await pageSignedInAs("kenny", `/trips/${DECEMBER_TRIP}/inbox`);
  await importChange(kenny);
  await kenny.getByRole("button", { name: "Edit first" }).click();
  await expect(kenny.getByRole("group", { name: "This is a:" })).toBeVisible();
  await expect(kenny.getByRole("radio", { name: "Flight" })).toBeFocused();
  await expect(kenny.getByLabel("Flight number")).toHaveValue("CX562");
  const results = await new AxeBuilder({ page: kenny }).analyze();
  expect(results.violations.filter((v) => v.impact === "serious" || v.impact === "critical")).toEqual([]);
  await kenny.getByRole("button", { name: "Cancel" }).click();
  await expect(kenny.getByRole("button", { name: "Edit first" })).toBeVisible();
  await kenny.getByRole("button", { name: "Discard" }).click();
  await expect(kenny.locator("p[role=status]").filter({ hasText: /^Discarded / })).toBeVisible();
});

test("switching the type in Edit first keeps the date and times", async ({ pageSignedInAs }) => {
  const kenny = await pageSignedInAs("kenny", `/trips/${DECEMBER_TRIP}/inbox`);
  await importChange(kenny);
  await kenny.getByRole("button", { name: "Edit first" }).click();
  await expect(kenny.getByLabel("Departs")).toHaveValue("09:00");
  await kenny.getByRole("radio", { name: "Plan" }).check();
  await expect(kenny.getByLabel("Starts")).toHaveValue("09:00");
  await kenny.getByRole("button", { name: "Cancel" }).click();
  await kenny.getByRole("button", { name: "Discard" }).click();
  await expect(kenny.locator("p[role=status]").filter({ hasText: /^Discarded / })).toBeVisible();
});

test("the Import bookings link is a 44px tap target, with entries waiting and with none", async ({ pageSignedInAs }) => {
  const kenny = await pageSignedInAs("kenny", `/trips/${DECEMBER_TRIP}/inbox`);
  const link = kenny.getByRole("link", { name: "Import bookings", exact: true });
  const waitingEntries = kenny.getByRole("button", { name: "Discard" });
  for (let left = await waitingEntries.count(); left > 0; left--) {
    await waitingEntries.first().click();
    await expect(waitingEntries).toHaveCount(left - 1);
  }
  await expect(kenny.getByText("Nothing to review.")).toBeVisible();
  const empty = await link.boundingBox();
  expect(empty?.height ?? 0).toBeGreaterThanOrEqual(44);
  expect(empty?.width ?? 0).toBeGreaterThanOrEqual(44);
  await importChange(kenny);
  const waiting = await link.boundingBox();
  expect(waiting?.height ?? 0).toBeGreaterThanOrEqual(44);
  expect(waiting?.width ?? 0).toBeGreaterThanOrEqual(44);
  await kenny.getByRole("button", { name: "Discard" }).click();
  await expect(kenny.locator("p[role=status]").filter({ hasText: /^Discarded / })).toBeVisible();
});

test.describe("after a decision keyboard focus is on the status line, not the top of the page", () => {
  test("Update", async ({ pageSignedInAs }) => {
    const kenny = await pageSignedInAs("kenny", `/trips/${DECEMBER_TRIP}/inbox`);
    await importChange(kenny);
    await kenny.getByRole("button", { name: /^Update / }).click();
    const status = kenny.locator("p[role=status]").filter({ hasText: /^Updated / });
    await expect(status).toBeFocused();
    await kenny.getByRole("button", { name: "Undo" }).click();
    await expect(kenny.locator("p[role=status]").filter({ hasText: "back to how it was" })).toBeFocused();
  });

  test("Keep", async ({ pageSignedInAs }) => {
    const kenny = await pageSignedInAs("kenny", `/trips/${DECEMBER_TRIP}/inbox`);
    await importChange(kenny);
    await kenny.getByLabel("Use 9:00am").uncheck();
    await kenny.getByRole("button", { name: /^Keep .* as it is$/ }).click();
    await expect(kenny.locator("p[role=status]").filter({ hasText: /^Kept / })).toBeFocused();
  });

  test("Discard", async ({ pageSignedInAs }) => {
    const kenny = await pageSignedInAs("kenny", `/trips/${DECEMBER_TRIP}/inbox`);
    await importChange(kenny);
    await kenny.getByRole("button", { name: "Discard" }).click();
    await expect(kenny.locator("p[role=status]").filter({ hasText: /^Discarded / })).toBeFocused();
  });

  test("Add, from the buttons and from Edit first", async ({ pageSignedInAs }) => {
    const kenny = await pageSignedInAs("kenny", `/trips/${DECEMBER_TRIP}/inbox`);
    await importChange(kenny);
    await kenny.getByRole("button", { name: "Add as a new item" }).click();
    await expect(kenny.locator("p[role=status]").filter({ hasText: /^Added / })).toBeFocused();
    await importChange(kenny);
    await kenny.getByRole("button", { name: "Edit first" }).click();
    await kenny.getByRole("button", { name: /^Update / }).click();
    await expect(kenny.locator("p[role=status]").filter({ hasText: /^Updated / })).toBeFocused();
  });
});
