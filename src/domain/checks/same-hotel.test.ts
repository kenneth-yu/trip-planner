import { describe, expect, it } from "vitest";
import { buildFixtureTrip, FIXTURE_TODAY_MS, TRAVELERS, USERS } from "@/fixtures/december-trip";
import { present } from "@/testing/present";
import { fromLocal } from "../time/format";
import { buildDays } from "../time/days";
import type { Item, Requester, TripAggregate } from "../types";
import { projectTrip, type TripView } from "../visibility/project";
import { personalView, type PersonalTripView } from "../people/personal";
import { smartTips } from "../smarts/tips";
import { noBaseWindows } from "./no-base";
import { allFindings, runChecks } from "./checks";

const TOKYO = "Asia/Tokyo";
const NY = "America/New_York";
const kenny: Requester = { kind: "member", userId: USERS.kenny.id, homeZone: NY };
const jacob: Requester = { kind: "member", userId: USERS.jacob.id, homeZone: NY };
const visitor: Requester = { kind: "link", homeZone: NY };
const id = (n: number) => `00000000-0000-4000-8121-${String(n).padStart(12, "0")}`;
const BOTH = [TRAVELERS.kenny, TRAVELERS.jacob];
const ROW = "Staying on at Hotel Kappa Ueno (next booking)";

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
const mine = (items: Item[], who: Requester): PersonalTripView => personalView(view(items, who)).mine;
const findings = (items: Item[], who: Requester = kenny) => runChecks(view(items, who), { nowMs: FIXTURE_TODAY_MS });
const gaps = (items: Item[], who: Requester = kenny) => findings(items, who).filter((f) => f.kind === "no_base_gap").map((f) => f.sentence);
const myGaps = (items: Item[], who: Requester) => allFindings(mine(items, who), { nowMs: FIXTURE_TODAY_MS }).filter((f) => f.kind === "no_base_gap").map((f) => f.sentence);
const roomTips = (v: TripView) => smartTips(v).filter((t) => t.kind === "same_room");
const stayRows = (v: TripView, key = "2026-12-15") => {
  const day = present(buildDays(v).find((d) => d.key === key));
  return day.entries.flatMap((e) => (e.kind === "check_in" || e.kind === "check_out" ? [{ kind: e.kind, itemId: e.itemId, text: e.text, lead: e.lead }] : []));
};
const texts = (v: TripView, key?: string) => stayRows(v, key).map((e) => e.text);

