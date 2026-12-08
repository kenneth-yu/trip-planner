import fc from "fast-check";
import { sleepPlan } from "@/domain/timeline/sleep-plan";
import { fcParams } from "@/testing/arbitraries";
import { shapedTripArb, VIEWERS } from "@/testing/trip-shapes";
import { describe, expect, it } from "vitest";
import { present } from "@/testing/present";
import { buildFixtureTrip, byFlight, fixtureItem, fixtureUuid, FIXTURE_TODAY, TRAVELERS, USERS, FIXTURE_TODAY_MS } from "@/fixtures/december-trip";
import { buildDemoTrip, EMPTY_TRIP, PACKED_TRIP, SPARSE_TRIP } from "@/fixtures/demo-trips";
import { allFindings, cityChangeNoTransport, runChecks, byImportance } from "@/domain/checks/checks";
import { perspectives, personalView } from "@/domain/people/personal";
import { buildDeadlineLines, withDone } from "@/domain/deadlines/deadlines";
import { fromLocal, instantMs } from "@/domain/time/format";
import { buildTripGrid, dayStrip } from "@/domain/timeline/trip-grid";
import { projectTrip } from "@/domain/visibility/project";
import type { Item, Requester, TripAggregate } from "@/domain/types";
import { checksForTripPage, gridChecks, phoneAlert, withoutHiddenBubbles } from "./attention";
import { anchorOf, type OpenCheck } from "./services/check-service";

const kenny: Requester = { kind: "member", userId: USERS.kenny.id, homeZone: USERS.kenny.homeZone };
const DAY = 86400_000;
const now = new Date(FIXTURE_TODAY).getTime();

function stateOf(agg: TripAggregate, at = now) {
  const view = projectTrip(agg, kenny);
  const open: OpenCheck[] = byImportance(runChecks(view, { nowMs: FIXTURE_TODAY_MS })).map((f) => ({ ...f, anchor: anchorOf(view.trip.id, f.key) }));
  const start = view.items.length ? Math.min(...view.items.map((i) => instantMs(i.start))) : null;
  return { view, open, start, at };
}

describe("which checks reach the trip page", () => {
  it("December starts in under 14 days, so every check does", () => {
    const s = stateOf(buildFixtureTrip());
    expect(s.open.length).toBeGreaterThan(0);
    expect(checksForTripPage(s.open, s.view, s.start, s.at)).toEqual(s.open);
  });

  it("the packed week is 101 days out: nothing reaches the trip page, everything stays on the deadlines page", () => {
    const s = stateOf(buildDemoTrip(PACKED_TRIP));
    expect(s.open.length).toBeGreaterThan(0);
    expect(checksForTripPage(s.open, s.view, s.start, s.at)).toEqual([]);
  });

  it("Chicago and Lisbon have nothing to select", () => {
    for (const spec of [SPARSE_TRIP, EMPTY_TRIP]) {
      const s = stateOf(buildDemoTrip(spec));
      expect(checksForTripPage(s.open, s.view, s.start, s.at)).toEqual([]);
    }
  });

  it("the window is inclusive at exactly 14 days and closed at 14 days and a millisecond", () => {
    const s = stateOf(buildFixtureTrip());
    const start = present(s.start);
    expect(checksForTripPage(s.open, s.view, start, start - 14 * DAY)).toEqual(s.open);
    expect(checksForTripPage(s.open, { items: [] }, start, start - 14 * DAY - 1)).toEqual([]);
  });

  it("a trip that has started keeps its checks on the trip page", () => {
    const s = stateOf(buildFixtureTrip());
    expect(checksForTripPage(s.open, s.view, present(s.start), present(s.start) + 3 * DAY)).toEqual(s.open);
  });
});

