import { DateTime } from "../time/luxon";
import type { TripView, VisibleItem } from "../visibility/project";
import type { ZonedTime } from "../types";
import { buildDays, cityAfter, cityBefore, isMove, itemCity, moveEnds, whereAt } from "../time/days";
import { flightCities, sameDayFlightTimes, type FlightTimes } from "../time/flight-card";
import { differentCities, sameCity } from "../time/places";
import { changeId, cityStays, leavesLastStay, openChanges, reachesFirstStay, type OpenChange } from "../checks/move-between";
import type { SleepPlan } from "./sleep-plan";
import { formatClock, formatTimeUntil, instantMs, localDateKey, offsetAt, toLocal } from "../time/format";
import { direct, lookups, type Lookups } from "../time/lookups";

export interface GridDay {
  key: string;
  weekday: string;
  day: string;
  month: string | null;
  place: string | null;
  today: boolean;
}

export interface SleepSpan {
  key: string;
  from: number;
  to: number;
  start: number;
  end: number;
  city: string | null;
  cityIndex: number | null;
  where: string;
  stayId: string | null;
  nights: number;
  stays: string[];
  dates: string;
  checkOut: string;
  label: string;
  draft: boolean;
  unsure: boolean;
}

export const CITY_TONES = 5;
export const NO_CITY_TONE = CITY_TONES;

export function toneOf(span: Pick<SleepSpan, "cityIndex">): number {
  return span.cityIndex === null ? NO_CITY_TONE : span.cityIndex % CITY_TONES;
}

export interface HalfDays {
  start: number;
  end: number;
}

export function halfDays(checkInDay: number, checkOutDay: number, dayCount: number): HalfDays {
  return { start: Math.max(0, 2 * checkInDay + 1), end: Math.min(2 * dayCount, 2 * checkOutDay + 1) };
}

const dayLabel = (key: string) => DateTime.fromISO(key).toFormat("ccc LLL d", { locale: "en-US" });

const nightsText = (span: Pick<SleepSpan, "nights">) => `${span.nights} ${span.nights === 1 ? "night" : "nights"}`;

function sleepingLine(span: Pick<SleepSpan, "city" | "where" | "dates" | "nights" | "stays" | "unsure">): string {
  return [span.where, span.dates, nightsText(span), ...(span.city ? [span.stays.join(" and ")] : []), ...(span.unsure ? ["not sure yet"] : [])].join(", ");
}

export interface TravelEntry {
  key: string;
  itemId: string | null;
  kind: "departs" | "lands" | "transfer" | "missing" | "other";
  title: string;
  names?: string;
  href?: string;
  time: string | null;
  headline: string;
  spoken?: string;
  clocks: string | null;
  clockWords: string | null;
  draft?: boolean;
  unsure?: boolean;
  changes?: string[];
}

export interface PlanEntry {
  key: string;
  itemId: string | null;
  title: string;
  time: string;
  draft?: boolean;
}

export interface UnsureSpan {
  key: string;
  itemId: string;
  from: number;
  to: number;
  title: string;
}

export interface TripGrid {
  days: GridDay[];
  sleep: SleepSpan[];
  travel: TravelEntry[][];
  plans: PlanEntry[][];
  unsure: UnsureSpan[];
  nights: ("bed" | "plane" | null)[];
  cities: string[];
  route: string[];
  fallbackNights: number;
}

const byStartWith = (look: Lookups) => (a: VisibleItem, b: VisibleItem) => look.ms(a.start) - look.ms(b.start);
const byStart = byStartWith(direct);
const isConfirmed = (i: VisibleItem) => i.status === "confirmed";

export function stayCities(view: TripView, look: Lookups = direct): string[] {
  const out: string[] = [];
  for (const item of [...view.items].sort(byStartWith(look))) {
    if (item.type !== "stay" || !isConfirmed(item)) continue;
    const city = itemCity(item, look);
    if (city && !out.includes(city)) out.push(city);
  }
  return out;
}

