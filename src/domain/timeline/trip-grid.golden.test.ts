import { describe, expect, it } from "vitest";
import { buildFixtureTrip, fixture, USERS } from "@/fixtures/december-trip";
import { buildDemoTrip, DEMO_TRIPS, PACKED_TRIP } from "@/fixtures/demo-trips";
import { buildDays } from "@/domain/time/days";
import { projectTrip } from "@/domain/visibility/project";
import type { Requester, TripAggregate } from "@/domain/types";
import { sleepPlan } from "./sleep-plan";
import { buildTripGrid, dayStrip, phoneOverview } from "./trip-grid";

const member = (user: (typeof USERS)[keyof typeof USERS]): Requester => ({ kind: "member", userId: user.id, homeZone: user.homeZone });

const cases: { name: string; agg: TripAggregate; requester: Requester; nowMs: number }[] = [
  { name: "december-kenny", agg: buildFixtureTrip(), requester: member(USERS.kenny), nowMs: Date.parse(fixture.today) },
  { name: "december-jacob", agg: buildFixtureTrip(), requester: member(USERS.jacob), nowMs: Date.parse(fixture.today) },
  { name: "december-kenny-mid-trip", agg: buildFixtureTrip(), requester: member(USERS.kenny), nowMs: Date.parse("2026-12-08T03:00:00Z") },
  ...DEMO_TRIPS.map((spec) => ({ name: `demo-${spec.index}`, agg: buildDemoTrip(spec), requester: member(USERS.kenny), nowMs: Date.parse("2026-11-26T17:00:00Z") })),
  { name: "demo-3-mid-trip", agg: buildDemoTrip(PACKED_TRIP), requester: member(USERS.jacob), nowMs: Date.parse("2027-03-10T03:00:00Z") },
];

function timeline(agg: TripAggregate, requester: Requester, nowMs: number) {
  const view = projectTrip(agg, requester);
  const plan = sleepPlan(view);
  const grid = buildTripGrid(view, nowMs, plan);
  return { plan, grid, strip: grid ? dayStrip(grid) : null, overview: grid ? phoneOverview(grid, [], fixture.today.slice(0, 10)) : null, days: buildDays(view) };
}

describe("the trip grid, days and sleep plan are unchanged by the hot path work", () => {
  it.each(cases)("$name matches what main produced before WP-93", async ({ name, agg, requester, nowMs }) => {
    const first = timeline(agg, requester, nowMs);
    expect(timeline(agg, requester, nowMs)).toEqual(first);
    await expect(`${JSON.stringify(first, null, 1)}\n`).toMatchFileSnapshot(`./__golden__/${name}.json`);
  });
});