describe("checks the grid already draws", () => {
  const s = stateOf(buildFixtureTrip());
  const grid = present(buildTripGrid(s.view, now, sleepPlan(s.view)));
  const links = gridChecks(s.view, grid, s.open, s.open);

  it("the missing transfer bubble links to its check, which the panel leaves out", () => {
    const missing = grid.travel.flat().filter((t) => t.kind === "missing");
    expect(missing.length).toBeGreaterThan(0);
    for (const m of missing) expect(links.links[m.key]).toMatch(/^[0-9a-f]{16}$/);
    const cityChange = s.open.filter((f) => f.kind === "city_change_no_transport");
    for (const f of cityChange) expect(links.drawn.has(f.anchor)).toBe(true);
    expect(s.open.filter((f) => !links.drawn.has(f.anchor)).map((f) => f.kind)).not.toContain("city_change_no_transport");
  });

  it("a dismissed city change removes its bubble and the day's ring", () => {
    const openWithout = s.open.filter((f) => f.kind !== "city_change_no_transport");
    const hidden = gridChecks(s.view, grid, s.open, openWithout);
    expect(hidden.hidden.size).toBeGreaterThan(0);
    const after = withoutHiddenBubbles(grid, hidden.hidden);
    expect(after.travel.flat().some((t) => t.kind === "missing")).toBe(false);
    const ringBefore = dayStrip(grid).filter((d) => d.needsAttention).length;
    const ringAfter = dayStrip(after).filter((d) => d.needsAttention).length;
    expect(ringAfter).toBeLessThan(ringBefore);
  });
});

describe("a one-way train out of Hong Kong on Dec 12 (WP-120)", () => {
  const HONG_KONG = "Asia/Hong_Kong";
  const train = (from: string, to: string, leaves: string, arrives: string, zone: string, n: number): Item => {
    const base = fixtureItem(buildFixtureTrip(), byFlight("CX562"));
    return { ...base, id: fixtureUuid(4, n), type: "transfer", title: `Train to ${to}`, flight: undefined, location: null, start: fromLocal(leaves, zone), end: fromLocal(arrives, zone), transfer: { mode: "train", fromPlace: { city: from }, toPlace: { city: to } }, private: [], deadlines: [] };
  };
  const oneWay = train("Hong Kong", "Shenzhen", "2026-12-12T10:00", "2026-12-12T11:00", HONG_KONG, 1201);
  const dec10 = train("Shenzhen", "Hong Kong", "2026-12-10T12:30", "2026-12-10T13:30", "Asia/Shanghai", 1001);
  const bubbleLinks = (agg: TripAggregate) => {
    const s = stateOf(agg);
    const grid = present(buildTripGrid(s.view, now, sleepPlan(s.view)));
    const links = gridChecks(s.view, grid, s.open, s.open).links;
    const anchorOf = (sentence: string) => s.open.find((f) => f.sentence === sentence)?.anchor;
    return { links, anchorOf };
  };

  it("the Dec 12 'No way to Hong Kong booked' bubble links to the way-back line, with or without the Dec 10 train", () => {
    const withTrain = bubbleLinks({ ...buildFixtureTrip(), items: [...buildFixtureTrip().items, oneWay, dec10] });
    expect(withTrain.links["gap:2026-12-12:Hong Kong"]).toBe(present(withTrain.anchorOf("Nothing booked to get from Shenzhen to Hong Kong on Dec 13.")));
    const without = bubbleLinks({ ...buildFixtureTrip(), items: [...buildFixtureTrip().items, oneWay] });
    expect(without.links["gap:2026-12-12:Hong Kong"]).toBe(present(without.anchorOf("Nothing booked to get from Shenzhen to Hong Kong on Dec 13.")));
    expect(without.links["gap:2026-12-10:Hong Kong"]).toBe(present(without.anchorOf("Nothing booked to get from Shenzhen to Hong Kong on Dec 10.")));
  });
});

