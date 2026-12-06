import { DateTime } from "../time/luxon";
import type { TripView, VisibleItem } from "../visibility/project";
import { cityAfter, cityBefore, itemCity, whereAt, type Whereabouts } from "../time/days";
import { flightCities } from "../time/flight-card";
import { formatClock, formatDayHeader, formatShortDate, fromLocal, instantMs, localDateKey, toLocal } from "../time/format";
import { lookups, type Lookups } from "../time/lookups";
import { sameBookingSignal } from "../import/matching";
import { USUAL_CHECK_OUT } from "../timeline/travel-times";
import { airportByCode, airportShortName } from "../time/places";
import { smartChecks } from "../smarts";
import {
  airportSwitchActions,
  busyOverlapActions,
  cityChangeActions,
  lateArrivalActions,
  noBaseActions,
  outsidePlacesActions,
  overlapActions,
  riskyConnectionActions,
  sameBookingActions,
  sameBookingKeep,
  stayAfterLeavingActions,
  stayCityActions,
  sleepActions,
  stayLabel,
  tightConnectionActions,
  unsurePlaceActions,
  wrongTimeActions,
  type CheckActions,
} from "./actions";
import type { Zone } from "../types";
import { wholeTripView, type PersonalTripView } from "../people/personal";
import { isNoBaseCheck, noBaseLocal, noBaseSentence, noBaseWindows } from "./no-base";

export const CHECK_KINDS = [
  "overlapping_stays",
  "likely_duplicate_stay",
  "stay_after_leaving",
  "nowhere_to_sleep",
  "airport_switch",
  "city_change_no_transport",
  "records_disagree",
  "late_arrival",
  "plan_outside_places",
  "tight_connection",
  "busy_overlap",
  "unsure_place",
  "stay_city_unknown",
  "wrong_time",
  "risky_connection",
  "no_base_gap",
] as const;

export type CheckKind = (typeof CHECK_KINDS)[number];

export interface Finding {
  key: string;
  kind: CheckKind;
  sentence: string;
  itemIds: string[];
  why?: string;
  question?: string;
  actions: CheckActions;
  coveredBy?: string[];
}

const HOUR = 3600_000;
export const FLIGHT_EXIT_MS = 90 * 60_000;
export const TIGHT_INTERNATIONAL_MS = 2 * HOUR;
export const TIGHT_DOMESTIC_MS = 1 * HOUR;
export const CHECK_IN_WINDOW_MS = 30 * 60_000;

export function findingKey(kind: CheckKind, items: Pick<VisibleItem, "id" | "updatedAt">[], extra = ""): string {
  return [kind, ...items.map((i) => `${i.id}@${i.updatedAt}`).sort(), extra].join("|");
}

const byStart = (a: VisibleItem, b: VisibleItem) => instantMs(a.start) - instantMs(b.start);
const of = (view: Pick<TripView, "items">, type: VisibleItem["type"]) => view.items.filter((i) => i.type === type).sort(byStart);
const label = stayLabel;
const shareTraveler = (a: VisibleItem, b: VisibleItem) =>
  !a.travelerIds.length || !b.travelerIds.length || a.travelerIds.some((t) => b.travelerIds.includes(t));
const airportName = (code: string) => {
  const a = airportByCode(code);
  return a ? airportShortName(a) : code;
};
const airportPlace = (code: string) => {
  const a = airportByCode(code);
  return a ? `${airportShortName(a)} Airport, ${a.city}` : code;
};
const dayOf = (t: VisibleItem["start"]) => formatShortDate(toLocal(t));
const lowerFirst = (s: string) => (/^[A-Z][a-z]/.test(s) ? s[0].toLowerCase() + s.slice(1) : s);

function nights(stay: VisibleItem): string[] {
  const out: string[] = [];
  let d = DateTime.fromISO(localDateKey(stay.start));
  const end = localDateKey(stay.end);
  while (d.toISODate() < end) {
    out.push(d.toISODate());
    d = d.plus({ days: 1 });
  }
  return out;
}

