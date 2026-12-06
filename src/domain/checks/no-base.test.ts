import { describe, expect, it } from "vitest";
import { buildFixtureTrip, byFlight, byTitle, fixtureItem, TRAVELERS, USERS, FIXTURE_TODAY_MS } from "@/fixtures/december-trip";
import { present } from "@/testing/present";
import { fromLocal } from "../time/format";
import type { Item, Requester, TripAggregate } from "../types";
import { projectTrip, type TripView } from "../visibility/project";
import { personalView, viewFor, wholeTripView } from "../people/personal";
import { bagTips } from "../smarts/tips";
import { CHECK_DISMISS } from "../attention/dismiss";
import { allFindings, runChecks, type Finding } from "./checks";
import { isNoBaseCheck, NO_BASE_CHECK_HOURS, NO_BASE_TIP_HOURS, noBaseWindows } from "./no-base";

const NY = "America/New_York";
const HK = "Asia/Hong_Kong";
const SZ = "Asia/Shanghai";
const kenny: Requester = { kind: "member", userId: USERS.kenny.id, homeZone: NY };
const jacob: Requester = { kind: "member", userId: USERS.jacob.id, homeZone: NY };
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const BOTH = [TRAVELERS.kenny, TRAVELERS.jacob];

const december = buildFixtureTrip();
const flightBase = fixtureItem(december, byFlight("CX509"));
const stayBase = fixtureItem(december, byTitle("Stanford"));
const planBase = fixtureItem(december, byTitle("Jantzen"));

const common = { private: [], deadlines: [], visibility: "everyone" as const, visibleToUserIds: [] };

function flight(n: number, number: string, from: string, to: string, leaves: [string, string], lands: [string, string], travelers = BOTH): Item {
  return {
    ...flightBase,
    ...common,
    id: id(n),
    title: number,
    start: fromLocal(...leaves),
    end: fromLocal(...lands),
    flight: { airline: "Cathay Pacific", flightNumber: number, fromAirport: from, toAirport: to },
    travelerIds: travelers,
  };
}

function stay(n: number, name: string, city: string, zone: string, checkIn: string, checkOut: string, over: Partial<Item> = {}): Item {
  return {
    ...stayBase,
    ...common,
    id: id(n),
    title: name,
    start: fromLocal(checkIn, zone),
    end: fromLocal(checkOut, zone),
    startIsEstimated: false,
    endIsEstimated: false,
    location: { name, city },
    stay: { propertyName: name, kind: "hotel" },
    travelerIds: BOTH,
    ...over,
  };
}

function train(n: number, from: string, to: string, leaves: [string, string], arrives: [string, string]): Item {
  return {
    ...flightBase,
    ...common,
    id: id(n),
    type: "transfer",
    title: `Train to ${to}`,
    start: fromLocal(...leaves),
    end: fromLocal(...arrives),
    flight: undefined,
    location: null,
    transfer: { mode: "train", fromPlace: { name: from, city: from }, toPlace: { name: to, city: to } },
    travelerIds: BOTH,
  };
}

function plan(n: number, title: string, starts: string, ends: string, over: Partial<Item> = {}): Item {
  return { ...planBase, ...common, id: id(n), title, start: fromLocal(starts, HK), end: fromLocal(ends, HK), location: { name: title, city: "Hong Kong" }, travelerIds: BOTH, ...over };
}

function trip(items: Item[]): TripAggregate {
  return { ...buildFixtureTrip(), items };
}

const view = (items: Item[], who: Requester = kenny): TripView => projectTrip(trip(items), who);
const mine = (items: Item[], who: Requester = kenny) => personalView(view(items, who)).mine;
const gaps = (items: Item[], who: Requester = kenny): Finding[] => allFindings(mine(items, who), { nowMs: FIXTURE_TODAY_MS }).filter((f) => f.kind === "no_base_gap");
const sentences = (items: Item[], who: Requester = kenny) => gaps(items, who).map((f) => f.sentence);

const inbound = flight(1, "CX841", "JFK", "HKG", ["2027-01-15T09:00", NY], ["2027-01-16T14:00", HK]);
const home = (leaves: string, n = 2) => flight(n, "CX845", "HKG", "JFK", [leaves, HK], ["2027-01-27T19:00", NY]);
const hotel = (over: Partial<Item> = {}) => stay(3, "Hotel Resol", "Hong Kong", HK, "2027-01-16T15:00", "2027-01-27T11:00", over);

