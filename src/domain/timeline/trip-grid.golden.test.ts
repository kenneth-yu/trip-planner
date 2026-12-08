import { describe, expect, it } from "vitest";
import { buildFixtureTrip, fixture, fixtureItem, fixtureUuid, TRAVELERS, USERS } from "@/fixtures/december-trip";
import { buildDemoTrip, demoOwner, DEMO_TRIPS, PACKED_TRIP, SHARED_TRIP } from "@/fixtures/demo-trips";
import { buildDays } from "@/domain/time/days";
import { fromLocal } from "@/domain/time/format";
import { projectTrip } from "@/domain/visibility/project";
import type { Item, Requester, TripAggregate } from "@/domain/types";
import { sleepPlan } from "./sleep-plan";
import { buildTripGrid, dayStrip, phoneOverview } from "./trip-grid";

const member = (user: (typeof USERS)[keyof typeof USERS]): Requester => ({ kind: "member", userId: user.id, homeZone: user.homeZone });

const PRIVATE_STAY = "Guesthouse on Tung Choi Street";
const PRIVATE_ADDRESS = "88 Tung Choi Street, Mong Kok, Kowloon, Hong Kong";

function withPrivateStay(): TripAggregate {
  const agg = buildFixtureTrip();
  const base = fixtureItem(agg, (i) => i.type === "stay" && i.title === "Lychee Hotel Luohu");
  const stay: Item = {
    ...base,
    id: fixtureUuid(9, 1),
    title: PRIVATE_STAY,
    start: fromLocal("2026-12-09T15:00", "Asia/Hong_Kong"),
    end: fromLocal("2026-12-10T11:00", "Asia/Hong_Kong"),
    startIsEstimated: false,
    endIsEstimated: false,
    location: { name: PRIVATE_STAY, address: PRIVATE_ADDRESS },
    stay: { propertyName: PRIVATE_STAY, kind: "rental" },
    travelerIds: [TRAVELERS.kenny],
    visibility: "only_me",
    visibleToUserIds: [],
    showAsBusy: false,
    deadlines: [],
    private: [],
    createdBy: USERS.kenny.id,
    updatedBy: USERS.kenny.id,
  };
  return { ...agg, items: [...agg.items, stay] };
}

const cases: { name: string; agg: TripAggregate; requester: Requester; nowMs: number }[] = [
  { name: "december-kenny", agg: buildFixtureTrip(), requester: member(USERS.kenny), nowMs: Date.parse(fixture.today) },
  { name: "december-jacob", agg: buildFixtureTrip(), requester: member(USERS.jacob), nowMs: Date.parse(fixture.today) },
  { name: "december-kenny-mid-trip", agg: buildFixtureTrip(), requester: member(USERS.kenny), nowMs: Date.parse("2026-12-08T03:00:00Z") },
  { name: "december-private-stay-kenny", agg: withPrivateStay(), requester: member(USERS.kenny), nowMs: Date.parse(fixture.today) },
  { name: "december-private-stay-jacob", agg: withPrivateStay(), requester: member(USERS.jacob), nowMs: Date.parse(fixture.today) },
  ...DEMO_TRIPS.map((spec) => ({ name: `demo-${spec.index}`, agg: buildDemoTrip(spec), requester: member(USERS[demoOwner(spec)]), nowMs: Date.parse("2026-11-26T17:00:00Z") })),
  { name: "demo-3-mid-trip", agg: buildDemoTrip(PACKED_TRIP), requester: member(USERS.jacob), nowMs: Date.parse("2027-03-10T03:00:00Z") },
  { name: "demo-4-viewer", agg: buildDemoTrip(SHARED_TRIP), requester: member(USERS.wren), nowMs: Date.parse("2026-11-26T17:00:00Z") },
];

function timeline(agg: TripAggregate, requester: Requester, nowMs: number) {
  const view = projectTrip(agg, requester);
  const plan = sleepPlan(view);
  const grid = buildTripGrid(view, nowMs, plan);
  return { plan, grid, strip: grid ? dayStrip(grid) : null, overview: grid ? phoneOverview(grid, [], fixture.today.slice(0, 10)) : null, days: buildDays(view) };
}

describe("the trip grid, days and sleep plan match their goldens", () => {
  it.each(cases)("$name matches its golden and gives the same answer twice", async ({ name, agg, requester, nowMs }) => {
    const first = timeline(agg, requester, nowMs);
    expect(timeline(agg, requester, nowMs)).toEqual(first);
    await expect(`${JSON.stringify(first, null, 1)}\n`).toMatchFileSnapshot(`./__golden__/${name}.json`);
  });

  it("an address-only stay only Kenny can see is in his timeline and nowhere in Jacob's, built right after his", () => {
    const agg = withPrivateStay();
    const now = Date.parse(fixture.today);
    const kenny = JSON.stringify(timeline(agg, member(USERS.kenny), now));
    const jacob = JSON.stringify(timeline(agg, member(USERS.jacob), now));
    expect(kenny).toContain(PRIVATE_STAY);
    expect(jacob).not.toContain(PRIVATE_STAY);
    expect(jacob).not.toContain("Tung Choi");
  });
});