const sharedNights = (a: VisibleItem, b: VisibleItem) => {
  const other = nights(b);
  return nights(a).filter((n) => other.includes(n));
};

function isSameBooking(a: VisibleItem, b: VisibleItem): boolean {
  const city = itemCity(a);
  return city !== null && city === itemCity(b) && shareTraveler(a, b) && sharedNights(a, b).length > 0 && sameBookingSignal(a, b);
}

interface StayPastLeaving {
  stay: VisibleItem;
  leave: VisibleItem;
  leaveDay: string;
  key: string;
}

function staysPastLeaving(view: TripView): StayPastLeaving[] {
  const moves = view.items.filter((i) => i.type === "flight" || i.type === "transfer").sort(byStart);
  const out: StayPastLeaving[] = [];
  for (const stay of of(view, "stay")) {
    const city = itemCity(stay);
    if (!city) continue;
    const [inMs, outMs] = [instantMs(stay.start), instantMs(stay.end)];
    const leave = moves.find((m) => {
      const to = cityAfter(m);
      return shareTraveler(stay, m) && instantMs(m.start) > inMs && instantMs(m.start) < outMs && cityBefore(m) === city && to !== null && to !== city;
    });
    if (!leave) continue;
    const leaveDay = toLocal({ at: leave.start.at, zone: stay.end.zone }).toISODate() ?? "";
    if (leaveDay >= localDateKey(stay.end)) continue;
    const back = moves.some((m) => shareTraveler(stay, m) && instantMs(m.start) >= instantMs(leave.end) && instantMs(m.end) <= outMs && cityAfter(m) === city);
    if (back) continue;
    out.push({ stay, leave, leaveDay, key: findingKey("stay_after_leaving", [stay, leave]) });
  }
  return out;
}

export function stayAfterLeaving(view: TripView): Finding[] {
  return staysPastLeaving(view).map(({ stay, leave, leaveDay, key }) => {
    const leaving = toLocal({ at: leave.start.at, zone: stay.end.zone });
    const end = fromLocal(`${leaveDay}T${String(USUAL_CHECK_OUT.hour).padStart(2, "0")}:00`, stay.end.zone);
    const fixable = instantMs(end) > instantMs(stay.start);
    return {
      key,
      kind: "stay_after_leaving" as const,
      sentence: `${label(stay)} runs to ${formatDayHeader(toLocal(stay.end))}, but you ${leave.type === "flight" ? "fly" : "go"} to ${cityAfter(leave)} on ${formatDayHeader(leaving)}.`,
      itemIds: [stay.id, leave.id],
      actions: stayAfterLeavingActions(view.permissions.canEdit, stay, formatShortDate(leaving), fixable ? end : null),
    };
  });
}

export function likelyDuplicateStays(view: TripView): Finding[] {
  const stays = of(view, "stay");
  const out: Finding[] = [];
  for (let i = 0; i < stays.length; i++) {
    for (let j = i + 1; j < stays.length; j++) {
      const [a, b] = [stays[i], stays[j]];
      if (!isSameBooking(a, b)) continue;
      const { keep, drop } = sameBookingKeep(a, b);
      out.push({
        key: findingKey("likely_duplicate_stay", [a, b]),
        kind: "likely_duplicate_stay",
        sentence: `These look like the same booking: ${label(keep)}.`,
        itemIds: [a.id, b.id],
        actions: sameBookingActions(view.permissions.canEdit, keep, drop),
      });
    }
  }
  return out;
}

