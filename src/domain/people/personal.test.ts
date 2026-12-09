import { describe, expect, it } from "vitest";
import { fromLocal } from "../time/format";
import type { TripView, VisibleItem } from "../visibility/project";
import type { ItemType } from "../types";
import { buildDays } from "../time/days";
import { buildTripGrid, dayStrip, phoneOverview } from "../timeline/trip-grid";
import { sleepPlan } from "../timeline/sleep-plan";
import { nowhereToSleep } from "../checks/checks";
import { present } from "@/testing/present";
import {
  defaultTravelers,
  forEveryone,
  namesOf,
  otherLines,
  perspectives,
  personalView,
  presences,
  sharingStatus,
  stayingRow,
  storedTravelers,
  viewFor,
  whoseLine,
  withNames,
} from "./personal";

const NY = "America/New_York";
const HK = "Asia/Hong_Kong";
const BKK = "Asia/Bangkok";
const TYO = "Asia/Tokyo";
const K = "traveler-kenny";
const J = "traveler-jacob";
const L = "traveler-lwin";
const M = "traveler-maya";

let n = 0;
function item(type: ItemType, title: string, start: [string, string], end: [string, string], travelerIds: string[], extra: Partial<VisibleItem> = {}): VisibleItem {
  n += 1;
  return {
    id: `item-${n}`,
    tripId: "trip",
    type,
    title,
    start: fromLocal(start[0], start[1]),
    end: fromLocal(end[0], end[1]),
    startIsEstimated: false,
    endIsEstimated: false,
    location: type === "flight" ? null : { city: extra.location?.city ?? "Hong Kong" },
    travelerIds,
    visibility: "everyone",
    visibleToUserIds: [],
    showAsBusy: false,
    booked: true,
    status: "confirmed",
    notes: "",
    flags: [],
    private: [],
    deadlines: [],
    createdBy: null,
    updatedBy: null,
    createdAt: "2026-11-01T00:00:00.000Z",
    updatedAt: "2026-11-01T00:00:00.000Z",
    ...extra,
  };
}

function flight(number: string, from: string, to: string, start: [string, string], end: [string, string], travelerIds: string[]): VisibleItem {
  return item("flight", `${number} ${from} to ${to}`, start, end, travelerIds, { flight: { flightNumber: number, fromAirport: from, toAirport: to } });
}

const outbound = flight("NH 147", "JFK", "HND", ["2026-12-01T00:55", NY], ["2026-12-02T05:25", TYO], [K, J]);
const toHongKong = flight("CX 562", "HND", "HKG", ["2026-12-10T08:50", TYO], ["2026-12-10T13:25", HK], [K, J]);
const lwinIn = flight("CX 736", "BKK", "HKG", ["2026-12-11T10:25", BKK], ["2026-12-11T14:15", HK], [L]);
const lwinOut = flight("CX 737", "HKG", "BKK", ["2026-12-13T09:40", HK], ["2026-12-13T11:35", BKK], [L]);
const home = flight("NH 148", "HKG", "JFK", ["2026-12-15T10:55", HK], ["2026-12-15T14:55", NY], [K, J]);
const airbnb = item("stay", "Cordis, 555 Shanghai Street", ["2026-12-10T15:00", HK], ["2026-12-15T08:00", HK], [K, J], { stay: { propertyName: "Cordis, 555 Shanghai Street", kind: "rental" } });
const dimSum = item("plan", "Dim sum, Tim Ho Wan", ["2026-12-11T12:00", HK], ["2026-12-11T13:00", HK], [K, J]);
const tailor = item("plan", "Tailor fitting, Marlowe", ["2026-12-11T09:40", HK], ["2026-12-11T10:40", HK], [J]);
const dinner = item("plan", "Dinner, Mott 32", ["2026-12-11T19:30", HK], ["2026-12-11T21:00", HK], []);
const hike = item("plan", "Hiking, Dragon's Back", ["2026-12-12T10:00", HK], ["2026-12-12T14:00", HK], [K, J]);
const ferry = item("transfer", "Ferry to Macau", ["2026-12-12T16:05", HK], ["2026-12-12T17:05", HK], [M, L], { transfer: { mode: "ferry", toPlace: { city: "Macau" } } });

