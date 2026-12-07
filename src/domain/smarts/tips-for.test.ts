import { describe, expect, it } from "vitest";
import { buildFixtureTrip, TRAVELERS, USERS } from "@/fixtures/december-trip";
import { present } from "@/testing/present";
import { fromLocal } from "../time/format";
import type { Item, Requester, TripAggregate } from "../types";
import { projectTrip, type Permissions } from "../visibility/project";
import { personalView, viewFor, wholeTripView } from "../people/personal";
import { TIP_KINDS, VIEWER_TIP_KINDS } from "./kinds";
import { smartTips, tipKindsFor, tipsFor } from "./tips";

const TOKYO = "Asia/Tokyo";
const LWIN_TRAVELER = "00000000-0000-4000-8122-000000000d11";
const EVERYONE = [TRAVELERS.kenny, TRAVELERS.jacob, LWIN_TRAVELER];
const id = (n: number) => `00000000-0000-4000-8122-${String(n).padStart(12, "0")}`;
const december = buildFixtureTrip();
const stayBase = present(december.items.find((i) => i.type === "stay"));
const flightBase = present(december.items.find((i) => i.type === "flight"));
const common = { private: [], deadlines: [], visibility: "everyone" as const, visibleToUserIds: [], travelerIds: EVERYONE, status: "confirmed" as const, booked: true };

function stay(n: number, checkIn: string, checkOut: string): Item {
  const name = "Hotel Kappa Ueno";
  return { ...stayBase, ...common, id: id(n), title: name, start: fromLocal(checkIn, TOKYO), end: fromLocal(checkOut, TOKYO), startIsEstimated: true, endIsEstimated: true, location: { name, city: "Tokyo" }, stay: { propertyName: name, kind: "hotel" } };
}

const home: Item = {
  ...flightBase,
  ...common,
  id: id(3),
  title: "SX160",
  start: fromLocal("2026-12-16T16:30", TOKYO),
  end: fromLocal("2026-12-16T15:30", "America/New_York"),
  flight: { airline: "Sky Example", flightNumber: "SX160", fromAirport: "HND", toAirport: "JFK" },
};

const out: Item = {
  ...home,
  id: id(4),
  title: "SX161",
  start: fromLocal("2026-12-11T01:00", "America/New_York"),
  end: fromLocal("2026-12-12T05:00", TOKYO),
  flight: { airline: "Sky Example", flightNumber: "SX161", fromAirport: "JFK", toAirport: "HND" },
};

const items = [out, stay(1, "2026-12-12T15:00", "2026-12-15T11:00"), stay(2, "2026-12-15T15:00", "2026-12-16T11:00"), home];

function trip(lwinIsTraveler: boolean): TripAggregate {
  return {
    ...december,
    memberships: [...december.memberships, { tripId: december.trip.id, userId: USERS.lwin.id, role: "viewer" }],
    travelers: lwinIsTraveler ? [...december.travelers, { id: LWIN_TRAVELER, tripId: december.trip.id, name: USERS.lwin.name, userId: USERS.lwin.id }] : december.travelers,
    items: lwinIsTraveler ? items : items.map((i) => ({ ...i, travelerIds: [TRAVELERS.kenny, TRAVELERS.jacob] })),
  };
}

const member = (userId: string): Requester => ({ kind: "member", userId, homeZone: "America/New_York" });
const kenny = member(USERS.kenny.id);
const jacob = member(USERS.jacob.id);
const lwin = member(USERS.lwin.id);
const visitor: Requester = { kind: "link", homeZone: "America/New_York" };
const kindsOf = (tips: { kind: string }[]) => [...new Set(tips.map((t) => t.kind))].sort();
const ALL = ["airport", "bags", "same_room", "sleep"];

describe("tipKindsFor", () => {
  const permissions = (role: Permissions["role"], canEdit: boolean) => ({ role, canEdit });
  it.each([
    ["owner", true, TIP_KINDS],
    ["editor", true, TIP_KINDS],
    ["viewer", false, VIEWER_TIP_KINDS],
    ["link", false, []],
  ] as const)("a %s gets the kinds it may see and hide", (role, canEdit, expected) => {
    expect(tipKindsFor(permissions(role, canEdit))).toEqual(expected);
  });

  it("gives a viewer only the back-to-back bookings tip", () => {
    expect([...VIEWER_TIP_KINDS]).toEqual(["same_room"]);
  });
});

describe("tipsFor by role and perspective (WP-122)", () => {
  const withLwin = trip(true);
  const withoutLwin = trip(false);
  const view = (agg: TripAggregate, who: Requester) => projectTrip(agg, who);

  it.each([
    ["owner, own view", () => personalView(view(withLwin, kenny)).mine, ALL],
    ["owner, whole trip", () => view(withLwin, kenny), ALL],
    ["editor, own view", () => personalView(view(withLwin, jacob)).mine, ALL],
    ["viewer on both, own view", () => personalView(view(withLwin, lwin)).mine, ["same_room"]],
    ["viewer on both, another traveller's view", () => viewFor(view(withLwin, lwin), [TRAVELERS.kenny]), []],
    ["viewer on both, whole-trip view", () => wholeTripView(view(withLwin, lwin)), []],
    ["viewer on both, no perspective", () => view(withLwin, lwin), []],
    ["viewer with no traveller, own view", () => personalView(view(withoutLwin, lwin)).mine, []],
    ["view link visitor", () => view(withLwin, visitor), []],
  ] as const)("%s", (_label, build, expected) => {
    expect(kindsOf(tipsFor(build()))).toEqual(expected);
  });

  it("never returns a kind outside tipKindsFor, and gives editors exactly smartTips", () => {
    for (const who of [kenny, jacob, lwin, visitor]) {
      const v = personalView(view(withLwin, who)).mine;
      const allowed: readonly string[] = tipKindsFor(v.permissions);
      for (const tip of tipsFor(v)) expect(allowed).toContain(tip.kind);
    }
    const mine = personalView(view(withLwin, kenny)).mine;
    expect(tipsFor(mine)).toEqual(smartTips(mine));
  });

  it("gives a viewer the same same-room tip as an editor on the same bookings", () => {
    const theirs = tipsFor(personalView(view(withLwin, lwin)).mine);
    const editors = smartTips(personalView(view(withLwin, kenny)).mine).filter((t) => t.kind === "same_room");
    expect(theirs).toEqual(editors);
  });
});