describe("the onward flight leaves from a third city (WP-125)", () => {
  const TOKYO = "Asia/Tokyo";
  const stay = (name: string, city: string, n: number, checkIn: string, checkOut: string, zone: string): Item => {
    const base = fixtureItem(buildFixtureTrip(), (i) => i.type === "stay");
    return { ...base, id: fixtureUuid(4, 7100 + n), title: name, location: { name, city }, stay: { propertyName: name, kind: "hotel" }, start: fromLocal(checkIn, zone), end: fromLocal(checkOut, zone), private: [], deadlines: [] };
  };
  const base = fixtureItem(buildFixtureTrip(), byFlight("CX562"));
  const onward: Item = { ...base, id: fixtureUuid(4, 7201), title: "Flight ZZ801", flight: { ...present(base.flight), flightNumber: "ZZ801", fromAirport: "HKG", toAirport: "NRT" }, start: fromLocal("2026-12-22T23:30", "Asia/Hong_Kong"), end: fromLocal("2026-12-23T04:30", TOKYO), private: [], deadlines: [] };
  const crossing: Item = { ...base, id: fixtureUuid(4, 7202), type: "transfer", title: "Train to Hong Kong", flight: undefined, location: null, start: fromLocal("2026-12-22T13:00", "Asia/Shanghai"), end: fromLocal("2026-12-22T14:00", "Asia/Shanghai"), transfer: { mode: "train", fromPlace: { city: "Shenzhen" }, toPlace: { city: "Hong Kong" } }, private: [], deadlines: [] };
  const trip = (...moves: Item[]): TripAggregate => ({ ...buildFixtureTrip(), items: [stay("Hotel Alpha", "Shenzhen", 1, "2026-12-20T15:00", "2026-12-22T11:00", "Asia/Shanghai"), stay("Hotel Beta", "Tokyo", 2, "2026-12-23T15:00", "2026-12-26T11:00", TOKYO), ...moves] });
  const bubbles = (agg: TripAggregate) => {
    const s = stateOf(agg);
    const grid = present(buildTripGrid(s.view, now, sleepPlan(s.view)));
    const missing = grid.travel.flat().filter((t) => t.kind === "missing");
    return { s, missing, links: gridChecks(s.view, grid, s.open, s.open).links };
  };

  it("the bubble says 'No way to Hong Kong booked' on the line's day and links to the Shenzhen to Hong Kong line", () => {
    const { s, missing, links } = bubbles(trip(onward));
    expect(missing.map((t) => [t.key, t.title])).toEqual([["gap:2026-12-22:Hong Kong", "No way to Hong Kong booked"]]);
    const line = present(s.open.find((f) => f.sentence === "Nothing booked to get from Shenzhen to Hong Kong on Dec 22."));
    expect(links["gap:2026-12-22:Hong Kong"]).toBe(line.anchor);
  });

  it("a train from Shenzhen to Hong Kong before the flight leaves no bubble and no line", () => {
    const { s, missing } = bubbles(trip(crossing, onward));
    expect(missing).toEqual([]);
    expect(s.open.filter((f) => f.kind === "city_change_no_transport")).toEqual([]);
  });
});

