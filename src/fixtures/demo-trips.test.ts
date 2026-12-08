import { sleepPlan } from "@/domain/timeline/sleep-plan";
import { describe, expect, it } from "vitest";
import { present } from "@/testing/present";
import { projectTrip } from "@/domain/visibility/project";
import { buildTripGrid } from "@/domain/timeline/trip-grid";
import { buildDays, groupFreeDays } from "@/domain/time/days";
import { runChecks } from "@/domain/checks/checks";
import { tripScreens } from "@/testing/night-invariants";
import { personalView } from "@/domain/people/personal";
import { tipsFor } from "@/domain/smarts/tips";
import type { Requester, TripAggregate } from "@/domain/types";
import { buildDemoTrip, DEMO_TRIPS, EMPTY_TRIP, PACKED_TRIP, SHARED_TRIP, SHARED_TRIP_ITEMS, SPARSE_TRIP } from "./demo-trips";
import { USERS } from "./december-trip";
import { FIXTURE_TODAY_MS } from "@/fixtures/december-trip";

const NY = "America/New_York";
const as = (user: keyof typeof USERS): Requester => ({ kind: "member", userId: USERS[user].id, homeZone: NY });
const kenny = as("kenny");
const now = new Date("2026-11-26T12:00:00-05:00").getTime();
const viewOf = (spec: typeof EMPTY_TRIP) => projectTrip(buildDemoTrip(spec), kenny);

describe("empty trip", () => {
  it("has nothing to draw", () => {
    const view = viewOf(EMPTY_TRIP);
    expect(view.items).toEqual([]);
    expect(buildTripGrid(view, now, sleepPlan(view))).toBeNull();
    expect(buildDays(view)).toEqual([]);
  });
});

describe("sparse trip", () => {
  const view = viewOf(SPARSE_TRIP);
  const grid = present(buildTripGrid(view, now, sleepPlan(view)));

  it("is a weekend with one stay and two flights", () => {
    expect(grid.days.map((d) => `${d.weekday} ${d.day}`)).toEqual(["Fri 16", "Sat 17", "Sun 18"]);
    expect(grid.sleep.map((s) => [s.city, s.nights])).toEqual([["Chicago", 2]]);
    expect(grid.plans.every((p) => p.length === 0)).toBe(true);
  });

  it("calls the middle day free", () => {
    expect(groupFreeDays(buildDays(view)).filter((g) => g.isFree).map((g) => g.header)).toEqual(["Sat Apr 17"]);
  });
});

describe("packed trip", () => {
  const view = viewOf(PACKED_TRIP);
  const grid = present(buildTripGrid(view, now, sleepPlan(view)));
  const perDay = grid.plans.map((p) => p.length);

  it("has many events a day", () => {
    expect(view.items.length).toBeGreaterThanOrEqual(35);
    expect(Math.max(...perDay)).toBeGreaterThanOrEqual(8);
  });

  it("routes through Tokyo and Kyoto by train, and back", () => {
    expect(grid.route).toEqual(["New York", "Tokyo", "Kyoto", "Tokyo", "New York"]);
    expect(grid.travel.flat().filter((t) => t.kind === "transfer").map((t) => t.title)).toEqual(["Nozomi 17 to Kyoto", "Nozomi 208 to Tokyo"]);
    expect(grid.travel.flat().filter((t) => t.kind === "missing")).toEqual([]);
  });

  it("shows Jacob's hidden plan to Kenny only as Busy", () => {
    expect(grid.plans.flat().filter((p) => p.title === "Busy")).toHaveLength(1);
    expect(JSON.stringify(grid)).not.toContain("Ring shopping");
  });

  it("keeps the unclear booking apart and flags it as an overlap", () => {
    expect(grid.unsure.map((u) => u.title)).toEqual(["Stay at Booking.com reservation 4471"]);
    expect(runChecks(view, { nowMs: FIXTURE_TODAY_MS }).some((f) => f.kind === "overlapping_stays")).toBe(true);
  });

  it("flies home on the day US clocks change, and the landing says so", () => {
    const sunday = grid.travel[grid.days.findIndex((d) => d.key === "2027-03-14")];
    expect(sunday.map((t) => `${t.title} ${t.time}`)).toContain("Land in New York 10:55am, clocks \u221213h");
  });
});

