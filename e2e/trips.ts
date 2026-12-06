import { expect, type Page } from "@playwright/test";

export const DECEMBER_TRIP = "00000000-0000-4000-8300-000000000001";
export const STANFORD_HOTEL = "00000000-0000-4000-8400-000000000005";
export const LISBON_TRIP = "00000000-0000-4000-8300-000000000101";

export type StayTimeField = "checkInTime" | "checkOutTime";

export interface StayTime {
  value: string;
  estimated: boolean;
}

const ESTIMATED_NOTE = "Estimated. Change it if you know.";

/** Reads a stay's check-in or check-out time from its Edit form, and whether it is only the estimate. */
export async function readStayTime(page: Page, tripId: string, itemId: string, field: StayTimeField): Promise<StayTime> {
  await page.goto(`/trips/${tripId}/items/${itemId}/edit`);
  const input = page.locator(`[name=${field}]`);
  return { value: await input.inputValue(), estimated: (await input.locator("..").getByText(ESTIMATED_NOTE).count()) > 0 };
}

/** Saves a time through the Edit form. Passing what readStayTime returned puts it back exactly: an estimate is restored by clearing the field, since typing the same time would make it real. */
export async function setStayTime(page: Page, tripId: string, itemId: string, field: StayTimeField, time: string | StayTime): Promise<void> {
  const target = typeof time === "string" ? { value: time, estimated: false } : time;
  await page.goto(`/trips/${tripId}/items/${itemId}/edit`);
  await page.locator(`[name=${field}]`).fill(target.estimated ? "" : target.value);
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page).toHaveURL(/\/items\/[0-9a-f-]+$/);
  if (typeof time !== "string") expect(await readStayTime(page, tripId, itemId, field)).toEqual(target);
}

export async function addPlan(page: Page, tripId: string, plan: { title: string; date: string; starts: string; ends: string; onlyMe?: boolean; showAsBusy?: boolean }): Promise<void> {
  await page.goto(`/trips/${tripId}/add`);
  await page.getByLabel("Plan").check();
  await page.locator("[name=title]").fill(plan.title);
  await page.locator("[name=place]").fill("Tokyo");
  await page.locator("[name=date]").fill(plan.date);
  await page.locator("[name=starts]").fill(plan.starts);
  await page.locator("[name=ends]").fill(plan.ends);
  if (plan.onlyMe) {
    await page.getByRole("button", { name: "More details" }).click();
    await page.getByLabel("Only me").check();
    if (plan.showAsBusy) await page.getByLabel(/Show as busy/).check();
  }
  await page.getByRole("button", { name: "Add plan" }).click();
  await expect(page).toHaveURL(/added=/);
}
