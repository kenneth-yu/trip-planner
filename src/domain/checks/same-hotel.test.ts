import { describe, expect, it } from "vitest";
import { buildFixtureTrip, FIXTURE_TODAY_MS, TRAVELERS, USERS } from "@/fixtures/december-trip";
import { present } from "@/testing/present";
import { fromLocal } from "../time/format";
import { buildDays } from "../time/days";
import type { Item, Requester, TripAggregate } from "../types";
import { projectTrip, type TripView } from "../visibility/project";
import { smartTips } from "../smarts/tips";
import { runChecks } from "./checks";

const TOKYO = "Asia/Tokyo";
const NY = "America/New_York";
const kenny: Requester = { kind: "member", userId: USERS.kenny.id, homeZone: NY };
const jacob: Requester = { kind: "member", userId: USERS.jacob.id, homeZone: NY };
const id = (n: number) => `00000000-0000-4000-8121-${String(n).padStart(12, "0")}`;
const BOTH = [TRAVELERS.kenny, TRAVELERS.jacob];

const december = buildFixtureTrip();
const stayBase = present(december.items.find((i) => i.type === "stay"));
const flightBase = present(december.items.find((i) => i.type === "flight"));
const common = { private: [], deadlines: [], visibility: "everyone" as const, visibleToUserIds: [], travelerIds: BOTH, status: "confirmed" as const, booked: true };

function stay(n: number, name: string, checkIn: string, checkOut: string, over: Partial<Item> = {}): Item {
  return {
    ...stayBase,
    ...common,
    id: id(n),
    title: name,
    start: fromLocal(checkIn, TOKYO),
    end: fromLocal(checkOut, TOKYO),
    startIsEstimated: true,
    endIsEstimated: true,
    location: { name, city: "Tokyo" },
    stay: { propertyName: name, kind: "hotel" },
    ...over,
  };
}

function flight(n: number, number: string, from: string, to: string, leaves: [string, string], lands: [string, string]): Item {
  return { ...flightBase, ...common, id: id(n), title: number, start: fromLocal(...leaves), end: fromLocal(...lands), flight: { airline: "Sky Example", flightNumber: number, fromAirport: from, toAirport: to } };
}

const inbound = flight(1, "SX520", "HKG", "HND", ["2026-12-12T08:00", "Asia/Hong_Kong"], ["2026-12-12T13:00", TOKYO]);
const home = flight(2, "SX160", "HND", "JFK", ["2026-12-16T03:30", TOKYO], ["2026-12-15T22:00", NY]);
const first = (over: Partial<Item> = {}) => stay(3, "Hotel Kappa Ueno", "2026-12-12T15:00", "2026-12-15T11:00", over);
const extraNight = (name = "Hotel Kappa Ueno", over: Partial<Item> = {}) => stay(4, name, "2026-12-15T15:00", "2026-12-16T11:00", over);

const trip = (items: Item[]): TripAggregate => ({ ...december, items });
const view = (items: Item[], who: Requester = kenny): TripView => projectTrip(trip(items), who);
const findings = (items: Item[], who: Requester = kenny) => runChecks(view(items, who), { nowMs: FIXTURE_TODAY_MS });
const gaps = (items: Item[], who: Requester = kenny) => findings(items, who).filter((f) => f.kind === "no_base_gap").map((f) => f.sentence);
const roomTips = (items: Item[], who: Requester = kenny) => smartTips(view(items, who)).filter((t) => t.kind === "same_room");
const dec15 = (items: Item[], who: Requester = kenny) => {
  const day = present(buildDays(view(items, who)).find((d) => d.key === "2026-12-15"));
  return day.entries.flatMap((e) => (e.kind === "check_in" || e.kind === "check_out" ? [{ kind: e.kind, itemId: e.itemId, text: e.text, lead: e.lead }] : []));
};