function view(items: VisibleItem[], viewerTravelerId: string | null, extra: Partial<TripView> = {}): TripView {
  return {
    trip: { id: "trip", name: "Asia, December" },
    travelers: [
      { id: K, name: "Kenneth Young" },
      { id: J, name: "Jacob Fenwick" },
      { id: L, name: "Lwin Demo" },
      { id: M, name: "Maya Young" },
    ],
    items,
    busy: [],
    permissions: { role: "editor", canEdit: true, canSeeSensitive: true, canSeeDeadlines: true, canManageSharing: false },
    homeZone: NY,
    viewerUserId: null,
    viewerTravelerId,
    ...extra,
  };
}

const ALL = [outbound, toHongKong, lwinIn, lwinOut, home, airbnb, dimSum, tailor, dinner, hike, ferry];
const ids = (items: VisibleItem[]) => items.map((i) => i.title);

describe("presence comes from your own tagged flights", () => {
  it("runs from the first tagged flight's landing to the last tagged flight's departure", () => {
    const p = presences(view(ALL, K));
    expect(p.get(L)).toEqual({ from: Date.parse(lwinIn.end.at), to: Date.parse(lwinOut.start.at), flights: true });
    expect(p.get(K)).toEqual({ from: Date.parse(outbound.end.at), to: Date.parse(home.start.at), flights: true });
  });

  it("is the whole trip for someone with no tagged flights", () => {
    expect(presences(view(ALL, K)).get(M)).toEqual({ from: null, to: null, flights: false });
  });

  it("never comes from a flight hidden from you, because projectTrip already dropped it", () => {
    const withoutLwinIn = ALL.filter((i) => i !== lwinIn);
    expect(presences(view(withoutLwinIn, K)).get(L)?.from).toBeNull();
  });
});

describe("a lone flight's direction comes from place", () => {
  const lateJoiner = ALL.filter((i) => i !== lwinOut);

  it("reads a late joiner's only flight into the trip's city as the way in", () => {
    expect(presences(view(lateJoiner, L)).get(L)).toEqual({ from: Date.parse(lwinIn.end.at), to: null, flights: true });
  });

  it("shows the Staying at row on his landing day, and Kenny and Jacob's later plans stay theirs", () => {
    const personal = personalView(view(lateJoiner, L));
    expect(present(stayingRow(personal))).toMatchObject({ dayKey: "2026-12-11", title: "Staying at Cordis, 555 Shanghai Street" });
    expect(ids(personal.others)).toContain(hike.title);
    expect(ids(personal.mine.items)).not.toContain(hike.title);
    expect(ids(personal.mine.items)).toContain(dinner.title);
  });

  it("reads an early flight out of the trip's city as the way out", () => {
    const yumCha = item("plan", "Yum cha, Maxim's", ["2026-12-02T10:00", HK], ["2026-12-02T11:00", HK], []);
    const mayaOut = flight("CX 450", "HKG", "TPE", ["2026-12-03T09:00", HK], ["2026-12-03T10:50", HK], [M]);
    expect(presences(view([...ALL, yumCha, mayaOut], K)).get(M)).toEqual({ from: null, to: Date.parse(mayaOut.start.at), flights: true });
  });

  it("falls back to the trip's midpoint when no place says which way", () => {
    const somewhere = flight("ZZ 1", "XXX", "YYY", ["2026-12-03T09:00", HK], ["2026-12-03T10:00", HK], [M]);
    expect(presences(view([...ALL, somewhere], K)).get(M)?.to).toBeNull();
  });
});