function nightKeys(stay: VisibleItem, look: Lookups): string[] {
  const out: string[] = [];
  let d = DateTime.fromISO(look.dateKey(stay.start));
  const end = look.dateKey(stay.end);
  while (d.toISODate() < end) {
    out.push(d.toISODate());
    d = d.plus({ days: 1 });
  }
  return out;
}

interface NightStay {
  stay: VisibleItem;
  city: string | null;
  unsure: boolean;
}

export interface SleepRow {
  sleep: SleepSpan[];
  fallbackNights: number;
}

function unsureCities(stays: VisibleItem[], known: string[], look: Lookups): string[] {
  const out: string[] = [];
  for (const stay of stays) {
    const city = isConfirmed(stay) ? null : itemCity(stay, look);
    if (city && !known.includes(city) && !out.includes(city)) out.push(city);
  }
  return out;
}

export function sleepRow(stays: VisibleItem[], keys: string[], cities: string[], look: Lookups = direct): SleepRow {
  const confirmed = stays.filter(isConfirmed);
  const sleep = sleepSpans(confirmed, keys, cities, look);
  const placed = stays.map((stay) => ({ stay, nights: new Set(nightKeys(stay, look)), city: itemCity(stay, look) }));
  const rest = keys.map((key, i): NightStay | null => {
    if (sleep.some((s) => s.from <= i && i < s.to)) return null;
    const covering = placed.filter((p) => p.nights.has(key));
    const lost = covering.find((p) => isConfirmed(p.stay));
    if (lost) return { stay: lost.stay, city: null, unsure: false };
    const unsure = covering.find((p) => p.city) ?? covering[0];
    return unsure ? { stay: unsure.stay, city: unsure.city, unsure: true } : null;
  });
  const fallbackNights = rest.filter((n) => n && !n.unsure).length;
  if (!rest.some(Boolean)) return { sleep, fallbackNights };
  return { sleep: [...sleep, ...finishRuns(nightRuns(rest, keys, cities), keys)].sort((a, b) => a.from - b.from), fallbackNights };
}

function sleepSpans(stays: VisibleItem[], keys: string[], cities: string[], look: Lookups): SleepSpan[] {
  const placed = stays.map((stay) => ({ stay, nights: new Set(nightKeys(stay, look)), city: itemCity(stay, look), unsure: false }));
  const byNight = keys.map((key) => placed.find((p) => p.city && p.nights.has(key)) ?? placed.find((p) => p.nights.has(key)) ?? null);
  return finishRuns(nightRuns(byNight, keys, cities), keys);
}

type SleepRun = Omit<SleepSpan, "start" | "end" | "dates" | "checkOut" | "label">;

function nightRuns(byNight: (NightStay | null)[], keys: string[], cities: string[]): SleepRun[] {
  const runs: SleepRun[] = [];
  byNight.forEach((night, i) => {
    if (!night) return;
    const { stay, city, unsure } = night;
    const name = stay.stay?.propertyName ?? stay.title;
    const stayId = city && !unsure ? null : stay.id;
    const last = runs.at(-1);
    if (last && last.to === i && last.city === city && last.stayId === stayId && last.unsure === unsure) {
      last.to = i + 1;
      last.nights += 1;
      if (!last.stays.includes(name)) last.stays.push(name);
      last.draft = last.draft && !stay.booked;
      return;
    }
    runs.push({ key: `sleep:${keys[i]}`, from: i, to: i + 1, city, cityIndex: city ? cities.indexOf(city) : null, where: city ?? name, stayId, nights: 1, stays: [name], draft: !stay.booked, unsure });
  });
  return runs;
}

function finishRuns(runs: SleepRun[], keys: string[]): SleepSpan[] {
  return runs.map((run) => {
    const checkOut = dayLabel(DateTime.fromISO(keys[run.to - 1]).plus({ days: 1 }).toISODate());
    const dates = `${dayLabel(keys[run.from])} to ${checkOut}`;
    return { ...run, ...halfDays(run.from, run.to, keys.length), dates, checkOut, label: sleepingLine({ ...run, dates }) };
  });
}