describe("two back-to-back bookings at the same hotel (WP-121)", () => {
  it("the owner's report: two different hotels on the last Tokyo day still ask about the 4 hours with no room", () => {
    const items = [inbound, first(), extraNight("Hotel Tsubame Asakusa"), home];
    expect(gaps(items)).toEqual(["Probably 4 hours with no room on Tue Dec 15: check-out at 11:00am, check-in from 3:00pm."]);
    expect(roomTips(items)).toEqual([]);
  });

  it("the same name back to back is a tip on the second booking's check-in, and no gap", () => {
    const items = [inbound, first(), extraNight(), home];
    expect(gaps(items)).toEqual([]);
    expect(findings(items).map((f) => f.kind)).not.toContain("no_base_gap");
    const tips = roomTips(items);
    expect(tips).toHaveLength(1);
    expect(present(tips[0])).toMatchObject({ itemId: id(4), row: "check_in", itemIds: [id(3), id(4)], line: "Back-to-back bookings at Hotel Kappa Ueno: ask to keep the same room." });
    expect(present(tips[0]).why).toContain("usually at 11:00am");
  });

  it("the same name spelled with other filler words still matches, as likely_duplicate does", () => {
    const items = [inbound, first(), extraNight("The Kappa Ueno Hotel"), home];
    expect(gaps(items)).toEqual([]);
    expect(roomTips(items).map((t) => t.line)).toEqual(["Back-to-back bookings at The Kappa Ueno Hotel: ask to keep the same room."]);
  });

  it("the same street with a different name spelling is the same hotel", () => {
    const street = { address: "12 Kappabashi Dori, Taito, Tokyo" };
    const items = [inbound, first({ location: { name: "Hotel Kappa Ueno", city: "Tokyo", ...street } }), extraNight("Kappa Inn Okachimachi", { location: { name: "Kappa Inn Okachimachi", city: "Tokyo", ...street } }), home];
    expect(gaps(items)).toEqual([]);
    expect(roomTips(items).map((t) => t.line)).toEqual(["Back-to-back bookings at Kappa Inn Okachimachi: ask to keep the same room."]);
  });

  it("different hotels in the same city keep the gap warning and get no tip", () => {
    const items = [inbound, first(), extraNight("Hotel Tsubame Asakusa"), home];
    expect(gaps(items)).toHaveLength(1);
    expect(roomTips(items)).toEqual([]);
    expect(dec15(items).map((e) => e.text)).toEqual(["Check out by 11:00am: Hotel Kappa Ueno", "Check in from 3:00pm: Hotel Tsubame Asakusa"]);
  });

  it("the same name in another city is not the same hotel", () => {
    const items = [inbound, first(), extraNight("Hotel Kappa Ueno", { location: { name: "Hotel Kappa Ueno", city: "Osaka" } }), home];
    expect(roomTips(items)).toEqual([]);
  });

  it("a night between two bookings at the same hotel is not a handover", () => {
    const later = stay(4, "Hotel Kappa Ueno", "2026-12-16T15:00", "2026-12-17T11:00");
    const items = [inbound, first(), later, flight(2, "SX160", "HND", "JFK", ["2026-12-17T18:00", TOKYO], ["2026-12-17T17:00", NY])];
    expect(roomTips(items)).toEqual([]);
    expect(buildDays(view(items)).flatMap((d) => d.entries).some((e) => "text" in e && e.text.includes("second booking"))).toBe(false);
  });

  it("the change day reads as one stay: one line at the handover, no check-out and check-in of the same hotel", () => {
    const items = [inbound, first(), extraNight(), home];
    expect(dec15(items)).toEqual([{ kind: "check_in", itemId: id(4), text: "Staying at Hotel Kappa Ueno (second booking)", lead: "" }]);
    const dec16 = present(buildDays(view(items)).find((d) => d.key === "2026-12-16"));
    expect(dec16.entries.some((e) => e.kind === "check_out" && e.itemId === id(4))).toBe(true);
  });

  describe("a booking hidden from the viewer", () => {
    const hidden = { createdBy: USERS.jacob.id, visibility: "only_me" as const, showAsBusy: false };

    it("hides the tip and every hint of the other booking, and shows what the visible stay shows today", () => {
      for (const items of [[inbound, first(), extraNight("Hotel Kappa Ueno", hidden), home], [inbound, first(hidden), extraNight(), home]]) {
        const hiddenId = present(items.find((i) => i.visibility === "only_me")).id;
        expect(roomTips(items)).toEqual([]);
        expect(smartTips(view(items)).flatMap((t) => t.itemIds)).not.toContain(hiddenId);
        expect(findings(items).flatMap((f) => f.itemIds)).not.toContain(hiddenId);
        const lines = dec15(items);
        expect(lines.map((e) => e.itemId)).not.toContain(hiddenId);
        expect(lines.some((e) => e.text.includes("second booking"))).toBe(false);
        expect(lines).toHaveLength(1);
      }
    });

    it("still shows the tip to the person who can see both", () => {
      const items = [inbound, first(), extraNight("Hotel Kappa Ueno", hidden), home];
      expect(roomTips(items, jacob).map((t) => t.itemIds)).toEqual([[id(3), id(4)]]);
    });
  });
});
