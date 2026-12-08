import AxeBuilder from "@axe-core/playwright";
import type { Locator, Page } from "@playwright/test";
import { expect, test, type DemoUser } from "./fixtures";
import { DECEMBER_TRIP } from "./trips";

const DESKTOP = { width: 1440, height: 900 };
const DEMO_TRIPS: { name: string; path: string; owner: DemoUser }[] = [
  { name: "the December trip", path: `/trips/${DECEMBER_TRIP}`, owner: "kenny" },
  { name: "Chicago weekend", path: "/trips/00000000-0000-4000-8300-000000000102", owner: "kenny" },
  { name: "Tokyo and Kyoto with friends", path: "/trips/00000000-0000-4000-8300-000000000103", owner: "kenny" },
  { name: "London and Edinburgh", path: "/trips/00000000-0000-4000-8300-000000000104", owner: "juno" },
];

const VARIANT = "Asia 2027, places as addresses";
const VARIANT_STAYS = [
  { name: "Hotel Kikyo Asakusa", place: "Hotel Kikyo Asakusa, 2-14-3 Asakusa, Taito-ku, Tokyo 111-0032, Japan", checkIn: "2027-12-02", checkOut: "2027-12-05" },
  { name: "Kestrel Hotel", place: "Kestrel Hotel, 42 Fife Street, Mong Kok, Kowloon, Hong Kong", checkIn: "2027-12-05", checkOut: "2027-12-06" },
  { name: "Lychee Hotel Luohu", place: "No.88 Jianshe Road, Luohu District, Shenzhen, China 518010", checkIn: "2027-12-06", checkOut: "2027-12-10" },
  { name: "Cordis Hong Kong", place: "Cordis Hong Kong, 555 Shanghai Street, Mong Kok, Kowloon, Hong Kong", checkIn: "2027-12-10", checkOut: "2027-12-13" },
  { name: "Hotel Kikyo Asakusa", place: "Hotel Kikyo Asakusa, 2-14-3 Asakusa, Taito-ku, Tokyo 111-0032, Japan", checkIn: "2027-12-13", checkOut: "2027-12-15" },
];
const VARIANT_FLIGHTS = [
  { number: "CX562", date: "2027-12-05", from: "NRT", to: "HKG", departs: "08:50", arrives: "13:25" },
  { number: "CX573", date: "2027-12-13", from: "HKG", to: "NRT", departs: "10:30", arrives: "15:30" },
];
const VARIANT_SLEEP = [/^Tokyo, \w+ Dec 2 to \w+ Dec 5, 3 nights/, /^Hong Kong, \w+ Dec 5 to \w+ Dec 6, 1 night/, /^Shenzhen, \w+ Dec 6 to \w+ Dec 10, 4 nights/, /^Hong Kong, \w+ Dec 10 to \w+ Dec 13, 3 nights/, /^Tokyo, \w+ Dec 13 to \w+ Dec 15, 2 nights/];

interface Box {
  x: number;
  y: number;
  right: number;
  title: string;
}

async function boxOf(locator: Locator): Promise<Box> {
  const b = await locator.boundingBox();
  expect(b).not.toBeNull();
  return { x: b?.x ?? 0, y: b?.y ?? 0, right: (b?.x ?? 0) + (b?.width ?? 0), title: (await locator.getAttribute("title")) ?? "" };
}

function todayWhereTheDateIsFurthestAhead(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Pacific/Kiritimati" }).format(new Date());
}

async function sleepingIn(page: Page): Promise<{ blocks: Box[]; marks: Box[]; days: { key: string; box: Box }[] }> {
  const grid = page.locator("section").filter({ has: page.getByText("Sleeping in", { exact: true }) }).filter({ visible: true }).first();
  await expect(grid).toBeVisible();
  const blocks = await Promise.all((await grid.locator('a[title*=" night"]').all()).map(boxOf));
  const marks = await Promise.all((await grid.getByRole("link", { name: /^(Need a bed|On the plane)$/ }).all()).map(boxOf));
  const links = await grid.locator('a[href^="?day="]').all();
  const dayLinks = await Promise.all(links.map(async (h) => ({ key: (await h.getAttribute("href"))?.slice(5) ?? "", box: await boxOf(h) })));
  const headRow = Math.min(...dayLinks.map((d) => d.box.y));
  const days = dayLinks.filter((d) => Math.abs(d.box.y - headRow) <= 1);
  return { blocks: blocks.sort((a, b) => a.x - b.x), marks, days: days.sort((a, b) => a.box.x - b.box.x) };
}