export interface TransferGap {
  dayKey: string;
  from: string;
  to: string;
  change?: string;
}

export type GridMoves = Pick<TripView, "items"> & { notYours?: VisibleItem[] };

type Covered = (from: string, to: string, since: VisibleItem, item: VisibleItem) => boolean;

function walkGaps(anchors: VisibleItem[], look: Lookups, covered: Covered = () => false): TransferGap[] {
  const out: TransferGap[] = [];
  let current: { city: string; since: VisibleItem } | null = null;
  for (const item of anchors) {
    const startsIn = cityBefore(item, look);
    if (current && startsIn && differentCities(startsIn, current.city) && !covered(current.city, startsIn, current.since, item)) {
      out.push({ dayKey: look.dateKey(current.since.end), from: current.city, to: startsIn });
    }
    const endsIn = cityAfter(item, look);
    if (endsIn) current = { city: endsIn, since: item };
  }
  return out;
}

function changeGap(change: OpenChange, look: Lookups): TransferGap {
  const { before, after, leg } = change;
  const opens = look.dateKey(leg.via ? leg.via.end : before.end);
  const due = look.dateKey(leg.by ?? after.start);
  return { dayKey: opens < due ? opens : due, from: leg.from, to: leg.to, change: changeId(change) };
}

export function leavesLastStayMs(items: VisibleItem[], last: VisibleItem, look: Lookups = direct): number {
  const checkInMs = look.ms(last.start);
  const city = itemCity(last, look);
  const departures = items.filter((m) => isMove(m) && look.ms(m.start) >= checkInMs && sameCity(moveEnds(m, look).from, city)).map((m) => look.ms(m.start));
  return Math.min(look.ms(last.end), ...departures);
}

export interface EdgeGaps {
  opening: TransferGap[];
  closing: TransferGap[];
}

const movesFirst = (look: Lookups) => (a: VisibleItem, b: VisibleItem) => look.ms(a.start) - look.ms(b.start) || Number(isMove(b)) - Number(isMove(a));

export function edgeGaps(view: GridMoves, look: Lookups = direct): EdgeGaps {
  const anchors = view.items.filter((i) => isConfirmed(i) && (i.type === "stay" || i.type === "flight" || i.type === "transfer")).sort(movesFirst(look));
  const stays = cityStays(view.items, look);
  const last = stays.at(-1);
  if (!last) return { opening: walkGaps(anchors, look), closing: [] };
  const first = stays[0] ?? last;
  const firstMs = look.ms(first.start);
  const fromMs = leavesLastStayMs(view.items, last, look);
  const moves = { items: view.items, notYours: view.notYours ?? [] };
  const arrivesLate: Covered = (from, _to, since, item) => item.id === first.id && reachesFirstStay(moves, from, since, first, look);
  const movesOut: Covered = (_from, to, since, item) => since.id === last.id && leavesLastStay(moves, last, to, item, look);
  return {
    opening: walkGaps(anchors.filter((i) => look.ms(i.start) <= firstMs), look, arrivesLate),
    closing: walkGaps([last, ...anchors.filter((i) => i !== last && look.ms(i.start) >= fromMs)], look, movesOut),
  };
}

export function stayChangeGaps(view: GridMoves, look: Lookups = direct): TransferGap[] {
  return openChanges({ items: view.items, notYours: view.notYours ?? [] }, look).map((c) => changeGap(c, look));
}

function missingTransfers(view: GridMoves, look: Lookups = direct): TransferGap[] {
  const { opening, closing } = edgeGaps(view, look);
  return [...opening, ...stayChangeGaps(view, look), ...closing];
}

function clockParts(item: VisibleItem): { short: string; words: string } | null {
  const minutes = offsetAt(item.end.zone, item.end.at) - offsetAt(item.start.zone, item.start.at);
  if (minutes === 0) return null;
  const hours = Math.abs(minutes) / 60;
  const n = Number.isInteger(hours) ? String(hours) : hours.toFixed(1);
  return { short: `${minutes > 0 ? "+" : "\u2212"}${n}h`, words: `${minutes > 0 ? "forward" : "back"} ${n} ${n === "1" ? "hour" : "hours"}` };
}

