import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./fixtures";

const TRIP = "Change days, address-only Hong Kong";

const STAYS = [
  { name: "Hotel Kikyo Asakusa", place: "Tokyo", checkIn: "2027-03-10", checkOut: "2027-03-12" },
  { name: "Cordis, 555 Shanghai Street", place: "Cordis Hong Kong, 555 Shanghai Street, Mong Kok, Kowloon, Hong Kong", checkIn: "2027-03-12", checkOut: "2027-03-14" },
  { name: "Lychee Hotel Luohu", place: "Shenzhen", checkIn: "2027-03-14", checkOut: "2027-03-16" },
];

async function box(locator: Locator): Promise<{ x: number; width: number }> {
  const b = await locator.boundingBox();
  expect(b).not.toBeNull();
  return b ?? { x: 0, width: 0 };
}

async function addStay(page: Page, trip: string, stay: (typeof STAYS)[number]): Promise<void> {
  await page.goto(`${trip}/add`);
  await page.getByLabel("Stay", { exact: true }).check();
  await page.getByRole("group", { name: "Is it booked?" }).getByLabel("Yes", { exact: true }).check();
  await page.locator("[name=name]").fill(stay.name);
  await page.locator("[name=place]").fill(stay.place);
  await page.locator("[name=checkInDate]").fill(stay.checkIn);
  await page.locator("[name=checkOutDate]").fill(stay.checkOut);
  await page.getByRole("button", { name: "Add stay" }).click();
  await expect(page).toHaveURL(/added=/);
}

test("WP-96: an address-only Hong Kong stay shows as Hong Kong, and change days meet with no gap at 1440 and at 390", async ({ pageSignedInAs }, testInfo) => {
  test.setTimeout(180_000);
  const page = await pageSignedInAs("kenny", "/trips/new");
  await page.getByLabel("Trip name").fill(TRIP);
  await page.getByRole("button", { name: "Create trip" }).click();
  await expect(page).toHaveURL(/\/trips\/[0-9a-f-]{36}/);
  const trip = new URL(page.url()).pathname;
  try {
    for (const stay of STAYS) await addStay(page, trip, stay);

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${trip}?day=2027-03-12`);
    const blocks = page.locator('a[title*=" night"]').filter({ visible: true });
    await expect(blocks).toHaveCount(3);
    await expect(page.getByRole("link", { name: /^Hong Kong\s*, Fri Mar 12 to Sun Mar 14,\s*2 nights, Cordis, 555 Shanghai Street$/ })).toBeVisible();
    const boxes = await Promise.all((await blocks.all()).map(async (b) => ({ ...(await box(b)), radius: await b.evaluate((el) => [getComputedStyle(el).borderTopLeftRadius, getComputedStyle(el).borderTopRightRadius]) })));
    const sorted = [...boxes].sort((a, b) => a.x - b.x);
    for (let i = 1; i < sorted.length; i++) {
      expect(Math.abs(sorted[i - 1].x + sorted[i - 1].width - sorted[i].x)).toBeLessThanOrEqual(0.5);
      expect(sorted[i - 1].radius[1]).toBe("0px");
      expect(sorted[i].radius[0]).toBe("0px");
    }
    expect(sorted[0].radius[0]).not.toBe("0px");
    expect(sorted.at(-1)?.radius[1]).not.toBe("0px");
    await page.screenshot({ path: testInfo.outputPath("grid-1440.png") });

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(trip);
    const overview = page.getByRole("region", { name: "Trip at a glance" });
    await expect(overview.getByText("Hong Kong until Sun Mar 14", { exact: true })).toBeVisible();
    await overview.screenshot({ path: testInfo.outputPath("overview-390.png") });
  } finally {
    await page.goto(`${trip}/settings/delete`);
    await page.getByLabel("Type the trip name to confirm").fill(TRIP);
    await page.getByRole("button", { name: "Delete trip" }).click();
    await expect(page).not.toHaveURL(new RegExp(trip));
  }
});