export function overlappingStays(view: TripView): Finding[] {
  const stays = of(view, "stay");
  const past = staysPastLeaving(view);
  const out: Finding[] = [];
  for (let i = 0; i < stays.length; i++) {
    for (let j = i + 1; j < stays.length; j++) {
      const [a, b] = [stays[i], stays[j]];
      if (!shareTraveler(a, b)) continue;
      const shared = sharedNights(a, b);
      if (!shared.length) continue;
      const covers = past.filter((p) => (p.stay.id === a.id || p.stay.id === b.id) && shared.every((n) => n >= p.leaveDay)).map((p) => p.key);
      if (isSameBooking(a, b)) covers.push(findingKey("likely_duplicate_stay", [a, b]));
      const from = formatShortDate(DateTime.fromISO(shared[0]));
      const to = DateTime.fromISO(shared[shared.length - 1]).plus({ days: 1 }).day;
      out.push({
        key: findingKey("overlapping_stays", [a, b]),
        kind: "overlapping_stays",
        sentence: `Two stays overlap ${from} to ${to}: ${label(a)} and '${label(b)}'.`,
        ...(view.permissions.canEdit ? { question: "Is one a duplicate?" } : {}),
        itemIds: [a.id, b.id],
        actions: overlapActions(view.permissions.canEdit, a, b),
        ...(covers.length ? { coveredBy: covers } : {}),
      });
    }
  }
  return out;
}

export interface NightStatus {
  night: string;
  city: string | null;
  zone: Zone;
  state: "covered" | "air" | "open";
}

function groundAround(flying: VisibleItem | undefined, night: string, look: Lookups): { city: string | null; zone: Zone } | null {
  if (!flying) return null;
  if (look.dateKey(flying.end) <= night) return { city: flightCities(flying).to, zone: flying.end.zone };
  if (look.dateKey(flying.start) > night) return { city: flightCities(flying).from, zone: flying.start.zone };
  return null;
}

function beforeFirstArrival(where: Whereabouts, items: VisibleItem[], flights: VisibleItem[], bedTime: number, look: Lookups): { city: string | null; zone: Zone } | null {
  if (where.kind !== "ground" || where.city !== null) return null;
  if (items.some((i) => (i.type === "flight" || i.type === "transfer") && look.ms(i.end) <= bedTime)) return null;
  const next = flights.find((f) => look.ms(f.start) > bedTime);
  return next ? { city: flightCities(next).from, zone: next.start.zone } : null;
}

export function nightStatuses(view: Pick<TripView, "items" | "homeZone">): NightStatus[] {
  const look = lookups();
  const items = [...view.items].sort(byStart);
  const flights = items.filter((i) => i.type === "flight");
  if (!flights.length) return [];
  const stayNights = items.filter((i) => i.type === "stay").map(nights);
  const firstLanding = flights[0];
  const lastDeparture = flights[flights.length - 1];
  const out: NightStatus[] = [];
  const first = [localDateKey(firstLanding.start), localDateKey(firstLanding.end)].sort()[0];
  let d = DateTime.fromISO(first);
  const stop = localDateKey(lastDeparture.start);
  while (d.toISODate() < stop) {
    const night = d.toISODate();
    const landed = flights.filter((f) => look.dateKey(f.start) <= night && look.dateKey(f.end) <= night).at(-1);
    const zone = landed ? landed.end.zone : firstLanding.start.zone;
    const bedTime = DateTime.fromISO(`${night}T23:30`, { zone }).toMillis();
    const where = whereAt(bedTime, items, view.homeZone, look);
    const ground = groundAround(flights.find((f) => look.ms(f.start) <= bedTime && bedTime < look.ms(f.end)), night, look) ?? beforeFirstArrival(where, items, flights, bedTime, look);
    const covered = stayNights.some((n) => n.includes(night));
    if (ground) out.push({ night, ...ground, state: covered ? "covered" : "open" });
    else out.push({ night, city: where.city, zone: where.kind === "air" ? zone : where.zone, state: covered ? "covered" : where.kind === "air" ? "air" : "open" });
    d = d.plus({ days: 1 });
  }
  return out;
}

function joinable(view: PersonalTripView, n: NightStatus): { stay: VisibleItem; travelerId: string } | undefined {
  const travelerId = view.viewerTravelerId;
  const { own, travelerIds } = view.perspective;
  if (travelerId === null || !own || travelerIds.length !== 1 || travelerIds[0] !== travelerId) return undefined;
  const there = (s: VisibleItem) => {
    const city = itemCity(s);
    return city === null ? s.start.zone === n.zone : city === n.city;
  };
  const stay = view.notYours.find((s) => s.type === "stay" && there(s) && nights(s).includes(n.night));
  return stay ? { stay, travelerId } : undefined;
}