function travelOn(key: string, items: VisibleItem[], gaps: TransferGap[], look: Lookups): TravelEntry[] {
  const out: TravelEntry[] = [];
  for (const i of items) {
    if (!isMove(i)) continue;
    const notSure = isConfirmed(i) ? [] : ["not sure yet"];
    const marks = { draft: !i.booked, ...(isConfirmed(i) ? {} : { unsure: true }) };
    if (i.type === "flight") {
      const to = flightCities(i).to ?? i.flight?.toAirport ?? "";
      const number = i.flight?.flightNumber || "Flight";
      if (look.dateKey(i.start) === key) {
        const leaves = formatClock(toLocal(i.start));
        out.push({ key: `dep:${i.id}`, itemId: i.id, kind: "departs", title: `${number} to ${to}`, time: [`leaves ${leaves}`, ...notSure].join(", "), headline: [`${number} departs ${leaves}`, ...notSure].join(", "), clocks: null, clockWords: null, ...marks });
      }
      if (look.dateKey(i.end) === key) {
        const clock = clockParts(i);
        const lands = formatClock(toLocal(i.end));
        const times = sameDayFlightTimes(i);
        const said = times ? { headline: [`${number} ${times.text}`, ...notSure].join(", "), spoken: [`${number} ${times.words}`, ...notSure].join(", ") } : { headline: [`${number} lands ${lands}`, ...notSure].join(", ") };
        out.push({ key: `arr:${i.id}`, itemId: i.id, kind: "lands", title: `Land in ${to}`, time: [lands, ...(clock ? [`clocks ${clock.short}`] : []), ...notSure].join(", "), ...said, clocks: clock?.short ?? null, clockWords: clock?.words ?? null, ...marks });
      }
    }
    if (i.type === "transfer" && look.dateKey(i.start) === key) {
      const time = [formatClock(toLocal(i.start)), ...notSure].join(", ");
      out.push({ key: `tr:${i.id}`, itemId: i.id, kind: "transfer", title: i.title, time, headline: `${i.title} ${time}`, clocks: null, clockWords: null, ...marks });
    }
  }
  const today = gaps.filter((g) => g.dayKey === key);
  for (const to of new Set(today.map((g) => g.to))) {
    const title = `No way to ${to} booked`;
    const changes = today.flatMap((g) => (g.to === to && g.change ? [g.change] : []));
    out.push({ key: `gap:${key}:${to}`, itemId: null, kind: "missing", title, time: null, headline: title, clocks: null, clockWords: null, ...(changes.length ? { changes } : {}) });
  }
  return out;
}

function plansOn(key: string, view: TripView, look: Lookups): PlanEntry[] {
  const plans = view.items
    .filter((i) => i.type === "plan" && isConfirmed(i) && look.dateKey(i.start) === key)
    .map((i) => ({ at: look.ms(i.start), entry: { key: `plan:${i.id}`, itemId: i.id, title: i.title.split(",")[0], time: formatClock(toLocal(i.start)), draft: !i.booked } }));
  const busy = view.busy
    .filter((b) => look.dateKey(b.start) === key)
    .map((b) => ({ at: look.ms(b.start), entry: { key: b.key, itemId: null, title: "Busy", time: formatClock(toLocal(b.start)) } }));
  return [...plans, ...busy].sort((a, b) => a.at - b.at).map((p) => p.entry);
}

export function routeOf(view: TripView, look: Lookups = direct): string[] {
  const stops: string[] = [];
  const add = (city: string | null) => {
    if (city && stops[stops.length - 1] !== city) stops.push(city);
  };
  for (const item of [...view.items].filter(isConfirmed).sort(byStartWith(look))) {
    if (item.type === "flight" || item.type === "transfer") {
      add(cityBefore(item, look));
      add(item.type === "flight" ? flightCities(item).to : (item.transfer?.toPlace?.city ?? itemCity(item, look)));
    } else if (item.type === "stay") {
      add(itemCity(item, look));
    }
  }
  return stops;
}