describe("a car to Hong Kong that leaves after the Dec 10 check-in (WP-126)", () => {
  const jacob: Requester = { kind: "member", userId: USERS.jacob.id, homeZone: USERS.jacob.homeZone };
  const car = (leaves: string, arrives: string, change: Partial<Item> = {}): Item => {
    const base = fixtureItem(buildFixtureTrip(), byFlight("CX562"));
    return {
      ...base,
      id: fixtureUuid(4, 1261),
      type: "transfer",
      title: "Car to Hong Kong",
      flight: undefined,
      location: null,
      start: fromLocal(`2026-12-10T${leaves}`, "Asia/Shanghai"),
      end: fromLocal(`2026-12-10T${arrives}`, "Asia/Hong_Kong"),
      transfer: { mode: "car", fromPlace: { city: "Shenzhen" }, toPlace: { city: "Hong Kong" } },
      travelerIds: [TRAVELERS.kenny, TRAVELERS.jacob],
      booked: true,
      status: "confirmed",
      private: [],
      deadlines: [],
      ...change,
    };
  };
  const withCar = (item: Item): TripAggregate => ({ ...buildFixtureTrip(), items: [...buildFixtureTrip().items, item] });
  const screen = (agg: TripAggregate, requester: Requester) => {
    const mine = personalView(projectTrip(agg, requester)).mine;
    const open: OpenCheck[] = byImportance(allFindings(mine, { nowMs: FIXTURE_TODAY_MS })).map((f) => ({ ...f, anchor: anchorOf(mine.trip.id, f.key) }));
    const grid = present(buildTripGrid(mine, now, sleepPlan(mine)));
    const shown = withoutHiddenBubbles(grid, gridChecks(mine, grid, open, open).hidden);
    return {
      bubbles: shown.travel.flat().filter((t) => t.kind === "missing").map((t) => t.key),
      lines: open.filter((f) => f.kind === "city_change_no_transport").map((f) => f.sentence),
    };
  };
  const both = { bubbles: ["gap:2026-12-06:Shenzhen", "gap:2026-12-10:Hong Kong"], lines: ["Nothing booked to get from Hong Kong to Shenzhen on Dec 6.", "Nothing booked to get from Shenzhen to Hong Kong on Dec 10."] };
  const dec6Only = { bubbles: ["gap:2026-12-06:Shenzhen"], lines: ["Nothing booked to get from Hong Kong to Shenzhen on Dec 6."] };

  it("without it, both travellers see the Dec 10 line and its bubble", () => {
    for (const r of [kenny, jacob]) expect(screen(buildFixtureTrip(), r)).toEqual(both);
  });

  it("4:00pm to 5:30pm after the 2:00pm check-in clears the line and the bubble, and adds no bubble back to Shenzhen", () => {
    for (const r of [kenny, jacob]) expect(screen(withCar(car("16:00", "17:30")), r)).toEqual(dec6Only);
  });

  it("11:00am to 12:30pm still clears both", () => {
    for (const r of [kenny, jacob]) expect(screen(withCar(car("11:00", "12:30")), r)).toEqual(dec6Only);
  });

  it("booked for Kenny only, it clears Jacob's line and bubble too", () => {
    const agg = withCar(car("16:00", "17:30", { travelerIds: [TRAVELERS.kenny] }));
    expect(screen(agg, kenny)).toEqual(dec6Only);
    expect(screen(agg, jacob)).toEqual(dec6Only);
  });

  it("not booked and for Kenny only, it clears Kenny's but leaves Jacob's line and bubble", () => {
    const agg = withCar(car("16:00", "17:30", { travelerIds: [TRAVELERS.kenny], booked: false }));
    expect(screen(agg, kenny)).toEqual(dec6Only);
    expect(screen(agg, jacob)).toEqual(both);
  });

  it("hidden from Jacob, it counts as no move for him, line and bubble alike", () => {
    const agg = withCar(car("16:00", "17:30", { visibility: "only_me", visibleToUserIds: [], createdBy: USERS.kenny.id }));
    expect(screen(agg, kenny)).toEqual(dec6Only);
    expect(screen(agg, jacob)).toEqual(both);
  });
});

