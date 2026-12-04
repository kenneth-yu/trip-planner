import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";

test.setTimeout(240_000);

function newYorkDate(daysFromToday: number): string {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
  const ms = Date.parse(`${today}T00:00:00Z`) + daysFromToday * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}

async function seriousProblems(page: Page): Promise<string[]> {
  const result = await new AxeBuilder({ page }).analyze();
  return result.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => `${v.id}: ${v.help}`);
}

async function createTrip(page: Page, name: string): Promise<string> {
  await page.goto("/trips/new");
  await page.getByLabel("Trip name").fill(name);
  await page.getByRole("button", { name: "Create trip" }).click();
  await expect(page).toHaveURL(/\/trips\/[0-9a-f-]{36}/);
  return new URL(page.url()).pathname;
}

async function addFlight(page: Page, tripPath: string, flight: { number: string; date: string; alsoTick?: string[] }): Promise<string> {
  await page.goto(`${tripPath}/add`);
  await page.locator("[name=flightNumber]").fill(flight.number);
  await page.locator("[name=date]").fill(flight.date);
  await page.locator("[name=from]").fill("JFK");
  await page.locator("[name=to]").fill("BOS");
  await page.locator("[name=departs]").fill("09:00");
  await page.locator("[name=arrives]").fill("10:20");
  for (const name of flight.alsoTick ?? []) await page.getByRole("group", { name: "Who's flying" }).getByLabel(name, { exact: true }).check();
  await page.getByRole("button", { name: "Add flight" }).click();
  await expect(page).toHaveURL(/added=/);
  await page.getByRole("link", { name: new RegExp(flight.number) }).filter({ visible: true }).first().click();
  await expect(page).toHaveURL(/\/items\/[0-9a-f-]{36}$/);
  return new URL(page.url()).pathname;
}

async function inviteEditor(owner: Page, tripPath: string, invitee: Page): Promise<void> {
  await owner.goto(`${tripPath}/share`);
  await owner.getByLabel("Editor: can add and change things.").check();
  await owner.getByRole("button", { name: "Create invite link" }).click();
  const link = await owner.getByLabel("Invite link").inputValue();
  await invitee.goto(link);
  await invitee.getByRole("button", { name: "Join this trip" }).click();
  await expect(invitee).toHaveURL(new RegExp(tripPath));
  const joined = invitee.getByRole("status").filter({ hasText: /^You joined as / });
  await expect(joined).toBeVisible();
  const cleared = invitee.waitForResponse((r) => r.request().method() === "POST" && r.ok());
  await joined.click();
  await expect(joined).toHaveCount(0);
  await cleared;
}

async function deleteTrip(owner: Page, tripPath: string, name: string): Promise<void> {
  await owner.goto(`${tripPath}/settings/delete`);
  await owner.getByLabel("Type the trip name to confirm").fill(name);
  await owner.getByRole("button", { name: "Delete trip" }).click();
  await expect(owner).not.toHaveURL(new RegExp(tripPath));
}

async function setOwnCode(page: Page, itemPath: string, firstName: string, code: string): Promise<void> {
  await page.goto(`${itemPath}/edit`);
  const details = page.getByRole("button", { name: "More details" });
  if (await details.isVisible()) await details.click();
  const group = page.getByRole("group", { name: "Confirmation code" });
  const field = (await group.count()) ? group.getByLabel(firstName, { exact: true }) : page.getByLabel("Confirmation code", { exact: true });
  await field.fill(code);
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page).toHaveURL(/\/items\/[0-9a-f-]{36}$/);
}

test("Kenneth and Jacob each see only their own code on a shared flight, and Lwin, an editor, sees only his own", async ({ pageSignedInAs }) => {
  const tag = Date.now().toString(36);
  const kenny = await pageSignedInAs("kenny", "/");
  const jacob = await pageSignedInAs("jacob", "/");
  const lwin = await pageSignedInAs("lwin", "/");
  const KENNY_CODE = `KEN${tag}`.toUpperCase().slice(0, 12);
  const JACOB_CODE = `JAC${tag}`.toUpperCase().slice(0, 12);
  const LWIN_CODE = `LWI${tag}`.toUpperCase().slice(0, 12);

  const name = `Boston codes ${tag}`;
  const trip = await createTrip(kenny, name);
  try {
    await inviteEditor(kenny, trip, jacob);
    const shared = await addFlight(kenny, trip, { number: "B6431", date: newYorkDate(10), alsoTick: ["Jacob"] });
    await setOwnCode(kenny, shared, "Kenneth", KENNY_CODE);

    await jacob.goto(`${shared}/edit`);
    const jacobDetails = jacob.getByRole("button", { name: "More details" });
    if (await jacobDetails.isVisible()) await jacobDetails.click();
    await expect(jacob.getByText("Kenneth's code is kept. Only Kenneth can see it.")).toBeVisible();
    await expect(jacob.getByRole("group", { name: "Confirmation code" }).getByRole("textbox")).toHaveCount(1);
    expect(await jacob.content()).not.toContain(KENNY_CODE);
    expect(await seriousProblems(jacob)).toEqual([]);
    await jacob.getByRole("group", { name: "Confirmation code" }).getByRole("textbox").fill(JACOB_CODE);
    await jacob.getByRole("button", { name: "Save changes" }).click();
    await expect(jacob).toHaveURL(/\/items\/[0-9a-f-]{36}$/);

    await inviteEditor(kenny, trip, lwin);
    const own = await addFlight(lwin, trip, { number: "B6433", date: newYorkDate(12) });
    await setOwnCode(lwin, own, "Lwin", LWIN_CODE);

    await kenny.goto(shared);
    await expect(kenny.getByText(KENNY_CODE)).toBeVisible();
    expect(await kenny.content()).not.toContain(JACOB_CODE);
    expect(await seriousProblems(kenny)).toEqual([]);

    await jacob.goto(shared);
    await expect(jacob.getByText(JACOB_CODE)).toBeVisible();
    expect(await jacob.content()).not.toContain(KENNY_CODE);

    await lwin.goto(shared);
    await expect(lwin.getByRole("heading", { name: /B6431/ })).toBeVisible();
    const lwinShared = await lwin.content();
    for (const hidden of [KENNY_CODE, JACOB_CODE, "Confirmation code", "code is kept"]) expect(lwinShared).not.toContain(hidden);
    expect(await seriousProblems(lwin)).toEqual([]);

    await lwin.goto(own);
    await expect(lwin.getByText(LWIN_CODE)).toBeVisible();
    expect(await seriousProblems(lwin)).toEqual([]);
    await kenny.goto(own);
    await expect(kenny.getByRole("heading", { name: /B6433/ })).toBeVisible();
    expect(await kenny.content()).not.toContain(LWIN_CODE);

    await kenny.goto(`${shared}/edit`);
    const kennyDetails = kenny.getByRole("button", { name: "More details" });
    if (await kennyDetails.isVisible()) await kennyDetails.click();
    await expect(kenny.getByText("Jacob's code is kept. Only Jacob can see it.")).toBeVisible();
    await kenny.getByRole("button", { name: "Save changes" }).click();
    await jacob.goto(shared);
    await expect(jacob.getByText(JACOB_CODE)).toBeVisible();
  } finally {
    await deleteTrip(kenny, trip, name);
  }
});
