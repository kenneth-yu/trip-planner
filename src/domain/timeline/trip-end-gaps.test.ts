import { describe, expect, it } from "vitest";
import { fixtureUuid } from "@/fixtures/december-trip";
import { present } from "@/testing/present";
import { tripScreens } from "@/testing/night-invariants";
import { fromLocal } from "../time/format";
import { personalView } from "../people/personal";
import { projectTrip } from "../visibility/project";
import type { Item, Requester, TripAggregate } from "../types";
import { edgeGaps } from "./trip-grid";

const LONDON = "Europe/London";
const TRIP = fixtureUuid(6, 1);
const A = { user: fixtureUuid(6, 11), traveller: fixtureUuid(6, 21) };
const B = { user: fixtureUuid(6, 12), traveller: fixtureUuid(6, 22) };
const NOW_MS = Date.parse("2027-03-01T12:00:00Z");
const asA: Requester = { kind: "member", userId: A.user, homeZone: LONDON };

const base = (id: number, change: Partial<Item>): Item => ({
  id: fixtureUuid(6, 100 + id),
  tripId: TRIP,
  type: "transfer",
  title: "",
  start: fromLocal("2027-03-10T15:00", LONDON),
  end: fromLocal("2027-03-14T11:00", LONDON),
  startIsEstimated: false,
  endIsEstimated: false,
  location: null,
  travelerIds: [A.traveller],
  visibility: "everyone",
  visibleToUserIds: [],
  showAsBusy: false,
  booked: true,
  status: "confirmed",
  notes: "",
  flags: [],
  private: [],
  deadlines: [],
  createdBy: A.user,
  updatedBy: A.user,
  createdAt: "2027-02-01T00:00:00.000Z",
  updatedAt: "2027-02-01T00:00:00.000Z",
  ...change,
});

const stay = base(1, { type: "stay", title: "Quayside Rooms", location: { name: "Quayside Rooms", city: "Bristol" }, stay: { propertyName: "Quayside Rooms", kind: "hotel" }, travelerIds: [] });

const flight = base(2, {
  type: "flight",
  title: "XX200",
  start: fromLocal("2027-03-14T19:00", LONDON),
  end: fromLocal("2027-03-16T06:00", "Pacific/Auckland"),
  flight: { flightNumber: "XX200", airline: "Example Air", fromAirport: "LHR", toAirport: "AKL" },
});

const train = (leaves: string, arrives: string, change: Partial<Item> = {}): Item =>
  base(3, {
    title: "Train to London",
    start: fromLocal(leaves, LONDON),
    end: fromLocal(arrives, LONDON),
    transfer: { mode: "train", fromPlace: { name: "Bristol Temple Meads", city: "Bristol" }, toPlace: { name: "London Paddington", city: "London" } },
    ...change,
  });

const unsure = (t: Item): Item => ({ ...t, status: "needs_review", booked: false });

const trip = (...items: Item[]): TripAggregate => ({
  trip: { id: TRIP, name: "Spring trip", ownerId: A.user, viewersSeeDeadlines: false, createdAt: "2027-02-01T00:00:00.000Z", updatedAt: "2027-02-01T00:00:00.000Z" },
  memberships: [
    { tripId: TRIP, userId: A.user, role: "owner" },
    { tripId: TRIP, userId: B.user, role: "editor" },
  ],
  travelers: [
    { id: A.traveller, tripId: TRIP, name: "Traveller A", userId: A.user },
    { id: B.traveller, tripId: TRIP, name: "Traveller B", userId: B.user },
  ],
  items,
  shareLink: { enabled: true, showsDeadlines: false },
});

const mine = (...items: Item[]) => personalView(projectTrip(trip(...items), asA)).mine;
const closing = (...items: Item[]) => edgeGaps(mine(...items)).closing;
const screens = (...items: Item[]) => tripScreens(projectTrip(trip(...items), asA), NOW_MS);
const bubbles = (...items: Item[]) => present(screens(...items).grid).travel.flat().filter((t) => t.kind === "missing").map((t) => t.key);
const NO_WAY = [{ dayKey: "2027-03-14", from: "Bristol", to: "London" }];

