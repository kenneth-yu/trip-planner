import { afterEach, describe, expect, it, vi } from "vitest";
import { buildFixtureTrip, byTitle, FIXTURE_TODAY_MS, fixtureItem, USERS } from "@/fixtures/december-trip";
import { sleepPlan } from "@/domain/timeline/sleep-plan";
import { projectTrip } from "@/domain/visibility/project";
import { nightViolations } from "@/testing/night-invariants";
import { present } from "@/testing/present";
import type { Requester, TripAggregate } from "@/domain/types";
import { tripGrid } from "./trip-grid";

const kenny: Requester = { kind: "member", userId: USERS.kenny.id, homeZone: USERS.kenny.homeZone };

function airbnbNotSure(): TripAggregate {
  const agg = buildFixtureTrip();
  const airbnb = fixtureItem(agg, byTitle("Airbnb"));
  agg.items = agg.items.map((i) => (i.id === airbnb.id ? { ...i, status: "needs_review" } : i));
  return agg;
}

const gridOf = (agg: TripAggregate) => {
  const view = projectTrip(agg, kenny);
  return present(tripGrid(view, FIXTURE_TODAY_MS, sleepPlan(view)));
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe("the trip grid's production guard (WP-98)", () => {
  it("logs nothing when every night has its block or mark", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(gridOf(buildFixtureTrip()).fallbackNights).toBe(0);
    expect(log).not.toHaveBeenCalled();
  });

  it("draws a stay anyway when a night would come out blank, and logs one fixed event with no trip content", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const agg = airbnbNotSure();
    const grid = gridOf(agg);
    const airbnb = fixtureItem(agg, byTitle("Airbnb"));
    const dec10 = grid.days.findIndex((d) => d.key === "2026-12-10");
    expect(grid.fallbackNights).toBe(3);
    expect(grid.sleep.find((s) => s.from === dec10)).toMatchObject({ where: "Airbnb, 528 Nathan Road", stayId: airbnb.id, city: null, cityIndex: null, nights: 3 });
    expect(log.mock.calls).toEqual([["grid_invariant_fallback"]]);
    expect(nightViolations(agg, kenny, FIXTURE_TODAY_MS)).toEqual([]);
  });
});