function nightMarks(plan: SleepPlan, keys: string[]): ("bed" | "plane" | null)[] {
  const bed = new Set(plan.stretches.flatMap((s) => s.nights));
  const plane = new Set(plan.planeNights.map((p) => p.night));
  return keys.map((k) => (bed.has(k) ? "bed" : plane.has(k) ? "plane" : null));
}

export interface OthersTravel {
  key: string;
  itemId: string;
  dayKey: string;
  names: string;
  travel: string | null;
  glance?: FlightTimes;
}

function othersOn(key: string, view: TripView, others: OthersTravel[]): TravelEntry[] {
  return others.flatMap((o) =>
    o.dayKey === key && o.travel
      ? [{ key: o.key, itemId: o.itemId, kind: "other" as const, title: o.travel, names: o.names, href: `/trips/${view.trip.id}/items/${o.itemId}`, time: null, headline: `${o.names} ${o.glance?.text ?? o.travel}`, ...(o.glance ? { spoken: `${o.names} ${o.glance.words}` } : {}), clocks: null, clockWords: null }]
      : [],
  );
}

export function buildTripGrid(view: TripView & GridMoves, nowMs: number, plan: SleepPlan, others: OthersTravel[] = [], dayKeys: string[] = []): TripGrid | null {
  const look = lookups();
  const own = buildDays(view, { lookups: look });
  const days = dayKeys.length ? dayKeys.map((key) => own.find((d) => d.key === key) ?? { key, place: null }) : own;
  if (!days.length) return null;
  const keys = days.map((d) => d.key);
  const items = [...view.items].sort(byStartWith(look));
  const stays = items.filter((i) => i.type === "stay");
  const known = stayCities(view, look);
  const cities = [...known, ...unsureCities(stays, known, look)];
  const { sleep, fallbackNights } = sleepRow(stays, keys, cities, look);
  const gaps = missingTransfers({ items, notYours: view.notYours }, look);
  const todayKey = DateTime.fromMillis(nowMs, { zone: whereAt(nowMs, items, view.homeZone, look).zone }).toISODate();

  const unsure: UnsureSpan[] = items
    .filter((i) => i.type === "stay" && !isConfirmed(i))
    .flatMap((i) => {
      const nights = nightKeys(i, look).map((k) => keys.indexOf(k)).filter((n) => n >= 0);
      if (!nights.length) return [];
      return [{ key: `unsure:${i.id}`, itemId: i.id, from: nights[0], to: nights[nights.length - 1] + 1, title: i.title }];
    });

  return {
    days: days.map((d, i) => {
      const dt = DateTime.fromISO(d.key);
      const previous = i > 0 ? DateTime.fromISO(keys[i - 1]) : null;
      return {
        key: d.key,
        weekday: dt.toFormat("ccc", { locale: "en-US" }),
        day: String(dt.day),
        month: !previous || previous.month !== dt.month ? dt.toFormat("LLL", { locale: "en-US" }) : null,
        place: d.place,
        today: d.key === todayKey,
      };
    }),
    sleep,
    travel: keys.map((k) => [...travelOn(k, items, gaps, look), ...othersOn(k, view, others)]),
    plans: keys.map((k) => plansOn(k, view, look)),
    unsure,
    nights: nightMarks(plan, keys),
    cities,
    route: routeOf(view, look),
    fallbackNights,
  };
}

export function pickDay(days: Pick<GridDay, "key" | "today">[], requested: string | null): string | null {
  if (requested && days.some((d) => d.key === requested)) return requested;
  return days.find((d) => d.today)?.key ?? days[0]?.key ?? null;
}

export interface TripSpan {
  dates: string;
  countdown: string | null;
  planning: boolean;
}

