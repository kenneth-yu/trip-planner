import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";

test.setTimeout(300_000);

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

interface FlightSpec {
  number: string;
  date: string;
  from: string;
  to: string;
  departs: string;
  arrives: string;
  alsoTick?: string[];
  onlyMe?: boolean;
}

async function addFlight(page: Page, tripPath: string, f: FlightSpec): Promise<void> {
  await page.goto(`${tripPath}/add`);
  await page.getByRole("radio", { name: "Flight" }).check();
  await page.locator("[name=flightNumber]").fill(f.number);
  await page.locator("[name=date]").fill(f.date);
  await page.locator("[name=from]").fill(f.from);
  await page.locator("[name=to]").fill(f.to);
  await page.locator("[name=departs]").fill(f.departs);
  await page.locator("[name=arrives]").fill(f.arrives);
  const who = page.getByRole("group", { name: "Who's flying" });
  for (const name of f.alsoTick ?? []) await who.getByLabel(name, { exact: true }).check();
  if (f.onlyMe) {
    await page.getByRole("button", { name: "More details" }).click();
    await page.getByLabel("Only me").check();
  }
  await page.getByRole("button", { name: "Add flight" }).click();
  await expect(page).toHaveURL(/added=/);
}

async function addStay(page: Page, tripPath: string, name: string, checkIn: string, checkOut: string): Promise<void> {
  await page.goto(`${tripPath}/add`);
  await page.getByRole("radio", { name: "Stay" }).check();
  await page.locator("[name=name]").fill(name);
  await page.locator("[name=place]").fill("Hong Kong");
  await page.locator("[name=checkInDate]").fill(checkIn);
  await page.locator("[name=checkOutDate]").fill(checkOut);
  await expect(page.getByRole("group", { name: "Who's staying" }).getByRole("checkbox", { checked: true })).toHaveCount(3);
  await page.getByRole("button", { name: "Add stay" }).click();
  await expect(page).toHaveURL(/added=/);
}

const SIZES = [
  { width: 320, height: 800 },
  { width: 390, height: 844 },
  { width: 1280, height: 900 },
];

test("Lwin, on part of the trip, is one line in Kenneth's day and his own day lands into the shared stay", async ({ pageSignedInAs }) => {
  const tag = Date.now().toString(36);
  const kenny = await pageSignedInAs("kenny", "/");
  const jacob = await pageSignedInAs("jacob", "/");
  const lwin = await pageSignedInAs("lwin", "/");
  const name = `Hong Kong with Lwin ${tag}`;
  const trip = await createTrip(kenny, name);
  try {
    await inviteEditor(kenny, trip, jacob);
    await inviteEditor(kenny, trip, lwin);

    const arrive = newYorkDate(10);
    const lwinLands = newYorkDate(12);
    const lwinLeaves = newYorkDate(14);
    const leave = newYorkDate(16);

    await addFlight(kenny, trip, { number: "CX 562", date: arrive, from: "HND", to: "HKG", departs: "08:50", arrives: "13:25", alsoTick: ["Jacob"] });
    await addFlight(kenny, trip, { number: "CX 548", date: leave, from: "HKG", to: "HND", departs: "10:00", arrives: "15:00", alsoTick: ["Jacob"] });
    await addStay(kenny, trip, "Cordis, 555 Shanghai Street", arrive, leave);

    await lwin.goto(`${trip}/add`);
    await lwin.getByRole("radio", { name: "Flight" }).check();
    const lwinWho = lwin.getByRole("group", { name: "Who's flying" });
    await expect(lwinWho.getByRole("checkbox", { checked: true })).toHaveCount(1);
    await expect(lwinWho.getByLabel("Lwin", { exact: true })).toBeChecked();
    expect(await seriousProblems(lwin)).toEqual([]);
    await lwinWho.getByLabel("Lwin", { exact: true }).uncheck();
    await lwin.locator("[name=flightNumber]").fill("CX 736");
    await lwin.locator("[name=date]").fill(lwinLands);
    await lwin.locator("[name=from]").fill("BKK");
    await lwin.locator("[name=to]").fill("HKG");
    await lwin.locator("[name=departs]").fill("10:25");
    await lwin.locator("[name=arrives]").fill("14:15");
    await lwin.getByRole("button", { name: "Add flight" }).click();
    await expect(lwin.getByText("Pick at least one person.")).toBeVisible();
    await lwin.getByRole("group", { name: "Who's flying" }).getByLabel("Lwin", { exact: true }).check();
    await lwin.getByRole("button", { name: "Add flight" }).click();
    await expect(lwin).toHaveURL(/added=/);
    await expect(lwin.getByRole("status").filter({ hasText: "Added CX736. Everyone on the trip can see it." })).toBeVisible();
    await addFlight(lwin, trip, { number: "CX 737", date: lwinLeaves, from: "HKG", to: "BKK", departs: "09:40", arrives: "11:35" });
    await addFlight(jacob, trip, { number: "CX 101", date: newYorkDate(13), from: "HKG", to: "TPE", departs: "18:00", arrives: "19:55", onlyMe: true });

    for (const colorScheme of ["light", "dark"] as const) {
      for (const size of SIZES) {
        await kenny.setViewportSize(size);
        await kenny.emulateMedia({ colorScheme });
        await kenny.goto(`${trip}?day=${lwinLands}`);
        const line = kenny.getByRole("link", { name: /2:15pm\s*Lwin lands from Bangkok · CX736/ }).filter({ visible: true });
        await expect(line).toHaveCount(1);
        const box = await line.boundingBox();
        expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
        expect(await seriousProblems(kenny)).toEqual([]);

        await lwin.setViewportSize(size);
        await lwin.emulateMedia({ colorScheme });
        await lwin.goto(`${trip}?day=${lwinLands}`);
        await expect(lwin.getByText("Staying at Cordis, 555 Shanghai Street").filter({ visible: true })).toHaveCount(1);
        await expect(lwin.getByText("Nowhere booked")).toHaveCount(0);
        expect(await seriousProblems(lwin)).toEqual([]);
      }
    }

    await kenny.setViewportSize({ width: 390, height: 844 });
    await kenny.goto(`${trip}?day=${lwinLands}`);
    await kenny.getByRole("link", { name: /Lwin lands from Bangkok/ }).filter({ visible: true }).click();
    await expect(kenny).toHaveURL(/\/items\/[0-9a-f-]{36}$/);
    await expect(kenny.getByRole("heading", { name: /CX736/ })).toBeVisible();
    await expect(kenny.getByText("Lwin's flight")).toBeVisible();
    expect(await seriousProblems(kenny)).toEqual([]);

    await kenny.goto(`${trip}?day=all`);
    const kennyPage = await kenny.content();
    expect(kennyPage).not.toContain("CX101");
    expect(kennyPage).not.toContain("Taipei");
    await expect(kenny.getByRole("link", { name: /Lwin flies to Bangkok · CX737/ }).first()).toBeAttached();

    await jacob.goto(`${trip}?day=${arrive}`);
    await expect(jacob.getByText("Check in").filter({ visible: true }).first()).toBeVisible();
    await expect(jacob.getByRole("link", { name: /Kenneth/ }).filter({ visible: true })).toHaveCount(0);
  } finally {
    await kenny.setViewportSize({ width: 390, height: 844 });
    await deleteTrip(kenny, trip, name);
  }
});