export function nowhereKey(view: Pick<TripView, "items">, night: string): string {
  return findingKey("nowhere_to_sleep", of(view, "stay"), night);
}

export function nowhereToSleep(view: PersonalTripView): Finding[] {
  const flights = of(view, "flight");
  if (!flights.length) return [];
  const landing = localDateKey(flights[0].end);
  return nightStatuses(view)
    .filter((n) => n.state === "open" && n.night >= landing)
    .map((n) => ({
      key: nowhereKey(view, n.night),
      kind: "nowhere_to_sleep" as const,
      sentence: `Nowhere booked for the night of ${formatShortDate(DateTime.fromISO(n.night))}${n.city ? ` in ${n.city}` : ""}.`,
      itemIds: [],
      actions: sleepActions(view.permissions.canEdit, view.trip.id, n.city, n.night, DateTime.fromISO(n.night).plus({ days: 1 }).toISODate() ?? n.night, joinable(view, n)),
    }));
}

function moveInside(view: PersonalTripView, before: VisibleItem, after: VisibleItem): boolean {
  const [from, to] = [itemCity(before), itemCity(after)];
  const inside = (m: VisibleItem) => isMove(m) && instantMs(m.start) >= instantMs(before.end) && instantMs(m.end) <= instantMs(after.start);
  const forOthers = (m: VisibleItem) => m.booked && m.status === "confirmed" && cityBefore(m) === from && cityAfter(m) === to;
  return view.items.some(inside) || view.notYours.some((m) => inside(m) && forOthers(m));
}

export function noBaseGap(view: PersonalTripView): Finding[] {
  return noBaseWindows(view)
    .filter(isNoBaseCheck)
    .flatMap((w) => {
      const change = findingKey("city_change_no_transport", [w.before, w.after]);
      if (w.crossing && moveInside(view, w.before, w.after)) return [];
      return [
        {
          key: findingKey("no_base_gap", [w.before, w.after]),
          kind: "no_base_gap" as const,
          sentence: noBaseSentence(w),
          itemIds: [w.before.id, w.after.id],
          actions: noBaseActions(view.permissions.canEdit, view.trip.id, { before: w.before, after: w.after, city: w.city, ...noBaseLocal(w) }),
          ...(w.crossing ? { coveredBy: [change] } : {}),
        },
      ];
    });
}

export function airportSwitch(view: TripView): Finding[] {
  const flights = of(view, "flight");
  const out: Finding[] = [];
  for (let i = 0; i + 1 < flights.length; i++) {
    const [land, next] = [flights[i], flights[i + 1]];
    if (!land.flight || !next.flight || land.flight.toAirport === next.flight.fromAirport) continue;
    if (flightCities(land).to !== flightCities(next).from) continue;
    out.push({
      key: findingKey("airport_switch", [land, next]),
      kind: "airport_switch",
      sentence: `You land at ${airportName(land.flight.toAirport)} on ${dayOf(land.end)} but fly out of ${airportName(next.flight.fromAirport)} on ${dayOf(next.start)}.`,
      itemIds: [land.id, next.id],
      actions: airportSwitchActions(view.permissions.canEdit, view.trip.id, airportPlace(land.flight.toAirport), airportPlace(next.flight.fromAirport), localDateKey(next.start)),
    });
  }
  return out;
}

const isMove = (i: VisibleItem) => i.type === "flight" || i.type === "transfer";