describe("yours or someone else's", () => {
  const kenny = personalView(view(ALL, K));
  const lwin = personalView(view(ALL, L));

  it("keeps items you are on and the group's, and makes everything else a line", () => {
    expect(ids(kenny.mine.items)).toEqual(ids([outbound, toHongKong, home, airbnb, dimSum, dinner, hike]));
    expect(ids(kenny.others)).toEqual(ids([lwinIn, lwinOut, tailor, ferry]));
  });

  it("counts a stay or plan as the group's when it lists everyone present at its start", () => {
    expect(ids(lwin.mine.items)).toEqual(ids([lwinIn, lwinOut, airbnb, dimSum, dinner, ferry]));
    expect(ids(lwin.others)).toEqual(ids([outbound, toHongKong, home, tailor, hike]));
  });

  it("never makes a flight or transfer the group's unless it lists no one", () => {
    const presence = presences(view(ALL, K));
    expect(forEveryone(outbound, view(ALL, K), presence)).toBe(false);
    expect(forEveryone({ ...outbound, travelerIds: [] }, view(ALL, K), presence)).toBe(true);
    expect(forEveryone({ ...ferry, travelerIds: [K, J, L, M] }, view(ALL, K), presence)).toBe(false);
  });

  it("leaves out a traveler with no flights while others have flights", () => {
    const v = view(ALL, K);
    expect(forEveryone(hike, v, presences(v))).toBe(false);
    expect(forEveryone({ ...hike, travelerIds: [K, J, L] }, v, presences(v))).toBe(true);
  });

  it("counts everyone when nobody has tagged flights", () => {
    const v = view([dinner, { ...hike, travelerIds: [K, J, L] }], K);
    expect(forEveryone(v.items[1], v, presences(v))).toBe(false);
    expect(forEveryone({ ...hike, travelerIds: [K, J, L, M] }, v, presences(v))).toBe(true);
  });

  it("gives people with no traveler of their own the whole trip", () => {
    const visitor = personalView(view(ALL, null));
    expect(visitor.mine.items).toHaveLength(ALL.length);
    expect(visitor.others).toEqual([]);
  });

  it("changes nothing on a trip where everyone shares every booking", () => {
    const two = view([outbound, airbnb, dimSum, home], K, { travelers: [{ id: K, name: "Kenneth Young" }, { id: J, name: "Jacob Fenwick" }] });
    expect(personalView(two).others).toEqual([]);
    expect(otherLines(personalView(two))).toEqual([]);
  });

  it("offers every traveler's view for checks, starting with yours, and never yours twice", () => {
    const all = [...perspectives(view(ALL, K))];
    expect(all.map((p) => p.perspective)).toEqual([
      { travelerIds: [K], own: true },
      { travelerIds: [J], own: false },
      { travelerIds: [L], own: false },
      { travelerIds: [M], own: false },
    ]);
    expect(ids(all[0].items)).toEqual(ids(kenny.mine.items));
  });

  it("stops computing perspectives as soon as the caller stops asking", () => {
    const walk = perspectives(view(ALL, K));
    expect(walk.next().value?.perspective.own).toBe(true);
    expect(walk.return(undefined).done).toBe(true);
  });

  it("gives someone with no traveler the whole trip first, then each traveler's", () => {
    const all = [...perspectives(view(ALL, null))];
    expect(all.map((p) => p.perspective)).toEqual([
      { travelerIds: [], own: true },
      { travelerIds: [K], own: false },
      { travelerIds: [J], own: false },
      { travelerIds: [L], own: false },
      { travelerIds: [M], own: false },
    ]);
  });

  it("marks a perspective as yours only when it is exactly your own traveler", () => {
    const v = view(ALL, K);
    expect(viewFor(v, [K]).perspective).toEqual({ travelerIds: [K], own: true });
    expect(viewFor(v, [L]).perspective.own).toBe(false);
    expect(viewFor(v, [K, J]).perspective.own).toBe(false);
    expect(viewFor(view(ALL, null), [K]).perspective.own).toBe(false);
    expect(kenny.mine.perspective).toEqual({ travelerIds: [K], own: true });
  });

  it("gives people with no traveler nothing that is not theirs", () => {
    const visitor = personalView(view(ALL, null)).mine;
    expect(visitor.notYours).toEqual([]);
    expect(visitor.perspective).toEqual({ travelerIds: [], own: true });
    const unlinked = personalView(view(ALL, "traveler-gone")).mine;
    expect(unlinked.notYours).toEqual([]);
    expect(unlinked.items).toHaveLength(ALL.length);
  });

  it("builds every perspective only from the items you were sent", () => {
    const hidden = ALL.filter((i) => i !== tailor);
    for (const p of perspectives(view(hidden, K))) {
      expect(JSON.stringify([p.items, p.notYours])).not.toContain(tailor.title);
    }
  });
});