export function spanText(span: TripSpan): string {
  if (span.planning) return `Planning, ${span.dates}`;
  return span.countdown ? `${span.dates} · ${span.countdown}` : span.dates;
}

export interface TripBounds {
  start: ZonedTime;
  end: ZonedTime;
}

export function tripBounds(items: VisibleItem[]): TripBounds | null {
  if (!items.length) return null;
  const first = items.reduce((a, b) => (instantMs(b.start) < instantMs(a.start) ? b : a));
  const last = items.reduce((a, b) => (instantMs(b.end) > instantMs(a.end) ? b : a));
  return { start: first.start, end: last.end };
}

export function formatTripDates(bounds: TripBounds): string {
  const first = toLocal(bounds.start);
  const last = toLocal(bounds.end);
  return first.month === last.month ? `${first.toFormat("LLL d")} to ${last.day}` : `${first.toFormat("LLL d")} to ${last.toFormat("LLL d")}`;
}

export function tripSpan(view: TripView, nowMs: number): TripSpan | null {
  const items = [...view.items].sort(byStart);
  const bounds = tripBounds(items);
  if (!bounds) return null;
  const dates = formatTripDates(bounds);
  if (items.every((item) => !item.booked)) return { dates, countdown: null, planning: true };
  const startMs = instantMs(bounds.start);
  const endMs = instantMs(bounds.end);
  if (nowMs < startMs) {
    const days = Math.ceil((startMs - nowMs) / 86400_000);
    return { dates, countdown: days === 1 ? "You leave tomorrow" : `You leave in ${days} days`, planning: false };
  }
  if (nowMs <= endMs) {
    const where = whereAt(nowMs, items, view.homeZone);
    return { dates, countdown: where.kind === "air" ? "You're in the air" : where.city ? `You're in ${where.city}` : null, planning: false };
  }
  return { dates, countdown: null, planning: false };
}

export interface StripDay {
  key: string;
  weekday: string;
  day: string;
  month: string | null;
  tone: number | null;
  city: string | null;
  busy: boolean;
  needsAttention: boolean;
  today: boolean;
}

export function dayStrip(grid: TripGrid): StripDay[] {
  return grid.days.map((d, i) => {
    const night = grid.sleep.find((s) => s.from <= i && i < s.to) ?? null;
    return {
      key: d.key,
      weekday: d.weekday,
      day: d.day,
      month: d.month,
      tone: night ? toneOf(night) : null,
      city: night ? night.where : null,
      busy: grid.plans[i].length > 0 || grid.travel[i].some((t) => t.kind !== "missing" && t.kind !== "other"),
      needsAttention: grid.travel[i].some((t) => t.kind === "missing") || grid.unsure.some((u) => u.from <= i && i < u.to),
      today: d.today,
    };
  });
}

export interface UpNextEntry {
  key: string;
  itemId: string;
  dayKey: string;
  date: string;
  time: string;
  title: string;
  place: string | null;
  inHowLong: string;
  draft: boolean;
}

export function upNext(view: TripView, nowMs: number, count = 3): UpNextEntry[] {
  const entries = view.items
    .filter((i) => isConfirmed(i) && instantMs(i.end) > nowMs)
    .flatMap((i) => {
      const at = (t: VisibleItem["start"]) => ({ dayKey: localDateKey(t), date: toLocal(t).toFormat("ccc LLL d", { locale: "en-US" }), time: formatClock(toLocal(t)), ms: instantMs(t) });
      if (i.type === "flight") {
        return [{ ...at(i.start), key: `up:${i.id}`, itemId: i.id, title: `${i.flight?.flightNumber || "Flight"} to ${flightCities(i).to ?? i.flight?.toAirport ?? ""}`, place: flightCities(i).from, draft: !i.booked }];
      }
      if (i.type === "stay") {
        const name = i.stay?.propertyName ?? i.title;
        const out = [];
        if (instantMs(i.start) > nowMs) out.push({ ...at(i.start), key: `in:${i.id}`, itemId: i.id, title: `Check in: ${name}`, place: itemCity(i), draft: !i.booked });
        out.push({ ...at(i.end), key: `out:${i.id}`, itemId: i.id, title: `Check out: ${name}`, place: itemCity(i), draft: !i.booked });
        return out;
      }
      return [{ ...at(i.start), key: `up:${i.id}`, itemId: i.id, title: i.title.split(",")[0], place: itemCity(i), draft: !i.booked }];
    })
    .filter((e) => e.ms > nowMs)
    .sort((a, b) => a.ms - b.ms)
    .slice(0, count);
  return entries.map(({ ms, ...e }) => ({ ...e, inHowLong: formatTimeUntil(nowMs, ms) }));
}