describe("thresholds", () => {
  it("live in one place: a check from 3 hours, a tip from 2", () => {
    expect(NO_BASE_CHECK_HOURS).toBe(3);
    expect(NO_BASE_TIP_HOURS).toBe(2);
  });
});

describe("check-out, then a late departure", () => {
  it.each([
    ["1h59", "2027-01-27T15:59", 0, 0],
    ["2h", "2027-01-27T16:00", 0, 1],
    ["2h59", "2027-01-27T16:59", 0, 1],
    ["3h", "2027-01-27T17:00", 1, 0],
  ])("%s after check-out: %i checks and %i tips", (_gap, leaves, checks, tips) => {
    const items = [inbound, home(leaves), hotel()];
    expect(gaps(items)).toHaveLength(checks);
    expect(bagTips(view(items)).filter((t) => t.row === "check_out")).toHaveLength(tips);
  });

  it("says how long, the day, the check-out and when to be at the airport (no time to the airport recorded), local to Hong Kong", () => {
    expect(sentences([inbound, home("2027-01-27T22:55"), hotel()])).toEqual(["8 hours with no room on Wed Jan 27: check-out at 11:00am, be at the airport by 7:55pm."]);
  });

  it("offers a late check-out (Edit, check-out focused), a day room and a plan, and dismisses with I have a plan for it", () => {
    const [found] = gaps([inbound, home("2027-01-27T22:55"), hotel()]);
    const tripId = december.trip.id;
    expect(present(found).actions).toEqual({
      fixes: [
        { kind: "link", label: "Ask for a late check-out", href: `/trips/${tripId}/items/${id(3)}/edit?focus=end` },
        { kind: "link", label: "Add a day room or lounge", href: `/trips/${tripId}/add?type=stay&city=Hong+Kong&checkIn=2027-01-27&checkOut=2027-01-27&start=11%3A00&end=19%3A55` },
        { kind: "link", label: "Add a plan", href: `/trips/${tripId}/add?type=plan&city=Hong+Kong&date=2027-01-27&start=11%3A00` },
      ],
      dismissLabel: "I have a plan for it",
    });
    expect(CHECK_DISMISS.no_base_gap.label).toBe("I have a plan for it");
  });

  it("a time to the airport on the stay moves the leaving time earlier", () => {
    expect(sentences([inbound, home("2027-01-27T22:55"), hotel({ stay: { propertyName: "Hotel Resol", kind: "hotel", timeToAirportMinutes: 60 } })])).toEqual([
      "7 hours with no room on Wed Jan 27: check-out at 11:00am, leave for the airport around 6:55pm.",
    ]);
  });
});

describe("arrival, then a later check-in", () => {
  it.each([
    ["1h59", "2027-01-16T11:31", 0],
    ["2h", "2027-01-16T11:30", 0],
    ["2h59", "2027-01-16T10:31", 0],
    ["3h", "2027-01-16T10:30", 1],
  ])("%s before check-in: %i checks", (_gap, lands, checks) => {
    const early = flight(1, "CX841", "JFK", "HKG", ["2027-01-15T09:00", NY], [lands, HK]);
    expect(gaps([early, home("2027-01-27T16:00"), hotel()])).toHaveLength(checks);
  });

  it("counts from 90 minutes after landing and says when check-in opens", () => {
    const early = flight(1, "CX841", "JFK", "HKG", ["2027-01-15T01:00", NY], ["2027-01-16T05:25", HK]);
    const [found] = gaps([early, home("2027-01-27T16:00"), hotel()]);
    expect(present(found).sentence).toBe("8 hours with no room on Sat Jan 16: land at 5:25am, check-in from 3:00pm.");
    expect(present(found).actions.fixes.map((f) => f.label)).toEqual(["Ask for an early check-in", "Add a day room or lounge", "Add a plan"]);
  });

  it("a domestic landing is ready after 45 minutes", () => {
    const ord = flight(1, "UA200", "ORD", "JFK", ["2027-02-08T05:00", "America/Chicago"], ["2027-02-08T08:30", NY]);
    const pines = stay(3, "Chelsea Pines", "New York", NY, "2027-02-08T15:00", "2027-02-10T11:00");
    const back = flight(2, "UA201", "JFK", "ORD", ["2027-02-10T18:00", NY], ["2027-02-10T19:30", "America/Chicago"]);
    expect(sentences([ord, pines, back])[0]).toBe("5 hours with no room on Mon Feb 8: land at 8:30am, check-in from 3:00pm.");
  });
});