export function cityChangeNoTransport(view: PersonalTripView): Finding[] {
  const stays = of(view, "stay").filter((s) => itemCity(s));
  const yours = view.items.filter(isMove);
  const forOthers = view.notYours.filter((m) => isMove(m) && m.booked && m.status === "confirmed");
  const out: Finding[] = [];
  for (let i = 1; i < stays.length; i++) {
    const [prev, next] = [stays[i - 1], stays[i]];
    const [from, to] = [itemCity(prev), itemCity(next)];
    if (!from || !to || from === to) continue;
    const between = (m: VisibleItem) => instantMs(m.start) >= instantMs(prev.start) && instantMs(m.end) <= instantMs(next.end);
    const covered = yours.some(between) || forOthers.some((m) => between(m) && cityBefore(m) === from && cityAfter(m) === to);
    if (covered) continue;
    out.push({
      key: findingKey("city_change_no_transport", [prev, next]),
      kind: "city_change_no_transport",
      sentence: `Nothing booked to get from ${from} to ${to} on ${dayOf(next.start)}.`,
      ...(view.permissions.canEdit ? { question: `How are you getting to ${to}?` } : {}),
      itemIds: [prev.id, next.id],
      actions: cityChangeActions(view.permissions.canEdit, view.trip.id, from, to, localDateKey(next.start)),
    });
  }
  return out;
}

const doneMs = (i: VisibleItem) => instantMs(i.end) + (i.type === "flight" ? FLIGHT_EXIT_MS : 0);
const dayIn = (zone: Zone, ms: number) => DateTime.fromMillis(ms, { zone }).toISODate();

function couldCheckInFirst(view: TripView, stay: VisibleItem, checkInDay: string, firstLate: VisibleItem): boolean {
  const city = itemCity(stay);
  const lateStartMs = instantMs(firstLate.start);
  const knownOrigin = (m: VisibleItem) => (m.type === "transfer" ? (m.transfer?.fromPlace?.city ?? null) : cityBefore(m));
  const fromElsewhere = (m: VisibleItem) =>
    city === null ? m.end.zone === stay.start.zone && m.start.zone !== stay.start.zone : cityAfter(m) === city && knownOrigin(m) !== city;
  const arrivals = view.items
    .filter((m) => (m.type === "flight" || m.type === "transfer") && fromElsewhere(m) && dayIn(stay.start.zone, instantMs(m.end)) === checkInDay && instantMs(m.start) < lateStartMs)
    .map(doneMs);
  let freeFromMs = Math.max(instantMs(stay.start), ...arrivals);
  const busy = view.items.filter((i) => i.type !== "stay" && instantMs(i.start) < lateStartMs && doneMs(i) > freeFromMs).sort(byStart);
  for (const i of busy) {
    if (instantMs(i.start) - freeFromMs >= CHECK_IN_WINDOW_MS) return true;
    freeFromMs = Math.max(freeFromMs, doneMs(i));
  }
  return lateStartMs - freeFromMs >= CHECK_IN_WINDOW_MS;
}

export function lateArrival(view: TripView): Finding[] {
  const out: Finding[] = [];
  for (const stay of of(view, "stay")) {
    const cutoff = stay.stay?.lateArrivalCutoff;
    if (!cutoff) continue;
    const checkInDay = localDateKey(stay.start);
    const cutoffMs = DateTime.fromISO(`${checkInDay}T${cutoff}`, { zone: stay.start.zone }).toMillis();
    const late = view.items
      .filter((i) => dayIn(stay.start.zone, instantMs(i.type === "flight" ? i.end : i.start)) === checkInDay)
      .filter((i) => (i.type === "flight" || i.type === "plan") && doneMs(i) >= cutoffMs)
      .sort(byStart);
    const latest = [...late].sort((a, b) => doneMs(b) - doneMs(a))[0];
    if (!latest) continue;
    if (!late.some((i) => i.type === "flight") && couldCheckInFirst(view, stay, checkInDay, late[0])) continue;
    const before = { item: latest, doneMs: doneMs(latest) };
    const what = before.item.type === "flight" ? `flight ${before.item.flight?.flightNumber} gets you out of the airport` : `${lowerFirst(before.item.title.split(",")[0])} ends`;
    const when = formatClock(DateTime.fromMillis(before.doneMs, { zone: stay.start.zone }));
    const cut = formatClock(DateTime.fromMillis(cutoffMs, { zone: stay.start.zone }));
    out.push({
      key: findingKey("late_arrival", [stay, before.item]),
      kind: "late_arrival",
      sentence: `Your ${what} at ${when} and ${label(stay)} asks to be told about arrivals after ${cut}. Let them know, or make time to check in first.`,
      itemIds: [stay.id, before.item.id],
      actions: lateArrivalActions(view.permissions.canEdit, view.trip.id, stay),
    });
  }
  return out;
}