export interface PhoneCheck {
  anchor: string;
  sentence: string;
  dayKey: string;
}

const NOT_ON_A_DAY: ReadonlySet<string> = new Set(["city_change_no_transport", "nowhere_to_sleep"]);
const LAST_DAY: ReadonlySet<string> = new Set(["overlapping_stays", "likely_duplicate_stay", "stay_after_leaving", "no_base_gap"]);

export function phoneChecks(view: Pick<TripView, "items">, findings: { anchor: string; kind: string; sentence: string; itemIds: string[] }[]): PhoneCheck[] {
  const out: PhoneCheck[] = [];
  for (const f of findings) {
    if (NOT_ON_A_DAY.has(f.kind)) continue;
    const days = f.itemIds.flatMap((id) => view.items.filter((i) => i.id === id).map((i) => localDateKey(i.start))).sort();
    const dayKey = LAST_DAY.has(f.kind) ? days.at(-1) : days[0];
    if (dayKey) out.push({ anchor: f.anchor, sentence: f.sentence, dayKey });
  }
  return out;
}

export function firstClause(sentence: string): string {
  return (sentence.split(/[.:;]\s|[.:;]$/)[0] ?? sentence).trim();
}

export type OverviewNight = "city" | "plane" | "unbooked" | "none";

export interface OverviewLine {
  kind: "travel" | "transfer" | "check" | "plans" | "free";
  text: string;
  clocks: string | null;
}

export interface OverviewRow {
  key: string;
  date: string;
  today: boolean;
  night: OverviewNight;
  city: string | null;
  cityIndex: number | null;
  morningCityIndex: number | null;
  bar: [BarHalf, BarHalf];
  sleeping: string | null;
  line: OverviewLine;
  more: number;
  checkAnchor: string | null;
  label: string;
}

export type BarHalf = { tone: number; first: boolean; last: boolean } | null;

function barHalves(spans: (SleepSpan | null)[]): BarHalf[] {
  const runs = spans.map((span) => (span ? (span.cityIndex ?? span.key) : null));
  return spans.map((span, i) => (span ? { tone: toneOf(span), first: runs[i - 1] !== runs[i], last: runs[i + 1] !== runs[i] } : null));
}

export type OverviewPhase = "before" | "during" | "after";

export interface PhoneOverview {
  rows: OverviewRow[];
  phase: OverviewPhase;
  start: number;
  visible: number;
}

export const OVERVIEW_DAYS = 7;

const plansText = (n: number) => (n === 0 ? "Free day" : n === 1 ? "1 plan" : `${n} plans`);

interface Candidate {
  line: OverviewLine;
  spoken?: string;
  words: string | null;
  anchor: string | null;
}