describe("shared trip, with viewers and Not sure yet moves", () => {
  const agg = buildDemoTrip(SHARED_TRIP);
  const TRAIN = "Train to Edinburgh";
  const without = (title: string): TripAggregate => ({ ...agg, items: agg.items.filter((i) => i.title !== title) });
  const screens = (trip: TripAggregate, who: keyof typeof USERS) => {
    const view = projectTrip(trip, as(who));
    const { grid } = tripScreens(view, now);
    return { view, grid: present(grid), tips: tipsFor(personalView(view).mine) };
  };
  const cell = (grid: ReturnType<typeof screens>["grid"], key: string) => grid.travel[grid.days.findIndex((d) => d.key === key)];

  it("has Wren as a viewer linked to her traveller, and Pip as a viewer with no traveller", () => {
    expect(agg.memberships.map((m) => [m.userId, m.role])).toEqual([
      [USERS.kenny.id, "owner"],
      [USERS.wren.id, "viewer"],
      [USERS.pip.id, "viewer"],
    ]);
    expect(agg.travelers.map((t) => [t.name, t.userId])).toEqual([
      ["Wren Hallett", USERS.wren.id],
      ["Theo Brannock", null],
    ]);
    expect(agg.trip.viewersSeeDeadlines).toBe(true);
  });

  it("keeps the item ids the a11y e2e opens on the same items, whatever their order, and every id is unique", () => {
    const byId = (id: string) => present(agg.items.find((i) => i.id === id));
    expect(byId(SHARED_TRIP_ITEMS.secondBooking)).toMatchObject({ type: "stay", title: "Larkspur Rooms", start: { at: "2027-05-09T14:00:00.000Z" } });
    expect(byId(SHARED_TRIP_ITEMS.unsureTrain)).toMatchObject({ type: "transfer", title: TRAIN, status: "needs_review", booked: true });
    const ids = DEMO_TRIPS.flatMap((spec) => buildDemoTrip(spec).items.map((i) => i.id));
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("gives Wren the same room tip for her back-to-back bookings, and Pip no tip", () => {
    expect(screens(agg, "wren").tips.map((t) => [t.kind, t.line])).toEqual([["same_room", "Back-to-back bookings at Larkspur Rooms: ask to keep the same room."]]);
    expect(screens(agg, "pip").tips).toEqual([]);
    expect(screens(agg, "kenny").tips.map((t) => t.kind)).toContain("same_room");
  });

  it("draws a booked Not sure yet train that clears the bubble it would leave", () => {
    for (const who of ["kenny", "wren", "pip"] as const) {
      const train = present(cell(screens(agg, who).grid, "2027-05-10").find((t) => t.kind === "transfer"));
      expect(train).toMatchObject({ time: "noon, not sure yet", unsure: true });
      expect(train.title).toContain(TRAIN);
    }
    expect(cell(screens(agg, "kenny").grid, "2027-05-10").filter((t) => t.kind === "missing")).toEqual([]);
    expect(cell(screens(without(TRAIN), "kenny").grid, "2027-05-10").filter((t) => t.kind === "missing").map((t) => t.title)).toEqual(["No way to Edinburgh booked"]);
  });

  it("ends with a booked Not sure yet flight home, drawn as not sure yet on the last day, with no bubble", () => {
    for (const who of ["kenny", "wren", "pip"] as const) {
      const { grid } = screens(agg, who);
      expect(grid.days.at(-1)?.key).toBe("2027-05-13");
      expect(cell(grid, "2027-05-13").map((t) => [t.kind, t.time, "unsure" in t && t.unsure])).toEqual([
        ["departs", "leaves 1:05pm, not sure yet", true],
        ["lands", "3:55pm, clocks \u22125h, not sure yet", true],
      ]);
      expect(grid.travel.flat().filter((t) => t.kind === "missing")).toEqual([]);
    }
  });

  it("shows viewers no sensitive field, no unbooked plan and no hidden plan, only a Busy block", () => {
    const owner = JSON.stringify(screens(agg, "kenny").view);
    expect(owner).toContain("Dinner somewhere in Soho");
    expect(owner).toContain("Cake for");
    for (const who of ["wren", "pip"] as const) {
      const { view, grid } = screens(agg, who);
      const text = JSON.stringify(view);
      for (const secret of ["LARK-PLACEHOLDER", "\"420\"", "GBP", "Dinner somewhere in Soho", "Cake for", "birthday"]) expect(text).not.toContain(secret);
      expect(grid.plans.flat().map((p) => p.title)).toEqual(["British Museum", "Busy", "Arthur's Seat walk"]);
      expect(view.items.flatMap((i) => i.deadlines).map((d) => d.kind)).toEqual(["free_cancellation"]);
    }
  });
});
