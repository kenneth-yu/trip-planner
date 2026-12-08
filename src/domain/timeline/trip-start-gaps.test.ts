import { describe, expect, it } from "vitest";
import { buildFixtureTrip, byFlight, byTitle, fixtureItem, fixtureUuid, FIXTURE_TODAY_MS, TRAVELERS, USERS } from "@/fixtures/december-trip";
import { present } from "@/testing/present";
import { fromLocal } from "../time/format";
import { personalView } from "../people/personal";
import { projectTrip } from "../visibility/project";
import type { Item, Requester } from "../types";
import { sleepPlan } from "./sleep-plan";
import { buildTripGrid, edgeGaps } from "./trip-grid";

const TOKYO = "Asia/Tokyo";
const kenny: Requester = { kind: "member", userId: USERS.kenny.id, homeZone: USERS.kenny.homeZone };
const trip = buildFixtureTrip();
const flightBase = fixtureItem(trip, byFlight("CX562"));
const stayBase = fixtureItem(trip, byTitle("Hotel Kikyo Asakusa"));

const flight: Item = {
  ...flightBase,
  id: fixtureUuid(7, 1),
  title: "Flight XX100",
  flight: { ...present(flightBase.flight), flightNumber: "XX100", fromAirport: "JFK", toAirport: "HND" },
  start: fromLocal("2026-11-30T11:00", "America/New_York"),
  end: fromLocal("2026-12-01T14:00", TOKYO),
  deadlines: [],
  private: [],
};

const stay: Item = {
  ...stayBase,
  id: fixtureUuid(7, 2),
  title: "Harbour Inn Yokohama",
  start: fromLocal("2026-12-01T15:00", TOKYO),
  end: fromLocal("2026-12-04T11:00", TOKYO),
  location: { name: "Harbour Inn Yokohama", city: "Yokohama" },
  stay: { propertyName: "Harbour Inn Yokohama", kind: "hotel" },
  deadlines: [],
  private: [],
};

const train = (leaves: string, arrives: string): Item => ({
  ...flightBase,
  id: fixtureUuid(7, 3),
  type: "transfer",
  title: "Train to Yokohama",
  flight: undefined,
  location: null,
  start: fromLocal(leaves, TOKYO),
  end: fromLocal(arrives, TOKYO),
  transfer: { mode: "train", fromPlace: { name: "Tokyo station", city: "Tokyo" }, toPlace: { name: "Yokohama station", city: "Yokohama" } },
  deadlines: [],
  private: [],
});

const viewOf = (...items: Item[]) => projectTrip({ ...trip, items }, kenny);
const opening = (...items: Item[]) => edgeGaps(viewOf(...items)).opening;
const bubbles = (...items: Item[]) => {
  const view = viewOf(...items);
  return present(buildTripGrid(view, FIXTURE_TODAY_MS, sleepPlan(view))).travel.flat().filter((t) => t.kind === "missing");
};
const NO_WAY = [{ dayKey: "2026-12-01", from: "Tokyo", to: "Yokohama" }];

describe("the grid's trip-start bubbles (WP-127)", () => {
  it("draw no bubble when the move into the first stay's city leaves after its check-in", () => {
    expect(opening(flight, stay, train("2026-12-02T09:00", "2026-12-02T09:40"))).toEqual([]);
    expect(bubbles(flight, stay, train("2026-12-02T09:00", "2026-12-02T09:40"))).toEqual([]);
  });

  it("still draw the bubble with no move into the first stay's city", () => {
    expect(opening(flight, stay)).toEqual(NO_WAY);
    expect(bubbles(flight, stay).map((t) => [t.key, t.changes])).toEqual([["gap:2026-12-01:Yokohama", undefined]]);
  });

  it("still draw the bubble when the move arrives after the first stay has ended", () => {
    expect(opening(flight, stay, train("2026-12-04T12:00", "2026-12-04T12:40"))).toEqual(NO_WAY);
  });

  it("treat a late move hidden from you as no move", () => {
    const hidden: Item = { ...train("2026-12-02T09:00", "2026-12-02T09:40"), visibility: "only_me", visibleToUserIds: [], createdBy: USERS.jacob.id, updatedBy: USERS.jacob.id };
    expect(opening(flight, stay, hidden)).toEqual(NO_WAY);
  });

  it("count a booked move only for others as the city change check does, before or after check-in", () => {
    const mine = (move: Item) => personalView(viewOf(flight, stay, move)).mine;
    for (const [leaves, arrives] of [
      ["2026-12-01T13:00", "2026-12-01T13:40"],
      ["2026-12-02T09:00", "2026-12-02T09:40"],
    ]) {
      const forJacob: Item = { ...train(leaves, arrives), travelerIds: [TRAVELERS.jacob] };
      expect(mine(forJacob).notYours.map((i) => i.id)).toEqual([forJacob.id]);
      expect(edgeGaps(mine(forJacob)).opening).toEqual([]);
      expect(edgeGaps(mine({ ...forJacob, booked: false })).opening).toEqual(NO_WAY);
    }
  });

  it("count a move that leaves at the minute of check-in, whatever order the items come in", () => {
    const tie = train("2026-12-01T15:00", "2026-12-01T15:40");
    const orders = [
      [flight, stay, tie],
      [flight, tie, stay],
      [tie, stay, flight],
      [stay, tie, flight],
    ];
    for (const items of orders) {
      expect(edgeGaps(viewOf(...items))).toEqual({ opening: [], closing: [] });
      expect(bubbles(...items)).toEqual([]);
    }
  });
});