function candidatesFor(grid: TripGrid, i: number, checks: PhoneCheck[], gapAnchors: Record<string, string>): Candidate[] {
  const travel = grid.travel[i];
  const flights = travel.filter((t) => t.kind === "departs" || t.kind === "lands");
  const landed = new Set(flights.filter((t) => t.kind === "lands").map((t) => t.itemId));
  const flightLines: Candidate[] = flights
    .filter((t) => !(t.kind === "departs" && landed.has(t.itemId)))
    .map((t) => ({ line: { kind: "travel" as const, text: t.headline, clocks: t.clocks }, spoken: t.spoken, words: t.clockWords, anchor: null }));
  const transfers: Candidate[] = travel.filter((t) => t.kind === "transfer").map((t) => ({ line: { kind: "transfer" as const, text: t.headline, clocks: null }, words: null, anchor: null }));
  const gaps: Candidate[] = travel.filter((t) => t.kind === "missing").map((t) => ({ line: { kind: "check" as const, text: t.headline, clocks: null }, words: null, anchor: gapAnchors[t.key] ?? null }));
  const found: Candidate[] = checks.filter((c) => c.dayKey === grid.days[i].key).map((c) => ({ line: { kind: "check" as const, text: firstClause(c.sentence), clocks: null }, words: null, anchor: c.anchor }));
  const others: Candidate[] = travel.filter((t) => t.kind === "other").map((t) => ({ line: { kind: "travel" as const, text: t.headline, clocks: null }, spoken: t.spoken, words: null, anchor: null }));
  return [...flightLines, ...transfers, ...gaps, ...found, ...others];
}

export function phoneOverview(grid: TripGrid, checks: PhoneCheck[], todayKey: string, gapAnchors: Record<string, string> = {}): PhoneOverview {
  const lastIndex = grid.days.length - 1;
  const nightOf = (i: number) => grid.sleep.find((s) => s.from <= i && i < s.to) ?? null;
  const halves = barHalves(grid.days.flatMap((_, i) => [nightOf(i - 1), nightOf(i)]));
  const rows = grid.days.map((d, i): OverviewRow => {
    const span = nightOf(i);
    const morning = nightOf(i - 1);
    const night: OverviewNight = span ? "city" : grid.nights[i] === "plane" ? "plane" : grid.nights[i] === "bed" && i < lastIndex ? "unbooked" : "none";
    const candidates = candidatesFor(grid, i, checks, gapAnchors);
    const first = candidates[0];
    const line: OverviewLine = first ? first.line : { kind: grid.plans[i].length ? "plans" : "free", text: plansText(grid.plans[i].length), clocks: null };
    const date = DateTime.fromISO(d.key).toFormat("ccc LLL d", { locale: "en-US" });
    const until = span ? `${span.where} until ${span.checkOut}${span.unsure ? ", not sure yet" : ""}` : null;
    const sleeping = night === "city" && span ? `sleeping in ${until}` : night === "plane" ? "night on the plane" : night === "unbooked" ? "nowhere booked to sleep" : null;
    const spoken = [first ? (first.spoken ?? first.line.text) : line.text, first?.words ? `clocks ${first.words}` : null].filter(Boolean).join(", ");
    return {
      key: d.key,
      date,
      today: d.today,
      night,
      city: span ? span.where : null,
      cityIndex: span ? span.cityIndex : null,
      morningCityIndex: morning ? morning.cityIndex : null,
      bar: [halves[2 * i], halves[2 * i + 1]],
      sleeping: until,
      line,
      more: Math.max(0, candidates.length - 1),
      checkAnchor: first?.line.kind === "check" ? first.anchor : null,
      label: [date, d.today ? "today" : null, sleeping, spoken, candidates.length > 1 ? `and ${candidates.length - 1} more` : null].filter(Boolean).join(", "),
    };
  });
  const todayIndex = grid.days.findIndex((d) => d.today);
  if (todayIndex >= 0) return { rows, phase: "during", start: todayIndex, visible: Math.min(OVERVIEW_DAYS, rows.length - todayIndex) };
  if (todayKey > grid.days[lastIndex].key) return { rows, phase: "after", start: 0, visible: 0 };
  return { rows, phase: "before", start: 0, visible: Math.min(OVERVIEW_DAYS, rows.length) };
}

export function drawnOnOverview(overview: PhoneOverview): Set<string> {
  const drawn = new Set<string>();
  for (const row of overview.rows.slice(overview.start, overview.start + overview.visible)) if (row.checkAnchor) drawn.add(row.checkAnchor);
  return drawn;
}
