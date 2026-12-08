import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { fcParams, instantMsArb, oracleFor, scenario } from "@/testing/arbitraries";
import { shapedTripArb, VIEWERS } from "@/testing/trip-shapes";
import { present } from "@/testing/present";
import { buildFixtureTrip, FIXTURE_TODAY_MS, USERS } from "@/fixtures/december-trip";
import { DateTime } from "../time/luxon";
import { formatShortDate, instantMs, localDateKey, toLocal } from "../time/format";
import { cityAfter, cityBefore, isMove, itemCity, moveEnds } from "../time/days";
import { differentCities, sameCity } from "../time/places";
import { projectTrip, type VisibleItem } from "../visibility/project";
import type { Item, Requester, TripAggregate } from "../types";
import { perspectives, personalView, wholeTripView, type PersonalTripView } from "../people/personal";
import { buildTripGrid, edgeGaps, leavesLastStayMs, stayChangeGaps } from "../timeline/trip-grid";
import { sleepPlan } from "../timeline/sleep-plan";
import { cityStays } from "./move-between";
import { CHECK_KINDS, cityChangeNoTransport, FLIGHT_EXIT_MS, liveFindings, runChecks, type CheckKind, type Finding } from "./checks";

const OWNER: Requester = { kind: "member", userId: USERS.kenny.id, homeZone: USERS.kenny.homeZone };
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

const doneMs = (i: Pick<VisibleItem, "type" | "end">) => instantMs(i.end) + (i.type === "flight" ? FLIGHT_EXIT_MS : 0);
const checkInDayEnds = (stay: VisibleItem) => DateTime.fromISO(localDateKey(stay.start), { zone: stay.start.zone }).plus({ days: 1 }).toMillis();

type Moments = ((named: VisibleItem[]) => number[]) | "about the records";

const MOMENTS: Record<CheckKind, Moments> = {
  late_arrival: (named) => named.map((i) => (i.type === "stay" ? checkInDayEnds(i) : doneMs(i))),
  tight_connection: (named) => named.map((i) => instantMs(i.start)),
  risky_connection: (named) => named.map((i) => instantMs(i.start)),
  airport_switch: (named) => named.map((i) => instantMs(i.start)),
  no_base_gap: (named) => named.map((i) => instantMs(i.start)),
  plan_outside_places: (named) => named.map((i) => instantMs(i.end)),
  wrong_time: (named) => named.map((i) => instantMs(i.end)),
  busy_overlap: (named) => named.map((i) => instantMs(i.end)),
  overlapping_stays: "about the records",
  likely_duplicate_stay: "about the records",
  stay_after_leaving: "about the records",
  nowhere_to_sleep: "about the records",
  city_change_no_transport: "about the records",
  records_disagree: "about the records",
  unsure_place: "about the records",
  stay_city_unknown: "about the records",
};

function aboutThePast(view: ReturnType<typeof projectTrip>, nowMs: number): Finding[] {
  const items = new Map(view.items.map((i) => [i.id, i]));
  return runChecks(view, { nowMs }).filter((f) => {
    const moments = MOMENTS[f.kind];
    if (moments === "about the records") return false;
    const named = f.itemIds.flatMap((id) => items.get(id) ?? []);
    return named.length > 0 && moments(named).every((ms) => ms <= nowMs);
  });
}

const lateFor = (agg: TripAggregate, stayId: string) => runChecks(projectTrip(agg, OWNER), { nowMs: FIXTURE_TODAY_MS }).filter((f) => f.kind === "late_arrival" && f.itemIds.includes(stayId)).length;

const withItem = (agg: TripAggregate, id: string, change: (item: Item) => Item): TripAggregate => ({ ...agg, items: agg.items.map((i) => (i.id === id ? change(i) : i)) });
const shifted = (t: Item["start"], ms: number): Item["start"] => ({ ...t, at: new Date(Date.parse(t.at) + ms).toISOString() });
const cutoffMs = (stay: Item) => DateTime.fromISO(`${localDateKey(stay.start)}T${stay.stay?.lateArrivalCutoff}`, { zone: stay.start.zone }).toMillis();
const onCheckInDay = (stay: Item, ms: number) => DateTime.fromMillis(ms, { zone: stay.start.zone }).toISODate() === localDateKey(stay.start);

const withCutoffStay = fc.tuple(shapedTripArb, fc.nat()).filter(([agg]) => agg.items.some((i) => i.type === "stay" && i.stay?.lateArrivalCutoff));
const pickCutoffStay = (agg: TripAggregate, n: number): Item => {
  const stays = agg.items.filter((i) => i.type === "stay" && i.stay?.lateArrivalCutoff);
  return present(stays[n % stays.length]);
};