describe("others' lines", () => {
  const kennyLines = otherLines(personalView(view(ALL, K)));
  const text = (lines: ReturnType<typeof otherLines>) => lines.map((l) => `${l.dayKey} ${l.time} ${l.names} ${l.rest}`);

  it("puts a flight at its landing, or at its departure when it leaves a city you are in that day", () => {
    expect(text(kennyLines)).toEqual([
      "2026-12-11 9:40am Jacob Tailor fitting, Marlowe",
      "2026-12-11 2:15pm Lwin lands from Bangkok · CX 736",
      "2026-12-12 4:05pm Lwin and Maya leave for Macau · Ferry",
      "2026-12-13 9:40am Lwin flies to Bangkok · CX 737",
    ]);
  });

  it("makes the verb agree and joins names with and, then counts the rest", () => {
    const crowd = flight("CX 738", "BKK", "HKG", ["2026-12-12T10:25", BKK], ["2026-12-12T14:15", HK], [J, L, M]);
    const lines = otherLines(personalView(view([...ALL, crowd], K)));
    expect(text(lines)).toContain("2026-12-12 2:15pm Jacob, Lwin and 1 more land from Bangkok · CX 738");
    expect(namesOf(view(ALL, K), [J, L]).text).toBe("Jacob and Lwin");
  });

  it("writes check in and check out lines for someone else's stay", () => {
    const hostel = item("stay", "Lanternlight Hostel", ["2026-12-11T15:00", HK], ["2026-12-13T08:00", HK], [L]);
    const lines = otherLines(personalView(view([...ALL, hostel], K)));
    expect(text(lines)).toContain("2026-12-11 3:00pm Lwin checks in at Lanternlight Hostel");
    expect(text(lines)).toContain("2026-12-13 8:00am Lwin checks out of Lanternlight Hostel");
  });

  it("gives a hidden item no line, no name and no range", () => {
    const hidden = ALL.filter((i) => i !== lwinIn && i !== lwinOut);
    const lines = otherLines(personalView(view(hidden, K)));
    expect(lines.some((l) => l.names.includes("Lwin") && l.rest.includes("CX"))).toBe(false);
    expect(presences(view(hidden, K)).get(L)?.flights).toBe(false);
  });

  it("lands in the day panel in time order, and never adds a dot, an Up next slot or a plan count", () => {
    const personal = personalView(view(ALL, K));
    const lines = otherLines(personal);
    const days = buildDays(personal.mine, { others: { lines, staying: stayingRow(personal) } });
    const dec11 = present(days.find((d) => d.key === "2026-12-11"));
    expect(dec11.entries.map((e) => e.kind)).toEqual(["other", "event", "other", "event"]);
    const grid = present(buildTripGrid(personal.mine, Date.parse("2026-12-11T03:40:00Z"), sleepPlan(personal.mine), lines, days.map((d) => d.key)));
    const i = grid.days.findIndex((d) => d.key === "2026-12-11");
    expect(grid.travel[i].map((t) => [t.kind, t.names, t.title])).toEqual([["other", "Lwin", "lands 2:15pm"]]);
    expect(grid.plans[i].map((p) => p.title)).toEqual(["Dim sum", "Dinner"]);
    const strip = dayStrip({ ...grid, plans: grid.plans.map(() => []) });
    expect(strip[i].busy).toBe(false);
    const glance = phoneOverview(grid, [], "2026-12-11");
    expect(glance.rows[i].line.text).toBe("Lwin 10:25am to 2:15pm");
  });
});

describe("your first day, into a stay already under way", () => {
  it("adds one Staying at row after your landing", () => {
    const row = present(stayingRow(personalView(view(ALL, L))));
    expect(row).toMatchObject({ dayKey: "2026-12-11", title: "Staying at Cordis, 555 Shanghai Street", place: "Hong Kong", itemId: airbnb.id });
    const personal = personalView(view(ALL, L));
    const dec11 = present(buildDays(personal.mine, { others: { lines: otherLines(personal), staying: row } }).find((d) => d.key === "2026-12-11"));
    const kinds = dec11.entries.map((e) => (e.kind === "staying" ? "staying" : e.kind));
    expect(kinds.indexOf("staying")).toBe(kinds.indexOf("flight") + 2);
  });

  it("is absent when your range starts before the stay", () => {
    expect(stayingRow(personalView(view(ALL, K)))).toBeNull();
  });
});