describe("each stay-to-stay bubble links to its own line (WP-129)", () => {
  const LISBON = "Europe/Lisbon";
  const MADRID = "Europe/Madrid";
  const stay = (name: string, city: string, n: number, checkIn: string, checkOut: string, zone: string): Item => {
    const base = fixtureItem(buildFixtureTrip(), (i) => i.type === "stay");
    return { ...base, id: fixtureUuid(4, 12900 + n), title: name, location: { name, city }, stay: { propertyName: name, kind: "hotel" }, start: fromLocal(checkIn, zone), end: fromLocal(checkOut, zone), private: [], deadlines: [] };
  };
  const train = (from: string, to: string, n: number, leaves: string, arrives: string, zone: string): Item => {
    const base = fixtureItem(buildFixtureTrip(), byFlight("CX562"));
    return { ...base, id: fixtureUuid(4, 12950 + n), type: "transfer", title: `Train to ${to}`, flight: undefined, location: null, start: fromLocal(leaves, zone), end: fromLocal(arrives, zone), transfer: { mode: "train", fromPlace: { city: from }, toPlace: { city: to } }, private: [], deadlines: [] };
  };
  const tripLeavingPorto = (checkOut: string): TripAggregate => ({
    ...buildFixtureTrip(),
    items: [
      stay("Hotel Alpha", "Porto", 1, "2026-12-20T15:00", checkOut, LISBON),
      stay("Hotel Beta", "Lisbon", 2, "2026-12-24T15:00", "2026-12-26T11:00", LISBON),
      train("Lisbon", "Faro", 1, "2026-12-24T18:00", "2026-12-24T21:00", LISBON),
      train("Lisbon", "Madrid", 2, "2026-12-25T09:00", "2026-12-25T18:00", LISBON),
      stay("Hotel Gamma", "Madrid", 3, "2026-12-25T20:00", "2026-12-27T11:00", MADRID),
    ],
  });
  const INTO_LISBON = "Nothing booked to get from Porto to Lisbon on Dec 24.";
  const WAY_BACK = "Nothing booked to get from Faro to Lisbon on Dec 25.";
  const screen = (dismissed: string[] = [], trip = tripLeavingPorto("2026-12-22T11:00")) => {
    const mine = personalView(projectTrip(trip, kenny)).mine;
    const every: OpenCheck[] = allFindings(mine, { nowMs: FIXTURE_TODAY_MS }).map((f) => ({ ...f, anchor: anchorOf(mine.trip.id, f.key) }));
    const open = every.filter((f) => !dismissed.includes(f.sentence));
    const grid = present(buildTripGrid(mine, now, sleepPlan(mine)));
    const checks = gridChecks(mine, grid, every, open);
    const lineAnchor = (sentence: string) => present(every.find((f) => f.sentence === sentence)).anchor;
    const shown = withoutHiddenBubbles(grid, checks.hidden).travel.flat().filter((t) => t.kind === "missing");
    return { checks, lineAnchor, bubbles: shown.map((t) => [t.key, t.title]), lines: every.filter((f) => f.kind === "city_change_no_transport").map((f) => f.sentence) };
  };

  it("two lines into Lisbon, the second due on the day the first is, each link from their own bubble", () => {
    const { checks, lineAnchor: line, bubbles, lines } = screen();
    expect(lines).toEqual([INTO_LISBON, WAY_BACK]);
    expect(bubbles).toEqual([
      ["gap:2026-12-22:Lisbon", "No way to Lisbon booked"],
      ["gap:2026-12-24:Lisbon", "No way to Lisbon booked"],
    ]);
    expect(checks.links).toEqual({ "gap:2026-12-22:Lisbon": line(INTO_LISBON), "gap:2026-12-24:Lisbon": line(WAY_BACK) });
    expect(checks.drawn).toEqual(new Set([line(INTO_LISBON), line(WAY_BACK)]));
  });

  it("dismissing one line hides only its own bubble", () => {
    const first = screen([INTO_LISBON]);
    expect(first.bubbles.map(([key]) => key)).toEqual(["gap:2026-12-24:Lisbon"]);
    expect(first.checks.links).toEqual({ "gap:2026-12-24:Lisbon": first.lineAnchor(WAY_BACK) });
    const second = screen([WAY_BACK]);
    expect(second.bubbles.map(([key]) => key)).toEqual(["gap:2026-12-22:Lisbon"]);
    expect(second.checks.links).toEqual({ "gap:2026-12-22:Lisbon": second.lineAnchor(INTO_LISBON) });
  });

  it("two lines into Lisbon on one day share one bubble: it links to the first open one, and goes only when both are dismissed", () => {
    const sameDay = tripLeavingPorto("2026-12-24T11:00");
    const both = screen([], sameDay);
    expect(both.lines).toEqual([INTO_LISBON, WAY_BACK]);
    expect(both.bubbles).toEqual([["gap:2026-12-24:Lisbon", "No way to Lisbon booked"]]);
    expect(both.checks.links).toEqual({ "gap:2026-12-24:Lisbon": both.lineAnchor(INTO_LISBON) });
    expect(both.checks.drawn).toEqual(new Set([both.lineAnchor(INTO_LISBON)]));
    const first = screen([INTO_LISBON], sameDay);
    expect(first.bubbles.map(([key]) => key)).toEqual(["gap:2026-12-24:Lisbon"]);
    expect(first.checks.links).toEqual({ "gap:2026-12-24:Lisbon": first.lineAnchor(WAY_BACK) });
    expect(first.checks.drawn).toEqual(new Set([first.lineAnchor(WAY_BACK)]));
    const second = screen([WAY_BACK], sameDay);
    expect(second.bubbles.map(([key]) => key)).toEqual(["gap:2026-12-24:Lisbon"]);
    expect(second.checks.links).toEqual({ "gap:2026-12-24:Lisbon": second.lineAnchor(INTO_LISBON) });
    const neither = screen([INTO_LISBON, WAY_BACK], sameDay);
    expect(neither.bubbles).toEqual([]);
    expect(neither.checks.links).toEqual({});
    expect(neither.checks.hidden).toEqual(new Set(["gap:2026-12-24:Lisbon"]));
  });

  it("every stay-to-stay bubble links to a line with an identity it carries, for every perspective", () => {
    let linked = 0;
    fc.assert(
      fc.property(shapedTripArb, fc.constantFrom(...VIEWERS), (generated, viewer) => {
        const noMoves = { ...generated, items: generated.items.filter((i) => i.type !== "flight" && i.type !== "transfer") };
        for (const mine of [generated, noMoves].flatMap((agg) => [...perspectives(projectTrip(agg, viewer))])) {
          const open: OpenCheck[] = cityChangeNoTransport(mine).map((f) => ({ ...f, anchor: anchorOf(mine.trip.id, f.key) }));
          const grid = buildTripGrid(mine, now, sleepPlan(mine));
          if (!grid) continue;
          const { links } = gridChecks(mine, grid, open, open);
          for (const bubble of grid.travel.flat().filter((t) => t.changes)) {
            const line = present(open.find((f) => f.anchor === links[bubble.key]), bubble.key);
            expect(bubble.changes).toContain(present(line.leg).change);
            linked += 1;
          }
        }
      }),
      fcParams(200),
    );
    expect(linked, "no generated case had a stay-to-stay bubble").toBeGreaterThan(0);
  }, 30_000);
});