export function planOutsidePlaces(view: TripView): Finding[] {
  const out: Finding[] = [];
  for (const plan of of(view, "plan")) {
    const city = itemCity(plan);
    if (!city || plan.flags.length > 0) continue;
    const where = whereAt(instantMs(plan.start), view.items.filter((i) => i.id !== plan.id), view.homeZone);
    if (where.kind === "air" || !where.city || where.city === city) continue;
    const t = DateTime.fromMillis(instantMs(plan.start), { zone: where.zone });
    out.push({
      key: findingKey("plan_outside_places", [plan]),
      kind: "plan_outside_places",
      sentence: `${plan.title.split(",")[0]} is in ${city}, but you are in ${where.city} at ${formatClock(t)} on ${formatShortDate(t)}.`,
      itemIds: [plan.id],
      actions: outsidePlacesActions(view.permissions.canEdit, view.trip.id, plan),
    });
  }
  return out;
}

export function tightConnection(view: TripView): Finding[] {
  const out: Finding[] = [];
  const timed = view.items.filter((i) => i.type !== "stay").sort(byStart);
  for (const flight of of(view, "flight")) {
    const landMs = instantMs(flight.end);
    const next = timed.find((i) => i.id !== flight.id && instantMs(i.start) >= landMs);
    if (!next) continue;
    const from = airportByCode(flight.flight?.fromAirport ?? "");
    const to = airportByCode(flight.flight?.toAirport ?? "");
    const buffer = from && to && from.country === to.country ? TIGHT_DOMESTIC_MS : TIGHT_INTERNATIONAL_MS;
    if (instantMs(next.start) - landMs >= buffer) continue;
    out.push({
      key: findingKey("tight_connection", [flight, next]),
      kind: "tight_connection",
      sentence: `You land at ${formatClock(toLocal(flight.end))} and your next plan is at ${formatClock(toLocal(next.start))}. That may be tight${buffer === TIGHT_INTERNATIONAL_MS ? " after immigration" : ""}.`,
      itemIds: [flight.id, next.id],
      actions: tightConnectionActions(view.permissions.canEdit, view.trip.id, next),
    });
  }
  return out;
}

export function busyOverlap(view: TripView): Finding[] {
  const out: Finding[] = [];
  for (const b of view.busy) {
    const clash = view.items.find(
      (i) => i.type !== "stay" && instantMs(i.start) < instantMs(b.end) && instantMs(b.start) < instantMs(i.end),
    );
    if (!clash) continue;
    out.push({
      key: findingKey("busy_overlap", [clash], b.start.at),
      kind: "busy_overlap",
      sentence: `You have something else at ${formatClock(toLocal(b.start))}.`,
      itemIds: [clash.id],
      actions: busyOverlapActions(view.permissions.canEdit, view.trip.id, clash),
    });
  }
  return out;
}

export function unsurePlace(view: TripView): Finding[] {
  return view.items
    .filter((i) => i.flags.length > 0)
    .map((i) => ({
      key: findingKey("unsure_place", [i]),
      kind: "unsure_place" as const,
      sentence: `${i.title.split(",")[0]}: ${i.flags.join(" ")}`,
      itemIds: [i.id],
      actions: unsurePlaceActions(view.permissions.canEdit, view.trip.id, i),
    }));
}

export function stayCityUnknown(view: TripView): Finding[] {
  return of(view, "stay")
    .filter((s) => s.status === "confirmed" && s.flags.length === 0 && itemCity(s) === null)
    .map((s) => ({
      key: findingKey("stay_city_unknown", [s]),
      kind: "stay_city_unknown" as const,
      sentence: `We can't tell which city ${label(s)} is in. Add the city so it shows in the right place.`,
      itemIds: [s.id],
      actions: stayCityActions(view.permissions.canEdit, view.trip.id, s),
    }));
}

