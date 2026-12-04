import { describe, expect, it } from "vitest";
import { buildFixtureTrip, FIXTURE_TODAY, fixtureUuid, USERS } from "@/fixtures/december-trip";
import { projectTrip } from "../visibility/project";
import { fromLocal } from "../time/format";
import type { Item, Requester, Role, TripAggregate } from "../types";
import { orderTrips, type ListedTrip } from "./trip-order";

const NY = "America/New_York";
const kenny: Requester = { kind: "member", userId: USERS.kenny.id, homeZone: NY };
const jacob: Requester = { kind: "member", userId: USERS.jacob.id, homeZone: NY };
const december = buildFixtureTrip();
const template = december.items[0];

function item(id: number, startLocal: string, endLocal: string, zone: string, extra: Partial<Item> = {}): Item {
  return { ...template, id: fixtureUuid(4, 900 + id), start: fromLocal(startLocal, zone), end: fromLocal(endLocal, zone), ...extra };
}

function trip(n: number, name: string, items: Item[], createdAt = "2026-11-01T00:00:00.000Z"): TripAggregate {
  const id = fixtureUuid(3, 500 + n);
  return {
    ...december,
    trip: { ...december.trip, id, name, createdAt },
    memberships: december.memberships.map((m) => ({ ...m, tripId: id })),
    items: items.map((i) => ({ ...i, tripId: id })),
  };
}

function listed(agg: TripAggregate, requester: Requester = kenny, role: Role = "owner"): ListedTrip {
  return { view: projectTrip(agg, requester), role, createdAt: agg.trip.createdAt };
}

const at = (iso: string) => Date.parse(iso);

describe("Your trips order", () => {
  it("before December starts, the December trip is upcoming with its dates and days to go", () => {
    const { trips, past } = orderTrips([listed(december)], at(FIXTURE_TODAY));
    expect(trips.map((t) => [t.name, t.phase, t.detail])).toEqual([["Asia, December 2026", "upcoming", "Dec 1 to 15 · In 5 days"]]);
    expect(past).toEqual([]);
  });

  it("puts the current trip first, then upcoming by start, then no dates by creation, then past by last end, latest first", () => {
    const chicago = trip(1, "Chicago weekend", [item(1, "2027-04-16T17:00", "2027-04-18T21:10", "America/Chicago")]);
    const tokyo = trip(2, "Tokyo and Kyoto with friends", [item(2, "2027-03-07T13:25", "2027-03-14T10:55", "Asia/Tokyo")]);
    const lisbon = trip(3, "Lisbon, someday", [], "2026-10-01T00:00:00.000Z");
    const rome = trip(4, "Rome, maybe", [], "2026-09-01T00:00:00.000Z");
    const boston = trip(5, "Boston in May", [item(5, "2026-05-02T09:00", "2026-05-04T18:00", NY)]);
    const montreal = trip(6, "Montreal in August", [item(6, "2026-08-20T09:00", "2026-08-23T18:00", "America/Toronto")]);
    const { trips, past } = orderTrips([chicago, lisbon, boston, tokyo, rome, montreal, december].map((a) => listed(a)), at("2026-12-04T12:00:00-05:00"));
    expect(trips.map((t) => [t.name, t.detail])).toEqual([
      ["Asia, December 2026", "Dec 1 to 15 · Now"],
      ["Tokyo and Kyoto with friends", "Mar 7 to 14 · In 92 days"],
      ["Chicago weekend", "Apr 16 to 18 · In 133 days"],
      ["Rome, maybe", "No dates yet"],
      ["Lisbon, someday", "No dates yet"],
    ]);
    expect(past.map((t) => [t.name, t.detail])).toEqual([
      ["Montreal in August", "Aug 20 to 23"],
      ["Boston in May", "May 2 to 4"],
    ]);
  });

  it("breaks ties by name, whatever order the trips arrive in", () => {
    const b = trip(1, "Osaka", [item(1, "2027-01-10T09:00", "2027-01-12T18:00", "Asia/Tokyo")]);
    const a = trip(2, "Kobe", [item(2, "2027-01-10T09:00", "2027-01-12T18:00", "Asia/Tokyo")]);
    const c = trip(3, "Nara", [], "2026-11-01T00:00:00.000Z");
    const d = trip(4, "Himeji", [], "2026-11-01T00:00:00.000Z");
    const now = at("2026-12-04T12:00:00-05:00");
    const forward = orderTrips([a, b, c, d].map((x) => listed(x)), now).trips.map((t) => t.name);
    const backward = orderTrips([d, c, b, a].map((x) => listed(x)), now).trips.map((t) => t.name);
    expect(forward).toEqual(["Kobe", "Osaka", "Himeji", "Nara"]);
    expect(backward).toEqual(forward);
  });

  it("decides current, upcoming and past by today in the trip's own zones", () => {
    const tokyo = trip(1, "Tokyo", [item(1, "2026-12-05T09:00", "2026-12-07T18:00", "Asia/Tokyo")]);
    expect(orderTrips([listed(tokyo)], at("2026-12-04T09:00:00-05:00")).trips[0].detail).toBe("Dec 5 to 7 · Tomorrow");
    expect(orderTrips([listed(tokyo)], at("2026-12-04T11:00:00-05:00")).trips[0].detail).toBe("Dec 5 to 7 · Now");
    expect(orderTrips([listed(tokyo)], at("2026-12-07T09:00:00-05:00")).trips[0].phase).toBe("current");
    expect(orderTrips([listed(tokyo)], at("2026-12-07T11:00:00-05:00")).past.map((t) => t.name)).toEqual(["Tokyo"]);
  });

  it("never lets a draft set the dates, even for an editor who can see it", () => {
    const withDraft = { ...december, items: [...december.items, item(1, "2026-11-20T09:00", "2026-11-20T10:00", NY, { booked: false })] };
    expect(orderTrips([listed(withDraft)], at(FIXTURE_TODAY)).trips[0].detail).toBe("Dec 1 to 15 · In 5 days");
    const onlyDrafts = trip(2, "Kyoto, someday", [item(2, "2027-02-01T09:00", "2027-02-01T10:00", "Asia/Tokyo", { booked: false })]);
    expect(orderTrips([listed(onlyDrafts)], at(FIXTURE_TODAY)).trips[0].detail).toBe("No dates yet");
  });

  it("never lets an item hidden from the other member change that member's dates", () => {
    const hidden = item(1, "2026-11-20T19:00", "2026-11-20T21:00", NY, { visibility: "only_me", visibleToUserIds: [], createdBy: USERS.kenny.id, showAsBusy: true });
    const withHidden = { ...december, items: [...december.items, hidden] };
    expect(orderTrips([listed(withHidden, kenny)], at(FIXTURE_TODAY)).trips[0].detail).toBe("Nov 20 to Dec 15 · Now");
    expect(orderTrips([listed(withHidden, jacob, "editor")], at(FIXTURE_TODAY)).trips[0].detail).toBe("Dec 1 to 15 · In 5 days");
    const hiddenOnly = trip(2, "Surprise weekend", [{ ...hidden, id: fixtureUuid(4, 950) }]);
    expect(orderTrips([listed(hiddenOnly, jacob, "editor")], at(FIXTURE_TODAY)).trips[0].detail).toBe("No dates yet");
  });
});