describe("the one phone alert", () => {
  const s = stateOf(buildFixtureTrip());
  const lines = withDone(buildDeadlineLines(s.view, now), new Set());
  const soon = lines.filter((l) => !l.passed && l.warning);

  it("deadlines within 3 days come first, with the right count of the rest", () => {
    expect(soon.length).toBeGreaterThan(0);
    const alert = present(phoneAlert({ deadlines: lines, pending: 1 }, s.open));
    expect(alert.kind).toBe("deadline");
    expect(alert.sentence).toBe(soon[0].sentence);
    expect(alert.more).toBe(soon.length - 1 + s.open.length + 1);
  });

  it("with no deadline soon the inbox comes next, then a check, never counting a dismissed one", () => {
    const later = lines.map((l) => ({ ...l, warning: false }));
    expect(phoneAlert({ deadlines: later, pending: 2 }, s.open)).toMatchObject({ kind: "inbox", more: s.open.length });
    expect(phoneAlert({ deadlines: later, pending: 0 }, s.open)).toMatchObject({ kind: "check", sentence: s.open[0].sentence, more: s.open.length - 1 });
    expect(phoneAlert({ deadlines: later, pending: 0 }, s.open.slice(1))).toMatchObject({ more: s.open.length - 2 });
    expect(phoneAlert({ deadlines: later, pending: 0 }, [])).toBeNull();
  });

  it("a deadline marked done never leads the alert or counts in it", () => {
    const marked = withDone(buildDeadlineLines(s.view, now), new Set(soon.map((l) => l.id)));
    expect(phoneAlert({ deadlines: marked, pending: 1 }, s.open)).toMatchObject({ kind: "inbox" });
  });

  it("when only the inbox remains behind a deadline, the link goes to the inbox", () => {
    const one = lines.filter((l) => l.id === soon[0].id);
    expect(phoneAlert({ deadlines: one, pending: 1 }, [])).toMatchObject({ kind: "deadline", more: 1, moreIsInboxOnly: true });
  });
});