describe("the grid's trip-end bubbles (WP-133)", () => {
  it("draw the bubble with no move out of the last stay's city", () => {
    expect(closing(stay, flight)).toEqual(NO_WAY);
    expect(bubbles(stay, flight)).toEqual(["gap:2027-03-14:London"]);
  });

  it("count your own Not sure yet train out of the last stay's city, and draw it as not sure yet", () => {
    const own = unsure(train("2027-03-14T09:00", "2027-03-14T10:45"));
    expect(closing(stay, own, flight)).toEqual([]);
    expect(bubbles(stay, own, flight)).toEqual([]);
    const drawn = present(screens(stay, own, flight).grid).travel.flat().find((t) => t.itemId === own.id);
    expect(drawn).toMatchObject({ kind: "transfer", title: "Train to London", time: "9:00am, not sure yet", unsure: true, draft: true });
  });

  it("treat the same train hidden from you as no move, and never draw it", () => {
    const hidden = { ...unsure(train("2027-03-14T09:00", "2027-03-14T10:45")), visibility: "only_me" as const, createdBy: B.user, updatedBy: B.user };
    expect(closing(stay, hidden, flight)).toEqual(NO_WAY);
    expect(bubbles(stay, hidden, flight)).toEqual(["gap:2027-03-14:London"]);
    expect(JSON.stringify(screens(stay, hidden, flight).grid)).not.toContain(hidden.id);
  });

  it("count a booked, confirmed move only for others, as between two stays, and never an unbooked or unsure one", () => {
    const forB = train("2027-03-14T09:00", "2027-03-14T10:45", { travelerIds: [B.traveller] });
    expect(mine(stay, forB, flight).notYours.map((i) => i.id)).toEqual([forB.id]);
    expect(closing(stay, forB, flight)).toEqual([]);
    expect(closing(stay, { ...forB, booked: false }, flight)).toEqual(NO_WAY);
    expect(closing(stay, { ...forB, status: "needs_review" }, flight)).toEqual(NO_WAY);
  });

  it("count a move that leaves after check-out, and not one that gets in after the flight leaves", () => {
    expect(closing(stay, unsure(train("2027-03-14T14:00", "2027-03-14T15:45")), flight)).toEqual([]);
    expect(closing(stay, unsure(train("2027-03-14T18:30", "2027-03-14T20:15")), flight)).toEqual(NO_WAY);
  });

  it("count only the step out of the last stay, so a Not sure yet bus later in the walk keeps its own bubble", () => {
    const own = unsure(train("2027-03-14T09:00", "2027-03-14T10:45"));
    const bus = unsure(
      base(4, {
        title: "Bus to Wellington",
        start: fromLocal("2027-03-17T08:00", "Pacific/Auckland"),
        end: fromLocal("2027-03-17T19:00", "Pacific/Auckland"),
        transfer: { mode: "bus", fromPlace: { city: "Auckland" }, toPlace: { city: "Wellington" } },
      }),
    );
    const onward = base(5, {
      type: "flight",
      title: "XX300",
      start: fromLocal("2027-03-18T10:00", "Pacific/Auckland"),
      end: fromLocal("2027-03-18T11:00", "Australia/Sydney"),
      flight: { flightNumber: "XX300", airline: "Example Air", fromAirport: "WLG", toAirport: "SYD" },
    });
    expect(closing(stay, own, flight, bus, onward)).toEqual([{ dayKey: "2027-03-16", from: "Auckland", to: "Wellington" }]);
  });

  it("give the same answer whatever order the items come in, with a move that gets in at the minute the flight leaves", () => {
    const tie = unsure(train("2027-03-14T17:15", "2027-03-14T19:00"));
    const orders = [
      [stay, tie, flight],
      [stay, flight, tie],
      [tie, stay, flight],
      [tie, flight, stay],
      [flight, stay, tie],
      [flight, tie, stay],
    ];
    for (const items of orders) {
      expect(edgeGaps(mine(...items))).toEqual({ opening: [], closing: [] });
      expect(bubbles(...items)).toEqual([]);
    }
  });
});