describe("nights and the I'm staying here fix", () => {
  it("asks about nights only while you are there, and offers a visible stay you are not on", () => {
    const narrow = { ...airbnb, startIsEstimated: false, travelerIds: [K, J], start: fromLocal("2026-12-11T15:00", HK) };
    const v = view([outbound, toHongKong, lwinIn, lwinOut, home, narrow], L);
    const lwin = personalView(v);
    const findings = nowhereToSleep(lwin.mine);
    expect(findings.map((f) => f.sentence)).toEqual(["Nowhere booked for the night of Dec 11 in Hong Kong.", "Nowhere booked for the night of Dec 12 in Hong Kong."]);
    expect(findings[0].actions.fixes.map((f) => f.label)).toEqual(["I'm staying here: Cordis, 555 Shanghai Street", "Add a stay"]);
    expect(findings[0].actions.fixes[0]).toMatchObject({ kind: "apply", op: { type: "joinStay", itemId: narrow.id, travelerId: L } });
    expect(findings[0].actions.dismissLabel).toBe("I have somewhere");
  });

  it("never offers a stay hidden from you", () => {
    const v = view([outbound, toHongKong, lwinIn, lwinOut, home], L);
    const findings = nowhereToSleep(personalView(v).mine);
    expect(findings[0].actions.fixes.map((f) => f.label)).toEqual(["Add a stay"]);
  });

  it("offers only Add a stay in someone else's perspective, so it never adds you to their night", () => {
    const narrow = { ...airbnb, startIsEstimated: false, travelerIds: [K, J], start: fromLocal("2026-12-11T15:00", HK) };
    const v = view([outbound, toHongKong, lwinIn, lwinOut, home, narrow], K);
    const lwinsNights = present([...perspectives(v)].find((p) => p.perspective.travelerIds.includes(L)));
    const findings = nowhereToSleep(lwinsNights);
    expect(findings.map((f) => f.sentence)).toEqual(["Nowhere booked for the night of Dec 11 in Hong Kong.", "Nowhere booked for the night of Dec 12 in Hong Kong."]);
    for (const f of findings) expect(f.actions.fixes.map((x) => x.label)).toEqual(["Add a stay"]);
    expect(nowhereToSleep(viewFor(v, [L])).flatMap((f) => f.actions.fixes.map((x) => x.label))).not.toContain("I'm staying here: Cordis, 555 Shanghai Street");
  });
});

describe("names for people with no traveler of their own", () => {
  it("starts an item for some travelers with first names, and leaves the group's alone", () => {
    const named = withNames(view(ALL, null));
    expect(present(named.items.find((i) => i.id === lwinIn.id)).flight?.flightNumber).toBe("Lwin · CX 736");
    expect(present(named.items.find((i) => i.id === tailor.id)).title).toBe("Jacob · Tailor fitting, Marlowe");
    expect(present(named.items.find((i) => i.id === dinner.id)).title).toBe("Dinner, Mott 32");
  });

  it("says whose an item is on its page only when you are not on it", () => {
    expect(whoseLine(view(ALL, K), lwinIn)).toBe("Lwin's flight");
    expect(whoseLine(view(ALL, L), hike)).toBe("Kenneth and Jacob's plan");
    expect(whoseLine(view(ALL, K), outbound)).toBeNull();
    expect(whoseLine(view(ALL, K), dinner)).toBeNull();
  });
});

describe("who is on it, when adding", () => {
  it("ticks the adding member for flights and transfers, and everyone for stays and plans", () => {
    expect(defaultTravelers("flight", L, [K, J, L])).toEqual([L]);
    expect(defaultTravelers("transfer", L, [K, J, L])).toEqual([L]);
    expect(defaultTravelers("stay", L, [K, J, L])).toEqual([K, J, L]);
    expect(defaultTravelers("flight", null, [K, J, L])).toEqual([K, J, L]);
  });

  it("stores a stay or plan with every box ticked as the group's, and flights exactly", () => {
    expect(storedTravelers("stay", [K, J, L], [K, J, L])).toEqual([]);
    expect(storedTravelers("plan", [K, J], [K, J, L])).toEqual([K, J]);
    expect(storedTravelers("flight", [K, J, L], [K, J, L])).toEqual([K, J, L]);
    expect(storedTravelers("stay", [K], [K])).toEqual([]);
    expect(storedTravelers("flight", [K], [K])).toEqual([K]);
  });
});

describe("the status line after adding or saving", () => {
  const names = new Map([["user-jacob", "Jacob Fenwick"], ["user-lwin", "Lwin Demo"]]);

  it("says who can see an item that is for some people only", () => {
    expect(sharingStatus("Added CX 736.", lwinIn, view(ALL, L), names)).toBe("Added CX 736. Everyone on the trip can see it.");
    expect(sharingStatus("Added CX 736.", { ...lwinIn, visibility: "only_me" }, view(ALL, L), names)).toBe("Added CX 736. Only you can see it.");
    expect(sharingStatus("Saved.", { ...lwinIn, visibility: "specific", visibleToUserIds: ["user-jacob", "user-lwin"] }, view(ALL, L), names)).toBe("Saved. Jacob and Lwin can see it.");
  });

  it("stays as today for an item for everyone", () => {
    expect(sharingStatus("Added Dinner, Mott 32.", dinner, view(ALL, L), names)).toBeNull();
  });
});