const dates = (title: string) => /(\w{3} \w{3} \d+) to (\w{3} \w{3} \d+)/.exec(title);

async function expectNightsAccounted(page: Page, label: string): Promise<void> {
  const { blocks, marks, days } = await sleepingIn(page);
  expect(days.length, `${label}: the grid has day columns`).toBeGreaterThan(1);
  const today = todayWhereTheDateIsFurthestAhead();
  for (let i = 0; i + 1 < days.length; i++) {
    const boundary = days[i].box.right;
    const over = [...blocks, ...marks].filter((b) => b.x < boundary - 1 && b.right > boundary + 1);
    if (days[i].key < today && over.length === 0) continue;
    expect(over.length, `${label}: the night of ${days[i].key} holds one block or mark`).toBe(1);
  }
  for (let i = 1; i < blocks.length; i++) {
    const out = dates(blocks[i - 1].title)?.[2];
    const into = dates(blocks[i].title)?.[1];
    if (out && out === into) expect(Math.abs(blocks[i].x - blocks[i - 1].right), `${label}: ${out} check-out and check-in blocks touch`).toBeLessThanOrEqual(1);
  }
}

async function expectNoSeriousAxe(page: Page, label: string): Promise<void> {
  const results = await new AxeBuilder({ page }).analyze();
  const serious = results.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join("; ")}`);
  expect(serious, `${label} at 1440 px`).toEqual([]);
}

async function addFlight(page: Page, trip: string, flight: (typeof VARIANT_FLIGHTS)[number]): Promise<void> {
  await page.goto(`${trip}/add`);
  await page.getByLabel("Flight", { exact: true }).check();
  await page.locator("[name=flightNumber]").fill(flight.number);
  await page.locator("[name=date]").fill(flight.date);
  await page.locator("[name=from]").fill(flight.from);
  await page.locator("[name=to]").fill(flight.to);
  await page.locator("[name=departs]").fill(flight.departs);
  await page.locator("[name=arrives]").fill(flight.arrives);
  await page.getByRole("button", { name: "Add flight" }).click();
  await expect(page).toHaveURL(/added=/);
}

async function addStay(page: Page, trip: string, stay: (typeof VARIANT_STAYS)[number]): Promise<void> {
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

test.describe("WP-98: Sleeping in at 1440 px", () => {
  for (const trip of DEMO_TRIPS) {
    test(`every night of ${trip.name} holds a block or a mark, and change days touch`, async ({ pageSignedInAs }) => {
      const page = await pageSignedInAs(trip.owner, "/");
      await page.setViewportSize(DESKTOP);
      await page.goto(trip.path);
      await expectNightsAccounted(page, trip.name);
      await expectNoSeriousAxe(page, trip.name);
    });
  }

  test("the December trip with every place saved as an address shows each city, and change days touch", async ({ pageSignedInAs }, testInfo) => {
    test.setTimeout(240_000);
    const page = await pageSignedInAs("kenny", "/trips/new");
    await page.getByLabel("Trip name").fill(VARIANT);
    await page.getByRole("button", { name: "Create trip" }).click();
    await expect(page).toHaveURL(/\/trips\/[0-9a-f-]{36}/);
    const trip = new URL(page.url()).pathname;
    try {
      for (const flight of VARIANT_FLIGHTS) await addFlight(page, trip, flight);
      for (const stay of VARIANT_STAYS) await addStay(page, trip, stay);
      await page.setViewportSize(DESKTOP);
      await page.goto(trip);
      const { blocks } = await sleepingIn(page);
      expect(blocks.map((b) => b.title)).toHaveLength(VARIANT_SLEEP.length);
      blocks.forEach((b, i) => expect(b.title).toMatch(VARIANT_SLEEP[i]));
      await expectNightsAccounted(page, VARIANT);
      await expectNoSeriousAxe(page, VARIANT);
      await page.screenshot({ path: testInfo.outputPath("variant-1440.png"), fullPage: true });
    } finally {
      await page.goto(`${trip}/settings/delete`);
      await page.getByLabel("Type the trip name to confirm").fill(VARIANT);
      await page.getByRole("button", { name: "Delete trip" }).click();
      await expect(page).not.toHaveURL(new RegExp(trip));
    }
  });
});