describe("warnings make sense (WP-98)", () => {
  it("every check kind says what moment it is about, or that it is about the records", () => {
    for (const kind of CHECK_KINDS) expect(MOMENTS[kind], kind).toBeDefined();
  });

  it("no warning refers only to moments before now, on generated trips and several nows", () => {
    fc.assert(
      fc.property(shapedTripArb, fc.constantFrom(...VIEWERS), fc.array(instantMsArb, { minLength: 1, maxLength: 4 }), (agg, viewer, nows) => {
        const view = projectTrip(agg, viewer);
        for (const now of nows) expect(aboutThePast(view, now).map((f) => f.kind)).toEqual([]);
      }),
      fcParams(100),
    );
    fc.assert(
      fc.property(scenario, fc.array(instantMsArb, { minLength: 1, maxLength: 4 }), ({ agg, requester }, nows) => {
        if (!oracleFor(agg, requester).allowed) return;
        const view = projectTrip(agg, requester);
        for (const now of nows) expect(aboutThePast(view, now).map((f) => f.kind)).toEqual([]);
      }),
      fcParams(100),
    );
  });

  it("no warning on the December trip refers only to moments before now, hour by hour through the trip", () => {
    const view = projectTrip(buildFixtureTrip(), OWNER);
    const start = Date.parse("2026-11-30T00:00:00Z");
    for (let now = start; now < Date.parse("2026-12-17T00:00:00Z"); now += 3 * 60 * MINUTE) expect(aboutThePast(view, now).map((f) => f.kind), new Date(now).toISOString()).toEqual([]);
  });

  it("a dismissal hides only its own warning and brings back everything held under it alone (WP-99)", () => {
    const dismissals = (view: ReturnType<typeof projectTrip>, nowMs: number): Finding[] => {
      const shown = runChecks(view, { nowMs });
      const shownKeys = new Set(shown.map((s) => s.key));
      const live = liveFindings(wholeTripView(view), { nowMs });
      expect(shown.filter((s) => s.coveredBy?.some((k) => shownKeys.has(k))).map((s) => s.kind), "held under an open warning but shown").toEqual([]);
      const revealed: Finding[] = [];
      for (const f of shown) {
        const after = runChecks(view, { nowMs, dismissedKeys: new Set([f.key]) });
        const keys = new Set(after.map((a) => a.key));
        expect(keys.has(f.key), f.kind).toBe(false);
        expect(shown.filter((s) => s.key !== f.key && !keys.has(s.key)).map((s) => s.kind), `dismissing ${f.kind} hid another warning`).toEqual([]);
        const open = new Set(live.filter((g) => g.key !== f.key).map((g) => g.key));
        const heldOnlyByF = live.filter((g) => g.key !== f.key && g.coveredBy?.includes(f.key) && g.coveredBy.every((k) => k === f.key || !open.has(k)));
        expect(heldOnlyByF.filter((g) => !keys.has(g.key)).map((g) => g.kind), `dismissing ${f.kind} left what it held hidden`).toEqual([]);
        expect(after.filter((a) => !shownKeys.has(a.key) && !a.coveredBy?.includes(f.key)).map((a) => a.kind), `dismissing ${f.kind} brought back something it did not hold`).toEqual([]);
        revealed.push(...after.filter((a) => !shownKeys.has(a.key)));
      }
      return revealed;
    };
    fc.assert(
      fc.property(shapedTripArb, fc.constantFrom(...VIEWERS), instantMsArb, (agg, viewer, now) => {
        dismissals(projectTrip(agg, viewer), now);
      }),
      fcParams(60),
    );
    const december = dismissals(projectTrip(buildFixtureTrip(), OWNER), FIXTURE_TODAY_MS);
    expect(december.map((f) => f.sentence)).toEqual(["Probably 3 hours with no room on Sun Dec 6: check-out at 11:00am, check-in from 2:00pm."]);
  });

  describe("metamorphic: city change (WP-116)", () => {
    const cityChangeKeys = (agg: TripAggregate, viewer: Requester) =>
      runChecks(projectTrip(agg, viewer), { nowMs: FIXTURE_TODAY_MS })
        .filter((f) => f.kind === "city_change_no_transport")
        .map((f) => f.key);
    const isMoveItem = (i: Pick<Item, "type">) => i.type === "flight" || i.type === "transfer";
    const roundTrips = fc.record({
      generated: shapedTripArb,
      viewer: fc.constantFrom(...VIEWERS),
      pick: fc.nat(),
      goesTo: fc.constantFrom("elsewhere", "an unreadable place", "an unreadable place", "next stay's city", "previous stay's city", "next stay's city, back to somewhere unreadable"),
      withoutMoves: fc.boolean(),
    });

    it("a round trip out of a stay's city and back during the stay changes no city change, to anywhere, somewhere unreadable or a neighbouring stay's city, and back from there to somewhere unreadable", () => {
      fc.assert(
        fc.property(roundTrips, ({ generated, viewer, pick, goesTo, withoutMoves }) => {
          const unreadable = goesTo === "an unreadable place";
          const backUnreadable = goesTo === "next stay's city, back to somewhere unreadable";
          const agg = withoutMoves && !unreadable ? { ...generated, items: generated.items.filter((i) => !isMoveItem(i)) } : generated;
          const visible = projectTrip(agg, viewer).items;
          const stays = visible.filter((i) => i.type === "stay" && itemCity(i) !== null).sort((a, b) => instantMs(a.start) - instantMs(b.start));
          const moves = visible.filter(isMoveItem);
          const dayAfterCheckIn = (s: Pick<VisibleItem, "start">) => DateTime.fromISO(localDateKey(s.start), { zone: s.start.zone }).plus({ days: 1 });
          const baseMs = (s: Pick<VisibleItem, "start">) => (unreadable || backUnreadable ? dayAfterCheckIn(s).set({ hour: 11 }).toMillis() : instantMs(s.start));
          const quiet = (s: VisibleItem) => {
            const [from, to] = [baseMs(s) + HOUR, baseMs(s) + 3.5 * HOUR];
            const city = itemCity(s);
            const awayFromMovingDays = !(unreadable || backUnreadable) || localDateKey(s.end) > dayAfterCheckIn(s).toISODate();
            return (
              awayFromMovingDays &&
              instantMs(s.end) - instantMs(s.start) > 4 * HOUR &&
              moves.every((m) => !sameCity(cityAfter(m), city) || instantMs(m.end) <= from) &&
              moves.every((m) => !sameCity(cityBefore(m), city) || instantMs(m.start) >= to)
            );
          };
          const neighbourOf = (s: VisibleItem) => {
            const at = stays.indexOf(s);
            const side = goesTo === "previous stay's city" ? [...stays.slice(0, at)].reverse() : stays.slice(at + 1);
            if (unreadable) return side.some((t) => differentCities(itemCity(t), itemCity(s))) ? "Kowloon" : undefined;
            return goesTo === "elsewhere" ? "Guangzhou" : side.map((t) => itemCity(t)).find((c) => differentCities(c, itemCity(s)));
          };
          const candidates = stays.filter((s) => quiet(s) && neighbourOf(s) !== undefined);
          fc.pre(candidates.length > 0);
          const visibleStay = present(candidates[pick % candidates.length]);
          const city = present(itemCity(visibleStay));
          const destination = present(neighbourOf(visibleStay));
          const stay = present(agg.items.find((i) => i.id === visibleStay.id));
          const time = (hours: number) => ({ at: new Date(baseMs(stay) + hours * HOUR).toISOString(), zone: stay.start.zone });
          const leg = (id: number, from: string, to: string, leaves: number): Item => ({
            ...stay,
            id: `00000000-0000-4000-8400-00000000${id}`,
            type: "transfer",
            title: `Train to ${to}`,
            start: time(leaves),
            end: time(leaves + 1),
            stay: undefined,
            location: null,
            transfer: { mode: "train", fromPlace: { city: from }, toPlace: { city: to } },
            deadlines: [],
            private: [],
          });
          const roundTrip = { ...agg, items: [...agg.items, leg(9901, city, destination, 1), leg(9902, destination, backUnreadable ? "Lo Wu" : city, 2.5)] };
          expect(cityChangeKeys(roundTrip, viewer)).toEqual(cityChangeKeys(agg, viewer));
        }),
        fcParams(120),
      );
    }, 20_000);

    it("a one-way move out of a stay's city never makes the line name that stay's covered change; it names the way back (WP-120)", () => {
      const lineFrom = (agg: TripAggregate, viewer: Requester, stayId: string) =>
        runChecks(projectTrip(agg, viewer), { nowMs: FIXTURE_TODAY_MS }).find((f) => f.kind === "city_change_no_transport" && f.itemIds[0] === stayId)?.sentence;
      let named = 0;
      fc.assert(
        fc.property(shapedTripArb, fc.constantFrom(...VIEWERS), fc.nat(), (agg, viewer, pick) => {
          const stays = projectTrip(agg, viewer).items.filter((i) => i.type === "stay" && itemCity(i) !== null && instantMs(i.end) - instantMs(i.start) > 4 * HOUR);
          const covered = stays.filter((s) => lineFrom(agg, viewer, s.id) === undefined);
          fc.pre(covered.length > 0);
          const visibleStay = covered[pick % covered.length];
          const city = present(itemCity(visibleStay));
          const stay = present(agg.items.find((i) => i.id === visibleStay.id));
          const time = (ms: number) => ({ at: new Date(instantMs(stay.start) + ms).toISOString(), zone: stay.start.zone });
          const away: Item = {
            ...stay,
            id: "00000000-0000-4000-8400-000000009903",
            type: "transfer",
            title: "Train to Guangzhou",
            start: time(HOUR + 17 * MINUTE),
            end: time(2 * HOUR + 17 * MINUTE),
            stay: undefined,
            location: null,
            transfer: { mode: "train", fromPlace: { city }, toPlace: { city: "Guangzhou" } },
            deadlines: [],
            private: [],
          };
          const line = lineFrom({ ...agg, items: [...agg.items, away] }, viewer, stay.id);
          if (line === undefined) return;
          named += 1;
          expect(line.startsWith(`Nothing booked to get from Guangzhou to ${city} on `), line).toBe(true);
        }),
        fcParams(120),
      );
      expect(named, "no generated case named a line").toBeGreaterThan(0);
    }, 20_000);

    it("with the stays' change covered by your own move, a one-way move out first always names the way back, dated by that onward move (WP-120)", () => {
      const memberViewers = VIEWERS.filter((v) => v.kind === "member");
      fc.assert(
        fc.property(shapedTripArb, fc.constantFrom(...memberViewers), fc.nat(), (generated, viewer, pick) => {
          const agg = { ...generated, items: generated.items.filter((i) => !isMoveItem(i)) };
          const view = projectTrip(agg, viewer);
          fc.pre(view.permissions.canSeeDeadlines);
          const stays = view.items.filter((i) => i.type === "stay" && itemCity(i) !== null).sort((a, b) => instantMs(a.start) - instantMs(b.start));
          const pairs = stays.slice(1).map((next, at) => [stays[at], next] as const);
          const candidates = pairs.filter(([a, b]) => differentCities(itemCity(a), itemCity(b)) && instantMs(b.start) - instantMs(a.start) > 5 * HOUR);
          fc.pre(candidates.length > 0);
          const [first, second] = candidates[pick % candidates.length];
          const [city, nextCity] = [present(itemCity(first)), present(itemCity(second))];
          const stay = present(agg.items.find((i) => i.id === first.id));
          const leg = (id: number, from: string, to: string, start: Item["start"], end: Item["end"]): Item => ({
            ...stay,
            id: `00000000-0000-4000-8400-00000000${id}`,
            type: "transfer",
            title: `Train to ${to}`,
            start,
            end,
            stay: undefined,
            location: null,
            transfer: { mode: "train", fromPlace: { city: from }, toPlace: { city: to } },
            deadlines: [],
            private: [],
          });
          const at = (base: Item["start"], ms: number, zone: string) => ({ at: new Date(instantMs(base) + ms).toISOString(), zone });
          const onward = leg(9904, city, nextCity, at(second.start, -90 * MINUTE, first.start.zone), at(second.start, -30 * MINUTE, second.start.zone));
          const away = leg(9905, city, "Guangzhou", at(first.start, HOUR + 17 * MINUTE, first.start.zone), at(first.start, 2 * HOUR + 17 * MINUTE, first.start.zone));
          const lineFor = (items: Item[]) =>
            runChecks(projectTrip({ ...agg, items: [...agg.items, ...items] }, viewer), { nowMs: FIXTURE_TODAY_MS }).find((f) => f.kind === "city_change_no_transport" && f.itemIds[0] === first.id && f.itemIds[1] === second.id);
          expect(lineFor([onward])).toBeUndefined();
          const wayBack = present(lineFor([onward, away]));
          expect(wayBack.sentence).toBe(`Nothing booked to get from Guangzhou to ${city} on ${formatShortDate(toLocal(onward.start))}.`);
          expect(wayBack.leg).toEqual({ to: city, dayKey: localDateKey(onward.start), change: [first.id, second.id, away.id].join(" ") });
        }),
        fcParams(120),
      );
    }, 20_000);
  });

  describe("the named leg (WP-125)", () => {
    const isMoveItem = (i: Pick<Item, "type">) => i.type === "flight" || i.type === "transfer";
    const PREFIX = "Nothing booked to get from ";
    const legStart = (f: Finding) => f.sentence.slice(PREFIX.length, f.sentence.indexOf(` to ${present(f.leg).to} on `));

    it("a line starts at the first stay's city and ends at the second's, or at the start city of a visible move into it, unless it is the way back", () => {
      let thirdCity = 0;
      fc.assert(
        fc.property(shapedTripArb, fc.constantFrom(...VIEWERS), fc.nat(), fc.boolean(), (generated, viewer, pick, stripped) => {
          const stays = cityStays(projectTrip(generated, viewer).items).slice(1);
          fc.pre(stays.length > 0);
          const target = present(stays[pick % stays.length]);
          const city = present(itemCity(target));
          const stay = present(generated.items.find((i) => i.id === target.id));
          const at = (ms: number) => ({ at: new Date(instantMs(stay.start) + ms).toISOString(), zone: stay.start.zone });
          const onward: Item = {
            ...stay,
            id: "00000000-0000-4000-8400-000000009906",
            type: "transfer",
            title: `Train to ${city}`,
            start: at(-150 * MINUTE),
            end: at(-30 * MINUTE),
            stay: undefined,
            location: null,
            transfer: { mode: "train", fromPlace: { city: "Guangzhou" }, toPlace: { city } },
            deadlines: [],
            private: [],
          };
          const intoTarget = (i: Item) => isMoveItem(i) && instantMs(i.end) <= instantMs(stay.end) && instantMs(i.start) >= instantMs(stay.start) - 72 * HOUR;
          const kept = stripped ? generated.items.filter((i) => !intoTarget(i)) : generated.items;
          const agg = { ...generated, items: [...kept, onward] };
          for (const mine of perspectives(projectTrip(agg, viewer))) {
            const moves = [...mine.items, ...mine.notYours].filter(isMove);
            for (const line of cityChangeNoTransport(mine)) {
              const [prev, next] = line.itemIds.map((id) => present(mine.items.find((i) => i.id === id)));
              const [a, b, to] = [itemCity(prev), itemCity(next), present(line.leg).to];
              if (sameCity(to, a)) continue;
              expect(legStart(line), line.sentence).toBe(a);
              const named = sameCity(to, b) || moves.some((m) => sameCity(moveEnds(m).to, b) && sameCity(moveEnds(m).from, to));
              expect(named, line.sentence).toBe(true);
              if (to === "Guangzhou") thirdCity += 1;
            }
          }
        }),
        fcParams(120),
      );
      expect(thirdCity, "no generated case named a third city").toBeGreaterThan(0);
    }, 30_000);
  });

  describe("the grid follows the city change check (WP-126)", () => {
    const isMoveItem = (i: Pick<Item, "type">) => i.type === "flight" || i.type === "transfer";
    const bubblesOf = (mine: PersonalTripView) => {
      const grid = buildTripGrid(mine, FIXTURE_TODAY_MS, sleepPlan(mine));
      return grid ? grid.travel.flat().filter((t) => t.kind === "missing").map((t) => t.key) : [];
    };
    const directLegs = (mine: Pick<PersonalTripView, "items">) => {
      const stays = cityStays(mine.items);
      return stays.slice(1).flatMap((next, at) => {
        const prev = present(stays[at]);
        return mine.items.filter((m) => isMove(m) && sameCity(moveEnds(m).from, itemCity(prev)) && sameCity(moveEnds(m).to, itemCity(next))).map((move) => ({ prev, next, move }));
      });
    };
    const intoFirstStay = (mine: Pick<PersonalTripView, "items">) => {
      const next = cityStays(mine.items)[0];
      if (!next) return [];
      return mine.items.filter((m) => isMove(m) && differentCities(moveEnds(m).from, itemCity(next)) && sameCity(moveEnds(m).to, itemCity(next))).map((move) => ({ next, move }));
    };
    const movedApart = (items: Item[], by: ReadonlyMap<string, number>) =>
      [...by].reduce((now, [id, ms]) => {
        const startMs = now.flatMap((i) => (i.id === id ? [instantMs(i.start) + ms] : []))[0];
        const taken = now.some((o) => o.id !== id && isMoveItem(o) && instantMs(o.start) === startMs);
        return taken ? now : now.map((i) => (i.id === id ? { ...i, start: shifted(i.start, ms), end: shifted(i.end, ms) } : i));
      }, items);
    const outOfLastStay = (mine: Pick<PersonalTripView, "items">) => {
      const last = cityStays(mine.items).at(-1);
      if (!last) return [];
      return mine.items.filter((m) => isMove(m) && sameCity(moveEnds(m).from, itemCity(last)) && differentCities(moveEnds(m).to, itemCity(last))).map((move) => ({ last, move }));
    };

    it("its stay-to-stay bubbles are the city change lines, and its walk bubbles never read a move between the first stay and leaving the last, for every perspective", () => {
      let paired = 0;
      let afterCheckIn = 0;
      let lateIntoFirst = 0;
      let ties = 0;
      let lateOutOfLast = 0;
      let lastTies = 0;
      fc.assert(
        fc.property(shapedTripArb, fc.constantFrom(...VIEWERS), fc.constantFrom(false, false, true), fc.nat(), (shaped, viewer, all, keep) => {
          const shapedView = projectTrip(shaped, viewer);
          const lateBy = new Map(
            [
              ...directLegs(shapedView).map((leg, at) => ({ ...leg, after: HOUR, picked: (at + keep) % 2 === 0 })),
              ...intoFirstStay(shapedView).map((leg) => ({ ...leg, after: keep % 3 === 0 ? 0 : HOUR, picked: keep % 3 !== 2 })),
            ].flatMap(({ next, move, after, picked }) => {
              const shift = instantMs(next.start) + after - instantMs(move.start);
              return picked && shift > 0 && instantMs(move.end) + shift <= instantMs(next.end) ? [[move.id, shift] as const] : [];
            }),
          );
          const opened = { ...shaped, items: movedApart(shaped.items, lateBy) };
          const outOf = Math.floor(keep / 3) % 3;
          const leaving = outOfLastStay(projectTrip(opened, viewer));
          const leaveBy = new Map(
            leaving.flatMap(({ last, move }, at) => {
              const atMs = outOf === 0 ? instantMs(last.start) : instantMs(last.end) + HOUR;
              return outOf !== 2 && at === keep % leaving.length && atMs !== instantMs(move.start) ? [[move.id, atMs - instantMs(move.start)] as const] : [];
            }),
          );
          const generated = { ...opened, items: movedApart(opened.items, leaveBy) };
          const moves = generated.items.filter(isMoveItem);
          const dropped = moves[keep % Math.max(1, moves.length)];
          const agg = all ? generated : { ...generated, items: generated.items.filter((i) => i !== dropped) };
          for (const mine of perspectives(projectTrip(agg, viewer))) {
            const changes = stayChangeGaps(mine);
            const lines = cityChangeNoTransport(mine);
            expect(changes.map((g) => g.to)).toEqual(lines.map((f) => f.leg?.to));
            expect(changes.map((g) => g.change), "a stay-to-stay bubble carries the identity of its line").toEqual(lines.map((f) => f.leg?.change));
            changes.forEach((g, at) => {
              const line = present(lines[at]);
              expect(line.sentence.startsWith(`Nothing booked to get from ${g.from} to ${g.to} on `), line.sentence).toBe(true);
              expect(g.dayKey <= present(line.leg).dayKey, `${g.dayKey} after ${line.sentence}`).toBe(true);
            });
            paired += changes.length;
            afterCheckIn += directLegs(mine).filter(({ next, move }) => instantMs(move.start) >= instantMs(next.start) && instantMs(move.end) <= instantMs(next.end)).length;
            const stays = cityStays(mine.items);
            const last = stays.at(-1);
            const edges = edgeGaps(mine);
            if (last) {
              const first = present(stays[0]);
              const [firstMs, leavesMs] = [instantMs(first.start), leavesLastStayMs(mine.items, last)];
              const inside = (i: VisibleItem) => isMove(i) && instantMs(i.start) > firstMs && instantMs(i.start) < leavesMs;
              const duringFirst = (i: VisibleItem) => instantMs(i.end) <= instantMs(first.end);
              const duringLast = (i: VisibleItem) => instantMs(i.start) >= instantMs(last.start);
              expect(edgeGaps({ ...mine, items: mine.items.filter((i) => !inside(i) || duringLast(i)) }).closing, "a closing bubble depends on a move that starts before the last stay").toEqual(edges.closing);
              expect(edgeGaps({ ...mine, items: mine.items.filter((i) => !inside(i) || duringFirst(i)) }).opening, "an opening bubble depends on a move that ends after the first stay").toEqual(edges.opening);
              lateIntoFirst += intoFirstStay(mine).filter(({ next, move }) => instantMs(move.start) >= instantMs(next.start) && instantMs(move.end) <= instantMs(next.end)).length;
              if (first.status === "confirmed") ties += intoFirstStay(mine).filter(({ move }) => move.status === "confirmed" && instantMs(move.start) === firstMs).length;
              lateOutOfLast += outOfLastStay(mine).filter(({ move }) => instantMs(move.start) > instantMs(last.end)).length;
              lastTies += outOfLastStay(mine).filter(({ move }) => instantMs(move.start) === instantMs(last.start)).length;
            }
            const turn = keep % Math.max(1, mine.items.length);
            const shuffled = [...mine.items.slice(turn), ...mine.items.slice(0, turn)].reverse();
            expect(edgeGaps({ ...mine, items: shuffled }).opening, "the opening bubbles depend on the order of the items").toEqual(edges.opening);
            expect(edgeGaps({ ...mine, items: shuffled }).closing, "the closing bubbles depend on the order of the items").toEqual(edges.closing);
            const grid = buildTripGrid(mine, FIXTURE_TODAY_MS, sleepPlan(mine));
            if (!grid) continue;
            const days = new Set(grid.days.map((d) => d.key));
            const bubbles = bubblesOf(mine);
            expect(new Set(bubbles).size, "travelOn merges gaps to one city on one day, so keys are unique by that merge").toBe(bubbles.length);
            const gaps = [...edges.opening, ...changes, ...edges.closing].filter((g) => days.has(g.dayKey));
            expect(new Set(bubbles)).toEqual(new Set(gaps.map((g) => `gap:${g.dayKey}:${g.to}`)));
            const carried = grid.travel.flat().flatMap((t) => (t.changes ?? []).map((change) => `${t.key} ${change}`));
            expect(carried.sort(), "each line's identity is on exactly the bubble for its day and city").toEqual(changes.filter((g) => days.has(g.dayKey)).map((g) => `gap:${g.dayKey}:${g.to} ${g.change}`).sort());
          }
        }),
        fcParams(200),
      );
      expect(paired, "no generated case had a stay-to-stay bubble").toBeGreaterThan(0);
      expect(afterCheckIn, "no generated case had a move that leaves after the next check-in").toBeGreaterThan(0);
      expect(lateIntoFirst, "no generated case had a move into the first stay's city that leaves after its check-in").toBeGreaterThan(0);
      expect(ties, "no generated case had a move into the first stay's city that leaves at its check-in minute").toBeGreaterThan(0);
      expect(lateOutOfLast, "no generated case had a move out of the last stay's city that leaves after its check-out").toBeGreaterThan(0);
      expect(lastTies, "no generated case had a move out of the last stay's city that leaves at its check-in minute").toBeGreaterThan(0);
    }, 30_000);

    it("moving a covering move later, past the next check-in but inside the next stay, never adds a bubble", () => {
      let moved = 0;
      fc.assert(
        fc.property(shapedTripArb, fc.constantFrom(...VIEWERS), fc.nat(), fc.integer({ min: 0, max: 240 }), (agg, viewer, pick, minutes) => {
          const mine = personalView(projectTrip(agg, viewer)).mine;
          const covering = directLegs(mine).filter(({ prev, next, move }) => instantMs(move.start) >= instantMs(prev.start) && instantMs(move.end) <= instantMs(next.start));
          fc.pre(covering.length > 0);
          const { next, move } = present(covering[pick % covering.length]);
          const shift = instantMs(next.start) + minutes * MINUTE - instantMs(move.start);
          const endMs = instantMs(move.end) + shift;
          fc.pre(endMs <= instantMs(next.end));
          fc.pre(!mine.items.some((o) => o.id !== move.id && isMove(o) && instantMs(o.start) >= instantMs(move.start) && instantMs(o.start) <= endMs));
          const later = { ...agg, items: agg.items.map((i) => (i.id === move.id ? { ...i, start: shifted(i.start, shift), end: shifted(i.end, shift) } : i)) };
          const before = new Set(bubblesOf(mine));
          const after = bubblesOf(personalView(projectTrip(later, viewer)).mine);
          expect(after.filter((b) => !before.has(b))).toEqual([]);
          moved += 1;
        }),
        fcParams(120),
      );
      expect(moved, "no generated case had a covering move to move").toBeGreaterThan(0);
    }, 30_000);

    it("a move into the first stay's city counts the same when it leaves after that stay's check-in, while the stay runs (WP-127)", () => {
      let moved = 0;
      fc.assert(
        fc.property(shapedTripArb, fc.constantFrom(...VIEWERS), fc.nat(), fc.integer({ min: 0, max: 240 }), (agg, viewer, pick, minutes) => {
          const mine = personalView(projectTrip(agg, viewer)).mine;
          const arriving = intoFirstStay(mine).filter(({ next, move }) => instantMs(move.end) <= instantMs(next.start));
          fc.pre(arriving.length > 0);
          const { next, move } = present(arriving[pick % arriving.length]);
          const shift = instantMs(next.start) + minutes * MINUTE - instantMs(move.start);
          const endMs = instantMs(move.end) + shift;
          fc.pre(endMs <= instantMs(next.end));
          fc.pre(!mine.items.some((o) => o.id !== move.id && isMove(o) && instantMs(o.start) >= instantMs(move.start) && instantMs(o.start) <= endMs));
          const earlier = mine.items.filter((i) => i.id !== move.id && i.status === "confirmed" && (i.type === "stay" || isMove(i)) && cityAfter(i) !== null && instantMs(i.start) < instantMs(move.start));
          const lastMs = Math.max(-Infinity, ...earlier.map((i) => instantMs(i.start)));
          fc.pre(earlier.filter((i) => instantMs(i.start) === lastMs).every((i) => sameCity(cityAfter(i), moveEnds(move).from)));
          const later = { ...agg, items: agg.items.map((i) => (i.id === move.id ? { ...i, start: shifted(i.start, shift), end: shifted(i.end, shift) } : i)) };
          expect(edgeGaps(personalView(projectTrip(later, viewer)).mine).opening).toEqual(edgeGaps(mine).opening);
          moved += 1;
        }),
        fcParams(120),
      );
      expect(moved, "no generated case had a move into the first stay's city to move").toBeGreaterThan(0);
    }, 30_000);

    it("a move out of the last stay's city counts the same when it leaves after that stay's check-out, before the next move (WP-133)", () => {
      let moved = 0;
      fc.assert(
        fc.property(shapedTripArb, fc.constantFrom(...VIEWERS), fc.nat(), fc.integer({ min: 0, max: 240 }), (agg, viewer, pick, minutes) => {
          const mine = personalView(projectTrip(agg, viewer)).mine;
          const leaving = outOfLastStay(mine).filter(({ last, move }) => instantMs(move.start) >= instantMs(last.start) && instantMs(move.start) <= instantMs(last.end));
          fc.pre(leaving.length > 0);
          const { last, move } = present(leaving[pick % leaving.length]);
          const shift = instantMs(last.end) + minutes * MINUTE - instantMs(move.start);
          const endMs = instantMs(move.end) + shift;
          fc.pre(!mine.items.some((o) => o.id !== move.id && isMove(o) && instantMs(o.start) >= instantMs(last.start) && instantMs(o.start) <= endMs));
          const later = { ...agg, items: agg.items.map((i) => (i.id === move.id ? { ...i, start: shifted(i.start, shift), end: shifted(i.end, shift) } : i)) };
          expect(edgeGaps(personalView(projectTrip(later, viewer)).mine).closing).toEqual(edgeGaps(mine).closing);
          moved += 1;
        }),
        fcParams(120),
      );
      expect(moved, "no generated case had a move out of the last stay's city to move").toBeGreaterThan(0);
    }, 30_000);
  });

  describe("metamorphic: back-to-back bookings at one hotel (WP-121)", () => {
    it("splitting a stay into two bookings at the same hotel on a middle day never asks a member about hours with no room between them", () => {
      fc.assert(
        fc.property(shapedTripArb, fc.constantFrom(...VIEWERS.filter((v) => v.kind === "member")), fc.nat(), (agg, viewer, pick) => {
          const visible = projectTrip(agg, viewer).items.filter((i) => i.type === "stay" && itemCity(i) !== null);
          const long = visible.filter((s) => DateTime.fromISO(localDateKey(s.start)).plus({ days: 1 }).toISODate() < localDateKey(s.end));
          fc.pre(long.length > 0);
          const stay = present(agg.items.find((i) => i.id === present(long[pick % long.length]).id));
          const day = DateTime.fromISO(localDateKey(stay.start)).plus({ days: 1 }).toISODate();
          const at = (time: string) => ({ at: DateTime.fromISO(`${day}T${time}`, { zone: stay.end.zone }).toUTC().toISO() ?? "", zone: stay.end.zone });
          const second: Item = { ...stay, id: "00000000-0000-4000-8400-000000012101", start: at("15:00"), startIsEstimated: true, deadlines: [], private: [] };
          const split = { ...agg, items: [...agg.items.map((i) => (i.id === stay.id ? { ...i, end: at("11:00"), endIsEstimated: true } : i)), second] };
          const between = runChecks(projectTrip(split, viewer), { nowMs: FIXTURE_TODAY_MS }).filter((f) => f.kind === "no_base_gap" && f.itemIds.includes(stay.id) && f.itemIds.includes(second.id));
          expect(between.map((f) => f.sentence)).toEqual([]);
        }),
        fcParams(100),
      );
    });
  });

  describe("metamorphic: late arrival", () => {
    it("moving check-in earlier on the same day never adds a late_arrival", () => {
      fc.assert(
        fc.property(withCutoffStay, fc.integer({ min: 1, max: 12 * 60 }), ([agg, n], minutes) => {
          const stay = pickCutoffStay(agg, n);
          const earlier = shifted(stay.start, -minutes * MINUTE);
          fc.pre(onCheckInDay(stay, Date.parse(earlier.at)));
          expect(lateFor(withItem(agg, stay.id, (s) => ({ ...s, start: earlier })), stay.id)).toBeLessThanOrEqual(lateFor(agg, stay.id));
        }),
        fcParams(100),
      );
    });

    it("adding free time before a plan that runs past the cutoff never adds a late_arrival", () => {
      fc.assert(
        fc.property(withCutoffStay, fc.nat(), fc.integer({ min: 1, max: 6 * 60 }), ([agg, n], p, minutes) => {
          const stay = pickCutoffStay(agg, n);
          const others = agg.items.filter((i) => i.type !== "stay");
          const late = others.filter((i) => i.type === "plan" && onCheckInDay(stay, Date.parse(i.start.at)) && doneMs(i) >= cutoffMs(stay));
          const plan = late[p % Math.max(1, late.length)];
          fc.pre(plan !== undefined);
          const by = minutes * MINUTE;
          const startMs = Date.parse(plan.start.at);
          const clash = others.some((i) => i.id !== plan.id && Date.parse(i.start.at) >= startMs && Date.parse(i.start.at) < doneMs(plan) + by);
          fc.pre(!clash && onCheckInDay(stay, startMs + by));
          const later = withItem(agg, plan.id, (i) => ({ ...i, start: shifted(i.start, by), end: shifted(i.end, by) }));
          expect(lateFor(later, stay.id)).toBeLessThanOrEqual(lateFor(agg, stay.id));
        }),
        fcParams(40),
      );
    });

    it("a plan with at least 30 minutes free before it, after check-in opens and you have arrived, never adds a late_arrival", () => {
      fc.assert(
        fc.property(withCutoffStay, fc.integer({ min: 30, max: 180 }), ([agg, n], gap) => {
          const stay = pickCutoffStay(agg, n);
          const dayEnds = DateTime.fromISO(localDateKey(stay.start), { zone: stay.start.zone }).plus({ days: 1 }).toMillis();
          const busyUntil = Math.max(Date.parse(stay.start.at), ...agg.items.filter((i) => i.type !== "stay" && Date.parse(i.start.at) < dayEnds).map(doneMs));
          const startMs = busyUntil + gap * MINUTE;
          const endMs = Math.max(startMs + 60 * MINUTE, cutoffMs(stay) + 30 * MINUTE);
          fc.pre(onCheckInDay(stay, startMs));
          const plan: Item = { ...stay, id: "00000000-0000-4000-8400-000000000999", type: "plan", title: "Dinner at Gonpachi", start: { at: new Date(startMs).toISOString(), zone: stay.start.zone }, end: { at: new Date(endMs).toISOString(), zone: stay.start.zone }, stay: undefined, location: null, status: "confirmed", visibility: "everyone", booked: true, travelerIds: [] };
          expect(lateFor({ ...agg, items: [...agg.items, plan] }, stay.id)).toBeLessThanOrEqual(lateFor(agg, stay.id));
        }),
        fcParams(100),
      );
    });
  });
});