describe("two stays in the same city", () => {
  const first = stay(3, "Hotel Resol", "Hong Kong", HK, "2027-01-16T15:00", "2027-01-20T11:00");
  const second = stay(4, "Stanford Hotel", "Hong Kong", HK, "2027-01-20T15:00", "2027-01-27T11:00");

  it("the 11:00am to 3:00pm hotel switch is 4 hours with both asks", () => {
    const [found] = gaps([inbound, first, second, home("2027-01-27T16:00")]);
    expect(present(found).sentence).toBe("4 hours with no room on Wed Jan 20: check-out at 11:00am, check-in from 3:00pm.");
    expect(present(found).actions.fixes.map((f) => f.label)).toEqual(["Ask for a late check-out", "Ask for an early check-in", "Add a day room or lounge", "Add a plan"]);
  });

  it("estimated times say probably, and Set the real time replaces the ask for that field", () => {
    const [found] = gaps([inbound, { ...first, endIsEstimated: true }, second, home("2027-01-27T16:00")]);
    expect(present(found).sentence).toBe("Probably 4 hours with no room on Wed Jan 20: check-out at 11:00am, check-in from 3:00pm.");
    expect(present(found).actions.fixes.map((f) => f.label)).toEqual(["Set the real check-out time", "Ask for an early check-in", "Add a day room or lounge", "Add a plan"]);
    expect(present(found).actions.fixes[0]).toMatchObject({ href: expect.stringMatching(new RegExp(`/items/${id(3)}/edit\\?focus=end$`)) });
    const hrefs = present(found).actions.fixes.map((f) => (f.kind === "link" ? f.href : f.label));
    expect(new Set(hrefs).size).toBe(hrefs.length);
  });

  it("a day room in between splits the window", () => {
    const dayRoom = stay(5, "Dayuse rooms", "Hong Kong", HK, "2027-01-20T11:30", "2027-01-20T14:30");
    expect(gaps([inbound, first, dayRoom, second, home("2027-01-27T16:00")])).toEqual([]);
  });

  it("stays in different cities with nothing booked between are the city change check's, not this one", () => {
    const shenzhen = stay(4, "Mumian Hotel", "Shenzhen", SZ, "2027-01-20T15:00", "2027-01-27T11:00");
    expect(gaps([inbound, first, shenzhen, home("2027-01-27T16:00")])).toEqual([]);
  });
});

describe("a train day", () => {
  const hk = stay(3, "Hotel Resol", "Hong Kong", HK, "2027-01-16T15:00", "2027-01-20T11:00");
  const sz = stay(4, "Mumian Hotel", "Shenzhen", SZ, "2027-01-20T22:00", "2027-01-26T11:00");
  const back = flight(2, "CX845", "HKG", "JFK", ["2027-01-26T23:00", HK], ["2027-01-27T07:00", NY]);

  it("from check-out to an hour before the train, and from an hour after it to check-in", () => {
    const rail = train(6, "Hong Kong", "Shenzhen", ["2027-01-20T17:00", HK], ["2027-01-20T17:45", SZ]);
    expect(sentences([inbound, hk, rail, sz, back])).toEqual([
      "5 hours with no room on Wed Jan 20: check-out at 11:00am, leave for the station around 4:00pm.",
      "3 hours with no room on Wed Jan 20: arrive at 5:45pm, check-in from 10:00pm.",
    ]);
  });
});

describe("a long layover outside the airport", () => {
  it("land, then fly on that evening with no stay in the city", () => {
    const land = flight(1, "CX841", "JFK", "HKG", ["2027-01-19T01:00", NY], ["2027-01-20T08:00", HK]);
    const onward = flight(2, "CX400", "HKG", "TPE", ["2027-01-20T20:00", HK], ["2027-01-20T22:00", "Asia/Taipei"]);
    expect(sentences([land, onward])).toEqual(["7 hours with no room on Wed Jan 20: land at 8:00am, be at the airport by 5:00pm."]);
  });
});

