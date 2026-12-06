import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { buildFixtureTrip, fixtureUuid, FIXTURE_TODAY_MS, TRIP_ID, USERS } from "@/fixtures/december-trip";
import { fcParams } from "@/testing/arbitraries";
import { fromLocal } from "../time/format";
import { projectTrip } from "../visibility/project";
import type { Item, Requester, TripAggregate } from "../types";
import { allFindings } from "./checks";
import { personalView } from "../people/personal";

const NY = "America/New_York";
const as = (user: keyof typeof USERS): Requester => ({ kind: "member", userId: USERS[user].id, homeZone: NY });
const LWIN_TRAVELER = fixtureUuid(2, 31);

function withLwin(): TripAggregate {
  const agg = buildFixtureTrip();
  agg.memberships.push({ tripId: TRIP_ID, userId: USERS.lwin.id, role: "editor" });
  agg.travelers.push({ id: LWIN_TRAVELER, tripId: TRIP_ID, name: USERS.lwin.name, userId: USERS.lwin.id });
  return agg;
}

const findings = (agg: TripAggregate, user: keyof typeof USERS) =>
  allFindings(personalView(projectTrip(agg, as(user))).mine, { nowMs: FIXTURE_TODAY_MS });
const sentences = (agg: TripAggregate, user: keyof typeof USERS) => findings(agg, user).map((f) => f.sentence);
const cityChanges = (agg: TripAggregate, user: keyof typeof USERS) =>
  findings(agg, user)
    .filter((f) => f.kind === "city_change_no_transport")
    .map((f) => f.sentence);

const isMove = (i: Item) => i.type === "flight" || i.type === "transfer";
const hideFromLwin = (i: Item): Item => ({ ...i, visibility: "specific", visibleToUserIds: [USERS.kenny.id, USERS.jacob.id] });

describe("a move booked for others covers the city change (WP-101)", () => {
  it("Lwin, on no flight of the December trip, is not told the moves on Dec 5 and Dec 13 are not booked", () => {
    expect(cityChanges(withLwin(), "lwin")).toEqual([
      "Nothing booked to get from Hong Kong to Shenzhen on Dec 6.",
      "Nothing booked to get from Shenzhen to Hong Kong on Dec 10.",
    ]);
  });

  it("a move hidden from the viewer gives the same findings as no move at all", () => {
    const moves = withLwin().items.filter(isMove).map((i) => i.id);
    fc.assert(
      fc.property(fc.subarray(moves, { minLength: 1 }), fc.boolean(), (hidden, showAsBusy) => {
        const hiddenAgg = withLwin();
        hiddenAgg.items = hiddenAgg.items.map((i) => (hidden.includes(i.id) ? { ...hideFromLwin(i), showAsBusy } : i));
        const removed = withLwin();
        removed.items = removed.items.filter((i) => !hidden.includes(i.id));
        expect(sentences(hiddenAgg, "lwin")).toEqual(sentences(removed, "lwin"));
      }),
      fcParams(40),
    );
  });

  it("the Dec 5 move hidden from Lwin brings back the Tokyo to Hong Kong line, exactly as with no move", () => {
    const agg = withLwin();
    agg.items = agg.items.map((i) => (i.flight?.flightNumber === "CX562" ? hideFromLwin(i) : i));
    expect(cityChanges(agg, "lwin")).toContain("Nothing booked to get from Tokyo to Hong Kong on Dec 5.");
  });

  it("an unrelated move for others does not cover the change", () => {
    const agg = withLwin();
    agg.items = agg.items.map((i) => (i.flight?.flightNumber === "CX562" ? { ...i, flight: { ...i.flight, toAirport: "KIX" } } : i));
    expect(cityChanges(agg, "lwin")).toContain("Nothing booked to get from Tokyo to Hong Kong on Dec 5.");
  });

  const TOKYO_TO_HONG_KONG = "Nothing booked to get from Tokyo to Hong Kong on Dec 5.";
  const withCx562 = (change: (i: Item) => Item) => {
    const agg = withLwin();
    agg.items = agg.items.map((i) => (i.flight?.flightNumber === "CX562" ? change(i) : i));
    return agg;
  };

  it("Lwin's own ferry from Tokyo to Hong Kong covers the change, with or without CX562", () => {
    const ferry = (agg: TripAggregate): TripAggregate => {
      const cx562 = withLwin().items.find((i) => i.flight?.flightNumber === "CX562");
      if (!cx562) throw new Error("CX562 is missing from the fixture");
      const own: Item = {
        ...cx562,
        flight: undefined,
        id: fixtureUuid(4, 901),
        type: "transfer",
        title: "Ferry to Hong Kong",
        location: null,
        transfer: { mode: "ferry", fromPlace: { name: "Tokyo", city: "Tokyo" }, toPlace: { name: "Hong Kong", city: "Hong Kong" } },
        travelerIds: [LWIN_TRAVELER],
        private: [],
        deadlines: [],
      };
      return { ...agg, items: [...agg.items, own] };
    };
    const without = withLwin();
    without.items = without.items.filter((i) => i.flight?.flightNumber !== "CX562");
    expect(cityChanges(without, "lwin")).toContain(TOKYO_TO_HONG_KONG);
    for (const agg of [ferry(withLwin()), ferry(without)]) expect(cityChanges(agg, "lwin")).not.toContain(TOKYO_TO_HONG_KONG);
  });

  it("a move for others that ends after the next stay does not cover the change", () => {
    const later = withCx562((i) => ({ ...i, start: fromLocal("2026-12-06T12:00", "Asia/Tokyo"), end: fromLocal("2026-12-06T16:35", "Asia/Hong_Kong") }));
    expect(cityChanges(later, "lwin")).toContain(TOKYO_TO_HONG_KONG);
  });

  it("an unbooked move for others does not cover the change", () => {
    expect(cityChanges(withCx562((i) => ({ ...i, booked: false })), "lwin")).toContain(TOKYO_TO_HONG_KONG);
  });

  it("a Not sure yet move for others does not cover the change", () => {
    expect(cityChanges(withCx562((i) => ({ ...i, status: "needs_review" })), "lwin")).toContain(TOKYO_TO_HONG_KONG);
  });

  it("Kenny's and Jacob's findings are unchanged", () => {
    const both = [
      "8 hours with no room on Wed Dec 2: land at 5:25am, check-in from 3:00pm.",
      "Probably 8 hours with no room on Tue Dec 15: check-out at 11:00am, be at the airport by 7:55pm.",
      "You land at Haneda on Dec 2 but fly out of Narita on Dec 5.",
      "You land at Narita on Dec 13 but fly out of Haneda on Dec 15.",
      "Nothing booked to get from Hong Kong to Shenzhen on Dec 6.",
      "Nothing booked to get from Shenzhen to Hong Kong on Dec 10.",
    ];
    const golden = {
      kenny: ["Two stays overlap Dec 10 to 13: Cordis, 555 Shanghai Street and 'Stay at Total (USD) $1,276.45'.", ...both],
      jacob: both,
    };
    for (const agg of [buildFixtureTrip(), withLwin()]) {
      expect({ kenny: sentences(agg, "kenny"), jacob: sentences(agg, "jacob") }).toEqual(golden);
    }
  });
});
