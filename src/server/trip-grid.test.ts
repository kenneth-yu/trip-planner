import { afterEach, describe, expect, it, vi } from "vitest";
import { buildFixtureTrip, byTitle, FIXTURE_TODAY_MS, fixtureItem, USERS } from "@/fixtures/december-trip";
import { buildAddressOnlyTrip } from "@/fixtures/december-address-only";
import { buildDemoTrip, DEMO_TRIPS } from "@/fixtures/demo-trips";
import { stayCityUnknown } from "@/domain/checks/checks";
import { sleepPlan } from "@/domain/timeline/sleep-plan";
import * as grids from "@/domain/timeline/trip-grid";
import { projectTrip } from "@/domain/visibility/project";
import { nightViolations } from "@/testing/night-invariants";
import { present } from "@/testing/present";
import type { Requester, TripAggregate } from "@/domain/types";
import { tripGrid } from "./trip-grid";

vi.mock("@/domain/timeline/trip-grid", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/domain/timeline/trip-grid")>();
  return { ...actual, buildTripGrid: vi.fn(actual.buildTripGrid) };
});

const kenny: Requester = { kind: "member", userId: USERS.kenny.id, homeZone: USERS.kenny.homeZone };

const viewersOf = (agg: TripAggregate): Requester[] => [
  ...agg.memberships.map((m): Requester => ({ kind: "member", userId: m.userId, homeZone: USERS.kenny.homeZone })),
  ...(agg.shareLink?.enabled ? [{ kind: "link" as const, homeZone: USERS.kenny.homeZone }] : []),
];

function airbnbNotSure(): TripAggregate {
  const agg = buildFixtureTrip();
  const airbnb = fixtureItem(agg, byTitle("Cordis"));
  agg.items = agg.items.map((i) => (i.id === airbnb.id ? { ...i, status: "needs_review" } : i));
  return agg;
}

const gridOf = (agg: TripAggregate, viewer: Requester = kenny) => {
  const view = projectTrip(agg, viewer);
  return present(tripGrid(view, FIXTURE_TODAY_MS, sleepPlan(view)));
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe("the trip grid's production guard (WP-98)", () => {
  const known: [string, TripAggregate][] = [
    ["the December trip", buildFixtureTrip()],
    ["the December trip with address-only stays", buildAddressOnlyTrip()],
    ["the December trip with the Airbnb not sure yet", airbnbNotSure()],
    ...DEMO_TRIPS.map((spec): [string, TripAggregate] => [spec.name, buildDemoTrip(spec)]),
  ];

  it.each(known)("logs nothing on %s, for every member and the link", (_, agg) => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    for (const viewer of viewersOf(agg)) {
      const view = projectTrip(agg, viewer);
      expect(tripGrid(view, FIXTURE_TODAY_MS, sleepPlan(view))?.fallbackNights ?? 0).toBe(0);
    }
    expect(log).not.toHaveBeenCalled();
  });

  it("draws nights covered only by a stay that is not sure yet in that stay's city and colour, says so, and raises no city finding", () => {
    const agg = airbnbNotSure();
    const confirmed = gridOf(buildFixtureTrip());
    const grid = gridOf(agg);
    const airbnb = fixtureItem(agg, byTitle("Cordis"));
    const dec10 = grid.days.findIndex((d) => d.key === "2026-12-10");
    const before = present(confirmed.sleep.find((s) => s.from === dec10));
    const span = present(grid.sleep.find((s) => s.from === dec10));
    expect(span).toMatchObject({ where: "Hong Kong", city: "Hong Kong", cityIndex: before.cityIndex, stayId: airbnb.id, nights: 3, unsure: true });
    expect(span.label).toMatch(/^Hong Kong, Thu Dec 10 to Sun Dec 13, 3 nights, .*, not sure yet$/);
    expect(grid.sleep.filter((s) => s.unsure)).toHaveLength(1);
    expect(stayCityUnknown(projectTrip(agg, kenny))).toEqual([]);
    expect(nightViolations(agg, kenny, FIXTURE_TODAY_MS)).toEqual([]);
  });

  it("logs one fixed event with no trip content when the sleep row needed its fallback", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const actual = await vi.importActual<typeof grids>("@/domain/timeline/trip-grid");
    vi.mocked(grids.buildTripGrid).mockImplementationOnce((...args) => ({ ...present(actual.buildTripGrid(...args)), fallbackNights: 2 }));
    expect(gridOf(buildFixtureTrip()).fallbackNights).toBe(2);
    expect(log.mock.calls).toEqual([["grid_invariant_fallback"]]);
  });
});