describe("padding around travel", () => {
  const out = (leaves: string, to: string, toZone: string) => [inbound, hotel({ end: fromLocal("2027-01-27T11:00", HK) }), flight(2, "XX1", "HKG", to, [leaves, HK], ["2027-01-27T23:00", toZone])];

  it("3 hours before an international flight", () => {
    expect(gaps(out("2027-01-27T16:00", "JFK", NY))).toEqual([]);
    expect(gaps(out("2027-01-27T17:00", "JFK", NY))).toHaveLength(1);
  });

  it("2 hours before a domestic flight", () => {
    const pines = stay(3, "Chelsea Pines", "New York", NY, "2027-02-08T15:00", "2027-02-10T11:00");
    const arrive = flight(1, "UA200", "ORD", "JFK", ["2027-02-08T12:00", "America/Chicago"], ["2027-02-08T15:00", NY]);
    const leave = (at: string) => flight(2, "UA201", "JFK", "ORD", [at, NY], ["2027-02-10T23:00", "America/Chicago"]);
    expect(gaps([arrive, pines, leave("2027-02-10T15:59")])).toEqual([]);
    expect(sentences([arrive, pines, leave("2027-02-10T16:00")])).toEqual(["3 hours with no room on Wed Feb 10: check-out at 11:00am, be at the airport by 2:00pm."]);
  });

  it("1 hour before a train", () => {
    const hk = stay(3, "Hotel Resol", "Hong Kong", HK, "2027-01-16T15:00", "2027-01-20T11:00");
    const sz = stay(4, "Mumian Hotel", "Shenzhen", SZ, "2027-01-20T17:00", "2027-01-26T11:00");
    const back = flight(2, "CX845", "HKG", "JFK", ["2027-01-26T23:00", HK], ["2027-01-27T07:00", NY]);
    const rail = (at: string) => train(6, "Hong Kong", "Shenzhen", [at, HK], ["2027-01-20T15:30", SZ]);
    expect(gaps([inbound, hk, rail("2027-01-20T14:59"), sz, back])).toEqual([]);
    expect(sentences([inbound, hk, rail("2027-01-20T15:00"), sz, back])).toEqual(["3 hours with no room on Wed Jan 20: check-out at 11:00am, leave for the station around 2:00pm."]);
  });
});

describe("overnight is the nowhere to sleep check's", () => {
  it("a check-out followed by a flight after midnight raises no no-base check", () => {
    const late = flight(2, "CX845", "HKG", "JFK", ["2027-01-28T03:00", HK], ["2027-01-28T07:00", NY]);
    const found = allFindings(mine([inbound, late, hotel()]), { nowMs: FIXTURE_TODAY_MS });
    expect(found.filter((f) => f.kind === "no_base_gap")).toEqual([]);
    expect(found.some((f) => f.kind === "nowhere_to_sleep")).toBe(true);
  });
});

describe("plans", () => {
  const items = (extra: Item[]) => [inbound, home("2027-01-27T22:00"), hotel(), ...extra];

  it("a plan filling 80 percent of the window clears it, 79 percent does not", () => {
    expect(gaps(items([plan(7, "Harbour walk", "2027-01-27T12:00", "2027-01-27T18:24")]))).toEqual([]);
    expect(gaps(items([plan(7, "Harbour walk", "2027-01-27T12:00", "2027-01-27T18:23")]))).toHaveLength(1);
  });

  it("two plans count together", () => {
    expect(gaps(items([plan(7, "Lunch", "2027-01-27T11:00", "2027-01-27T15:00"), plan(8, "Tailor", "2027-01-27T14:00", "2027-01-27T18:30")]))).toEqual([]);
  });

  it("someone else's plan does not clear your window", () => {
    expect(gaps(items([plan(7, "Harbour walk", "2027-01-27T11:00", "2027-01-27T19:00", { travelerIds: [TRAVELERS.jacob] })]))).toHaveLength(1);
  });

  it("a hidden plan does not clear a viewer's check and is never named", () => {
    const secret = plan(7, "Ring shopping", "2027-01-27T11:00", "2027-01-27T19:00", { createdBy: USERS.jacob.id, visibility: "only_me" });
    expect(gaps(items([secret]), jacob)).toEqual([]);
    const forKenny = gaps(items([secret]), kenny);
    expect(forKenny).toHaveLength(1);
    expect(JSON.stringify(forKenny)).not.toContain("Ring");
    expect(JSON.stringify(forKenny)).not.toContain(id(7));
  });
});