describe("two back-to-back bookings at the same hotel (WP-121)", () => {
  it("the owner's report: two different hotels on the last Tokyo day still ask about the 4 hours with no room", () => {
    const items = [inbound, first(), extraNight("Hotel Tsubame Asakusa"), home];
    expect(gaps(items)).toEqual(["Probably 4 hours with no room on Tue Dec 15: check-out at 11:00am, check-in from 3:00pm."]);
    expect(roomTips(view(items))).toEqual([]);
    expect(texts(view(items))).toEqual(["Check out by 11:00am: Hotel Kappa Ueno", "Check in from 3:00pm: Hotel Tsubame Asakusa"]);
  });

  it("the same name back to back is a tip on the next booking's check-in, and no gap", () => {
    const items = [inbound, first(), extraNight(), home];
    expect(gaps(items)).toEqual([]);
    const tips = roomTips(view(items));
    expect(tips).toHaveLength(1);
    expect(present(tips[0])).toMatchObject({ itemId: id(4), row: "check_in", itemIds: [id(3), id(4)], line: "Back-to-back bookings at Hotel Kappa Ueno: ask to keep the same room." });
    expect(present(tips[0]).why).toContain("One booking usually checks out at 11:00am and the next usually checks in from 3:00pm on Tue Dec 15.");
  });

  it("the same name spelled with other filler words still matches, as likely_duplicate does", () => {
    const items = [inbound, first(), extraNight("The Kappa Ueno Hotel"), home];
    expect(gaps(items)).toEqual([]);
    expect(roomTips(view(items)).map((t) => t.line)).toEqual(["Back-to-back bookings at The Kappa Ueno Hotel: ask to keep the same room."]);
  });

  it("the same street with a different name spelling is the same hotel", () => {
    const street = { address: "12 Kappabashi Dori, Taito, Tokyo" };
    const items = [inbound, first({ location: { name: "Hotel Kappa Ueno", city: "Tokyo", ...street } }), extraNight("Kappa Inn Okachimachi", { location: { name: "Kappa Inn Okachimachi", city: "Tokyo", ...street } }), home];
    expect(gaps(items)).toEqual([]);
    expect(roomTips(view(items)).map((t) => t.line)).toEqual(["Back-to-back bookings at Kappa Inn Okachimachi: ask to keep the same room."]);
  });

  it("names the hotel by the stay's property name, with the title only as the fallback", () => {
    const items = [inbound, first(), extraNight("Second booking", { stay: { propertyName: "Hotel Kappa Ueno", kind: "hotel" } }), home];
    expect(roomTips(view(items)).map((t) => t.line)).toEqual(["Back-to-back bookings at Hotel Kappa Ueno: ask to keep the same room."]);
    expect(texts(view(items))).toEqual([ROW]);
  });

  it("the same name in another readable city is not the same hotel", () => {
    const items = [inbound, first(), extraNight("Hotel Kappa Ueno", { location: { name: "Hotel Kappa Ueno", city: "Osaka" } }), home];
    expect(roomTips(view(items))).toEqual([]);
  });

  it("a quickly typed extra night with no readable city is the same hotel when the property matches, and so are two with no city", () => {
    const typed = extraNight("Hotel Kappa Ueno", { location: null });
    for (const items of [[inbound, first(), typed, home], [inbound, first({ location: null }), typed, home]]) {
      expect(gaps(items)).toEqual([]);
      expect(roomTips(view(items)).map((t) => t.itemIds)).toEqual([[id(3), id(4)]]);
      expect(texts(view(items))).toEqual([ROW]);
    }
    const otherHotel = [inbound, first(), extraNight("Hotel Tsubame Asakusa", { location: null }), home];
    expect(roomTips(view(otherHotel))).toEqual([]);
    expect(gaps(otherHotel)).toHaveLength(1);
  });

  it("different hotels in the same city keep the gap warning, both rows and no tip", () => {
    const items = [inbound, first(), extraNight("Hotel Tsubame Asakusa"), home];
    expect(gaps(items)).toHaveLength(1);
    expect(roomTips(view(items))).toEqual([]);
  });

  it("a night between two bookings at the same hotel is not a handover", () => {
    const later = stay(4, "Hotel Kappa Ueno", "2026-12-16T15:00", "2026-12-17T11:00");
    const items = [inbound, first(), later, flight(2, "SX160", "HND", "JFK", ["2026-12-17T18:00", TOKYO], ["2026-12-17T17:00", NY])];
    expect(roomTips(view(items))).toEqual([]);
    expect(buildDays(view(items)).flatMap((d) => d.entries).some((e) => "text" in e && e.text.includes("next booking"))).toBe(false);
  });

  it("the change day reads as one stay: one row at the handover, no check-out and check-in of the same hotel", () => {
    const items = [inbound, first(), extraNight(), home];
    expect(stayRows(view(items))).toEqual([{ kind: "check_in", itemId: id(4), text: ROW, lead: "" }]);
    expect(stayRows(view(items), "2026-12-16").some((e) => e.kind === "check_out" && e.itemId === id(4))).toBe(true);
  });

  it("three bookings in a row get one tip per handover and one continuing row each", () => {
    const a = stay(3, "Hotel Kappa Ueno", "2026-12-12T15:00", "2026-12-14T11:00");
    const b = stay(5, "Hotel Kappa Ueno", "2026-12-14T15:00", "2026-12-15T11:00");
    const items = [inbound, a, b, extraNight(), home];
    const tips = roomTips(view(items));
    expect(tips.map((t) => t.itemIds)).toEqual([[id(3), id(5)], [id(5), id(4)]]);
    expect(new Set(tips.map((t) => t.key)).size).toBe(2);
    expect(stayRows(view(items), "2026-12-14")).toEqual([{ kind: "check_in", itemId: id(5), text: ROW, lead: "" }]);
    expect(stayRows(view(items), "2026-12-15")).toEqual([{ kind: "check_in", itemId: id(4), text: ROW, lead: "" }]);
    expect(gaps(items)).toEqual([]);
  });

  it("a same-day flight out and back does not make the handover read as a change day", () => {
    const out = flight(6, "SX11", "HND", "ITM", ["2026-12-15T08:00", TOKYO], ["2026-12-15T09:15", TOKYO]);
    const back = flight(7, "SX12", "ITM", "HND", ["2026-12-15T18:00", TOKYO], ["2026-12-15T19:15", TOKYO]);
    const items = [inbound, first(), out, back, extraNight(), home];
    const day = present(buildDays(view(items)).find((d) => d.key === "2026-12-15"));
    expect(day.summary).toBeNull();
    expect(texts(view(items))).toEqual([ROW]);
    const separate = [inbound, first(), out, back, extraNight("Hotel Tsubame Asakusa"), home];
    expect(present(buildDays(view(separate)).find((d) => d.key === "2026-12-15")).summary).toBe("Check out of Hotel Kappa Ueno, fly SX11 to Osaka, check in at Hotel Tsubame Asakusa.");
  });

  it("a flight out of the city between check-out and the next check-in is a move, not a handover, even when the next booking has no city", () => {
    const toOsaka = flight(6, "SX11", "HND", "ITM", ["2026-12-15T12:00", TOKYO], ["2026-12-15T13:15", TOKYO]);
    const items = [inbound, first(), toOsaka, extraNight("Hotel Kappa Ueno", { location: null }), home];
    expect(roomTips(view(items))).toEqual([]);
    expect(texts(view(items))).not.toContain(ROW);
    expect(noBaseWindows({ ...view(items), perspective: { travelerIds: [], own: false } }).some((w) => w.before.id === id(3) && w.after.id === id(4))).toBe(false);
    const othersOnly = [inbound, first({ travelerIds: [TRAVELERS.kenny] }), { ...toOsaka, travelerIds: [TRAVELERS.jacob] }, extraNight("Hotel Kappa Ueno", { location: null, travelerIds: [TRAVELERS.kenny] }), home];
    expect(roomTips(view(othersOnly)).map((t) => t.itemIds)).toEqual([[id(3), id(4)]]);
  });

  it.each([
    ["08:00, before check-out", "2026-12-15T08:00", "2026-12-15T09:15"],
    ["16:00, after check-in opens", "2026-12-15T16:00", "2026-12-15T17:15"],
  ])("a flight out of the city at %s on the check-out day is a move, with no move back that day", (_name, leaves, lands) => {
    const toOsaka = flight(6, "SX11", "HND", "ITM", [leaves, TOKYO], [lands, TOKYO]);
    const items = [inbound, first(), toOsaka, extraNight("Hotel Kappa Ueno", { location: null }), home];
    expect(roomTips(view(items))).toEqual([]);
    expect(texts(view(items))).not.toContain(ROW);
  });

  describe("leaving after the next check-in, for a next booking in a readable city", () => {
    const evening = flight(6, "SX106", "HND", "JFK", ["2026-12-15T22:55", TOKYO], ["2026-12-15T21:55", NY]);

    it("the owner's shape: an extra night from 15:00 and a flight home at 22:55 the same day is one stay, in the whole-trip view and the traveller's own", () => {
      const items = [inbound, first(), extraNight(), evening];
      for (const v of [view(items), mine(items, kenny)]) {
        expect(roomTips(v).map((t) => t.itemIds)).toEqual([[id(3), id(4)]]);
        expect(texts(v)).toEqual([ROW]);
      }
      expect(gaps(items)).toEqual([]);
      expect(myGaps(items, kenny)).toEqual([]);
    });

    it("a day room until 23:30 with a 22:55 flight is one stay", () => {
      const items = [inbound, first(), stay(4, "Hotel Kappa Ueno", "2026-12-15T15:00", "2026-12-15T23:30"), evening];
      expect(roomTips(view(items)).map((t) => t.itemIds)).toEqual([[id(3), id(4)]]);
      expect(texts(view(items))).toContain(ROW);
      expect(gaps(items)).toEqual([]);
    });

    it("a day room until 20:30 with an airport transfer whose city can't be read is one stay: the transfer leaves the day room, not the first booking", () => {
      const transfer: Item = { ...flight(7, "Car to the airport", "HND", "HND", ["2026-12-15T19:30", TOKYO], ["2026-12-15T20:30", TOKYO]), type: "transfer", title: "Car to the airport", flight: undefined, location: null, transfer: { mode: "car", fromPlace: { name: "Kappa front door" }, toPlace: { name: "Terminal 3" } } };
      const items = [inbound, first(), stay(4, "Hotel Kappa Ueno", "2026-12-15T15:00", "2026-12-15T20:30"), transfer, evening];
      expect(roomTips(view(items)).map((t) => t.itemIds)).toEqual([[id(3), id(4)]]);
      expect(texts(view(items))).toContain(ROW);
      expect(gaps(items)).toEqual([]);
    });

    it("the same unreadable transfer before the next check-in is a move away", () => {
      const transfer: Item = { ...flight(7, "Car", "HND", "HND", ["2026-12-15T12:00", TOKYO], ["2026-12-15T13:00", TOKYO]), type: "transfer", title: "Car", flight: undefined, location: null, transfer: { mode: "car", fromPlace: { name: "Kappa front door" }, toPlace: { name: "Terminal 3" } } };
      const items = [inbound, first(), transfer, extraNight(), home];
      expect(roomTips(view(items))).toEqual([]);
    });
  });

  it("a first stay with no city and a next stay in a known city merge across a taxi within that city", () => {
    const taxi: Item = { ...flight(6, "Taxi", "HND", "HND", ["2026-12-15T12:00", TOKYO], ["2026-12-15T12:30", TOKYO]), type: "transfer", flight: undefined, location: null, transfer: { mode: "car", fromPlace: { city: "Tokyo" }, toPlace: { city: "Tokyo" } } };
    const items = [inbound, first({ location: null }), taxi, extraNight(), home];
    expect(roomTips(view(items)).map((t) => t.itemIds)).toEqual([[id(3), id(4)]]);
    expect(texts(view(items))).toEqual([ROW]);
  });

  it("a local transfer within the city between the bookings is not a move away", () => {
    const taxi: Item = { ...flight(6, "Taxi", "HND", "HND", ["2026-12-15T12:00", TOKYO], ["2026-12-15T12:30", TOKYO]), type: "transfer", flight: undefined, location: null, transfer: { mode: "car", fromPlace: { city: "Tokyo" }, toPlace: { city: "Tokyo" } } };
    const items = [inbound, first(), taxi, extraNight(), home];
    expect(roomTips(view(items)).map((t) => t.itemIds)).toEqual([[id(3), id(4)]]);
  });

  it("in the whole-trip view an untagged booking is for everyone, so it matches one tagged with every traveller", () => {
    const items = [inbound, first({ travelerIds: [] }), extraNight(), home];
    expect(roomTips(view(items)).map((t) => t.itemIds)).toEqual([[id(3), id(4)]]);
    expect(texts(view(items))).toEqual([ROW]);
  });

  describe("who is on each booking", () => {
    const jacobOnly = { travelerIds: [TRAVELERS.jacob] };
    const kennyOnly = { travelerIds: [TRAVELERS.kenny] };

    it("different travellers on each booking: no tip, both rows, and each keeps their own day", () => {
      const items = [inbound, first(kennyOnly), extraNight("Hotel Kappa Ueno", jacobOnly), home];
      expect(roomTips(view(items))).toEqual([]);
      expect(texts(view(items))).toEqual(["Check out by 11:00am: Hotel Kappa Ueno", "Check in from 3:00pm: Hotel Kappa Ueno"]);
      expect(roomTips(mine(items, jacob))).toEqual([]);
    });

    it.each([
      ["the first booking is for both, the next for Jacob only", () => [inbound, first(), extraNight("Hotel Kappa Ueno", jacobOnly), home]],
      ["the first booking is for Jacob only, the next for both", () => [inbound, first(jacobOnly), extraNight(), home]],
    ])("partly shared (%s): the whole-trip view keeps both rows and has no tip; Jacob's own view merges with no gap", (_name, build) => {
      const items = build();
      expect(roomTips(view(items))).toEqual([]);
      expect(texts(view(items))).toEqual(["Check out by 11:00am: Hotel Kappa Ueno", "Check in from 3:00pm: Hotel Kappa Ueno"]);
      expect(roomTips(mine(items, jacob)).map((t) => t.itemIds)).toEqual([[id(3), id(4)]]);
      expect(texts(mine(items, jacob))).toEqual([ROW]);
      expect(myGaps(items, jacob)).toEqual([]);
      expect(texts(mine(items, kenny))).not.toContain(ROW);
      expect(roomTips(mine(items, kenny))).toEqual([]);
    });

    it("a gap for the traveller on only one booking is still asked about in their own view", () => {
      const items = [inbound, first(), extraNight("Hotel Kappa Ueno", jacobOnly), stay(8, "Hotel Tsubame Asakusa", "2026-12-15T15:00", "2026-12-16T11:00", kennyOnly), home];
      expect(myGaps(items, kenny)).toEqual(["Probably 4 hours with no room on Tue Dec 15: check-out at 11:00am, check-in from 3:00pm."]);
      expect(myGaps(items, jacob)).toEqual([]);
    });
  });

  it("a view link visitor never learns who is on which booking: two rows, no merged row, no exemption", () => {
    const items = [inbound, first(), extraNight(), home];
    const link = view(items, visitor);
    expect(texts(link)).toEqual(["Check out by 11:00am: Hotel Kappa Ueno", "Check in from 3:00pm: Hotel Kappa Ueno"]);
    expect(roomTips(link)).toEqual([]);
    expect(noBaseWindows({ ...link, perspective: { travelerIds: [], own: false } }).map((w) => [w.before.id, w.after.id])).toContainEqual([id(3), id(4)]);
  });

  describe("a booking hidden from the viewer is as if it did not exist", () => {
    const evening = flight(2, "SX106", "HND", "JFK", ["2026-12-15T22:55", TOKYO], ["2026-12-15T21:55", NY]);
    const dayUse = stay(4, "Hotel Kappa Ueno", "2026-12-15T15:00", "2026-12-15T20:30");
    const earlyLanding = flight(1, "SX520", "HKG", "HND", ["2026-12-15T02:00", "Asia/Hong_Kong"], ["2026-12-15T07:00", TOKYO]);
    const earlyRoom = stay(3, "Hotel Kappa Ueno", "2026-12-15T09:00", "2026-12-15T11:00");
    const nextNight = stay(4, "Hotel Kappa Ueno", "2026-12-15T15:00", "2026-12-16T11:00");
    const shapes: [string, Item[], string][] = [
      ["the next booking bridges the afternoon before an evening flight", [inbound, first(), dayUse, evening], id(4)],
      ["the first booking bridges the morning after an early landing", [earlyLanding, earlyRoom, nextNight, home], id(3)],
    ];
    const hide = (items: Item[], hiddenId: string, showAsBusy: boolean) => items.map((i) => (i.id === hiddenId ? { ...i, createdBy: USERS.jacob.id, visibility: "only_me" as const, showAsBusy } : i));
    const outputs = (v: TripView, withoutBusy: boolean) => {
      const personal = personalView(v).mine;
      const fs = runChecks(v, { nowMs: FIXTURE_TODAY_MS }).filter((f) => !withoutBusy || f.kind !== "busy_overlap");
      return {
        items: v.items.map((i) => i.id),
        windows: noBaseWindows(personal).map((w) => [w.before.id, w.after.id, w.fromMs, w.toMs]),
        findings: fs.map((f) => ({ key: f.key, kind: f.kind, sentence: f.sentence, itemIds: f.itemIds, why: f.why })),
        tips: smartTips(personal).map((t) => ({ key: t.key, line: t.line, itemIds: t.itemIds })),
        days: buildDays(personal).map((d) => ({ ...d, entries: d.entries.filter((e) => !withoutBusy || e.kind !== "busy") })),
      };
    };

    it.each(shapes)("%s: hidden equals removed, and the gap is there", (_name, items, hiddenId) => {
      const removed = view(items.filter((i) => i.id !== hiddenId));
      expect(runChecks(removed, { nowMs: FIXTURE_TODAY_MS }).filter((f) => f.kind === "no_base_gap")).toHaveLength(1);
      expect(gaps(items)).toEqual([]);
      expect(outputs(view(hide(items, hiddenId, false)), false)).toEqual(outputs(removed, false));
      const both = outputs(view(hide(items, hiddenId, false), jacob), false);
      expect(both.tips.map((t) => t.itemIds)).toEqual(expect.arrayContaining([[id(3), id(4)]]));
    });

    it.each([false, true])("a flight out of the city hidden from the viewer is as if it were deleted (shown as busy: %s)", (showAsBusy) => {
      const toOsaka = flight(6, "SX11", "HND", "ITM", ["2026-12-15T12:00", TOKYO], ["2026-12-15T13:15", TOKYO]);
      const items = [inbound, first(), toOsaka, extraNight("Hotel Kappa Ueno", { location: null }), home];
      const deleted = view(items.filter((i) => i.id !== toOsaka.id));
      expect(texts(deleted)).toEqual([ROW]);
      expect(roomTips(deleted)).toHaveLength(1);
      expect(texts(view(items))).not.toContain(ROW);
      const hidden = view(hide(items, toOsaka.id, showAsBusy));
      expect(hidden.items.map((i) => i.id)).not.toContain(toOsaka.id);
      expect(outputs(hidden, showAsBusy)).toEqual(outputs(deleted, showAsBusy));
      expect(texts(view(hide(items, toOsaka.id, showAsBusy), jacob))).not.toContain(ROW);
    });

    it.each(shapes)("%s, shown as busy: only the Busy entry and its busy overlap differ", (_name, items, hiddenId) => {
      const busy = view(hide(items, hiddenId, true));
      expect(busy.busy.length).toBeGreaterThan(0);
      expect(outputs(busy, true)).toEqual(outputs(view(items.filter((i) => i.id !== hiddenId)), true));
    });
  });
});
