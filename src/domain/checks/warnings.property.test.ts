import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { fcParams, instantMsArb, oracleFor, scenario } from "@/testing/arbitraries";
import { shapedTripArb, VIEWERS } from "@/testing/trip-shapes";
import { present } from "@/testing/present";
import { buildFixtureTrip, FIXTURE_TODAY_MS, USERS } from "@/fixtures/december-trip";
import { DateTime } from "../time/luxon";
import { instantMs, localDateKey } from "../time/format";
import { projectTrip, type VisibleItem } from "../visibility/project";
import type { Item, Requester, TripAggregate } from "../types";
import { CHECK_KINDS, FLIGHT_EXIT_MS, runChecks, type CheckKind, type Finding } from "./checks";

const OWNER: Requester = { kind: "member", userId: USERS.kenny.id, homeZone: USERS.kenny.homeZone };
const MINUTE = 60_000;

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

  it("dismissing a warning hides only that warning, and anything it brings back was held under it (WP-99)", () => {
    const hidesOnlyItself = (view: ReturnType<typeof projectTrip>, nowMs: number) => {
      const shown = runChecks(view, { nowMs });
      for (const f of shown) {
        const after = runChecks(view, { nowMs, dismissedKeys: new Set([f.key]) });
        const keys = new Set(after.map((a) => a.key));
        expect(shown.filter((s) => s.key !== f.key && !keys.has(s.key)).map((s) => s.kind), f.kind).toEqual([]);
        expect(keys.has(f.key), f.kind).toBe(false);
        const before = new Set(shown.map((s) => s.key));
        expect(after.filter((a) => !before.has(a.key) && !a.coveredBy?.includes(f.key)).map((a) => a.kind), f.kind).toEqual([]);
      }
    };
    fc.assert(
      fc.property(shapedTripArb, fc.constantFrom(...VIEWERS), instantMsArb, (agg, viewer, now) => hidesOnlyItself(projectTrip(agg, viewer), now)),
      fcParams(60),
    );
    hidesOnlyItself(projectTrip(buildFixtureTrip(), OWNER), FIXTURE_TODAY_MS);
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