describe("per traveler", () => {
  const shared = stay(3, "Hotel Resol", "Hong Kong", HK, "2027-01-16T15:00", "2027-01-20T11:00");
  const jacobs = stay(4, "Stanford Hotel", "Hong Kong", HK, "2027-01-20T15:00", "2027-01-23T11:00", { travelerIds: [TRAVELERS.jacob] });
  const kennys = stay(5, "Harbour Grand", "Hong Kong", HK, "2027-01-20T11:00", "2027-01-23T11:00", { travelerIds: [TRAVELERS.kenny] });
  const back = home("2027-01-23T16:00");

  it("a stay only Jacob is on makes a window for Jacob, not for Kenny", () => {
    const items = [inbound, shared, jacobs, kennys, back];
    const v = view(items);
    expect(allFindings(viewFor(v, [TRAVELERS.kenny]), { nowMs: FIXTURE_TODAY_MS }).filter((f) => f.kind === "no_base_gap")).toEqual([]);
    expect(allFindings(viewFor(v, [TRAVELERS.jacob]), { nowMs: FIXTURE_TODAY_MS }).filter((f) => f.kind === "no_base_gap").map((f) => f.sentence)).toEqual([
      "4 hours with no room on Wed Jan 20: check-out at 11:00am, check-in from 3:00pm.",
    ]);
  });

  it("the whole trip view lists that window once", () => {
    const found = runChecks(view([inbound, shared, jacobs, back]), { nowMs: FIXTURE_TODAY_MS }).filter((f) => f.kind === "no_base_gap");
    expect(found.map((f) => f.sentence)).toEqual(["4 hours with no room on Wed Jan 20: check-out at 11:00am, check-in from 3:00pm."]);
    expect(noBaseWindows(wholeTripView(view([inbound, shared, jacobs, back]))).filter(isNoBaseCheck)).toHaveLength(1);
  });
});

describe("dismissing", () => {
  it("I have a plan for it hides the check until the stay or the flight changes", () => {
    const items = [inbound, home("2027-01-27T22:55"), hotel()];
    const [found] = runChecks(view(items), { nowMs: FIXTURE_TODAY_MS }).filter((f) => f.kind === "no_base_gap");
    const dismissed = new Set([present(found).key]);
    expect(runChecks(view(items), { nowMs: FIXTURE_TODAY_MS, dismissedKeys: dismissed }).filter((f) => f.kind === "no_base_gap")).toEqual([]);
    const edited = [inbound, home("2027-01-27T22:55"), hotel({ updatedAt: "2027-01-01T00:00:00.000Z" })];
    expect(runChecks(view(edited), { nowMs: FIXTURE_TODAY_MS, dismissedKeys: dismissed }).filter((f) => f.kind === "no_base_gap")).toHaveLength(1);
  });

  it("viewers see the sentence with nothing to press", () => {
    const agg = trip([inbound, home("2027-01-27T22:55"), hotel()]);
    agg.trip = { ...agg.trip, viewersSeeDeadlines: true };
    agg.memberships.push({ tripId: agg.trip.id, userId: "user-mom", role: "viewer" });
    const [found] = runChecks(projectTrip(agg, { kind: "member", userId: "user-mom", homeZone: NY }), { nowMs: FIXTURE_TODAY_MS }).filter((f) => f.kind === "no_base_gap");
    expect(present(found).actions).toEqual({ fixes: [], dismissLabel: null });
  });
});

describe("the December fixture", () => {
  const found = runChecks(projectTrip(buildFixtureTrip(), kenny), { nowMs: FIXTURE_TODAY_MS }).filter((f) => f.kind === "no_base_gap").map((f) => f.sentence);

  it("Dec 15: check-out 11:00am, NH160 at 10:55pm from Haneda raises the check", () => {
    expect(found).toContain("Probably 8 hours with no room on Tue Dec 15: check-out at 11:00am, be at the airport by 7:55pm.");
  });

  it("Dec 2: land at 5:25am, Hotel Resol from 3:00pm raises it", () => {
    expect(found).toContain("8 hours with no room on Wed Dec 2: land at 5:25am, check-in from 3:00pm.");
  });

  it("Dec 13: land at Narita 3:30pm, check-in from 3:00pm does not", () => {
    expect(found.filter((s) => s.includes("Dec 13"))).toEqual([]);
    expect(found).toHaveLength(2);
  });
});