export function smartFindings(view: TripView): Finding[] {
  const canEdit = view.permissions.canEdit;
  return smartChecks(view).map((c) => ({
    key: c.key,
    kind: c.kind,
    sentence: c.line,
    itemIds: c.itemIds,
    why: c.why,
    actions: c.kind === "wrong_time" ? wrongTimeActions(canEdit, c.itemId, c.fix) : riskyConnectionActions(canEdit, view.trip.id, c.itemIds[c.itemIds.length - 1] ?? c.itemId),
  }));
}

export const CHECKS: ((view: PersonalTripView) => Finding[])[] = [
  likelyDuplicateStays,
  stayAfterLeaving,
  overlappingStays,
  nowhereToSleep,
  noBaseGap,
  airportSwitch,
  cityChangeNoTransport,
  lateArrival,
  planOutsidePlaces,
  tightConnection,
  busyOverlap,
  unsurePlace,
  stayCityUnknown,
  smartFindings,
];

const PRIORITY: CheckKind[] = [
  "records_disagree",
  "unsure_place",
  "likely_duplicate_stay",
  "stay_after_leaving",
  "overlapping_stays",
  "city_change_no_transport",
  "nowhere_to_sleep",
  "no_base_gap",
  "late_arrival",
  "risky_connection",
  "wrong_time",
  "tight_connection",
  "plan_outside_places",
  "airport_switch",
  "busy_overlap",
  "stay_city_unknown",
];

export function byImportance<T extends Pick<Finding, "kind">>(findings: T[]): T[] {
  return [...findings].sort((a, b) => PRIORITY.indexOf(a.kind) - PRIORITY.indexOf(b.kind));
}

type OverAt = (first: VisibleItem, last: VisibleItem) => number;

const nextStarts: OverAt = (first, last) => Math.max(instantMs(first.start), instantMs(last.start));
const itEnds: OverAt = (first) => instantMs(first.end);
const checkInDayEnds: OverAt = (stay, latest) =>
  Math.max(DateTime.fromISO(localDateKey(stay.start), { zone: stay.start.zone }).plus({ days: 1 }).toMillis(), doneMs(latest));

const OVER_AT: Record<CheckKind, OverAt | null> = {
  overlapping_stays: null,
  likely_duplicate_stay: null,
  stay_after_leaving: null,
  nowhere_to_sleep: null,
  airport_switch: nextStarts,
  city_change_no_transport: null,
  records_disagree: null,
  late_arrival: checkInDayEnds,
  plan_outside_places: itEnds,
  tight_connection: nextStarts,
  busy_overlap: itEnds,
  unsure_place: null,
  wrong_time: itEnds,
  risky_connection: nextStarts,
  stay_city_unknown: null,
  no_base_gap: nextStarts,
};

function isOver(f: Finding, items: Map<string, VisibleItem>, nowMs: number): boolean {
  const overAt = OVER_AT[f.kind];
  const named = f.itemIds.flatMap((id) => items.get(id) ?? []);
  const [first] = named;
  const last = named.at(-1);
  if (!overAt || !first || !last || named.length !== f.itemIds.length) return false;
  return overAt(first, last) <= nowMs;
}

export interface CheckOptions {
  nowMs: number;
  dismissedKeys?: Set<string>;
  extra?: Finding[];
}

export function liveFindings(view: PersonalTripView, opts: Pick<CheckOptions, "nowMs" | "extra">): Finding[] {
  if (!view.permissions.canSeeDeadlines) return [];
  const items = new Map(view.items.map((i) => [i.id, i]));
  return [...CHECKS.flatMap((c) => c(view)), ...(opts.extra ?? [])].filter((f) => !isOver(f, items, opts.nowMs));
}

export function allFindings(view: PersonalTripView, opts: CheckOptions): Finding[] {
  const all = liveFindings(view, opts);
  const open = new Set(all.filter((f) => !opts.dismissedKeys?.has(f.key)).map((f) => f.key));
  return all.filter((f) => !f.coveredBy?.some((key) => open.has(key)));
}

export function runChecks(view: TripView, opts: CheckOptions): Finding[] {
  return allFindings(wholeTripView(view), opts).filter((f) => !opts.dismissedKeys?.has(f.key));
}
