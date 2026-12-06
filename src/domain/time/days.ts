import { DateTime } from "./luxon";
import type { BusyBlock, TripView, VisibleItem } from "../visibility/project";
import type { Location, Zone } from "../types";
import { buildFlightCard, flightCities, flightLabel, type FlightCard } from "./flight-card";
import { formatClock, formatDayHeader, homeReference, toLocal } from "./format";
import { direct, lookups, type Lookups } from "./lookups";
import { leadMs, minutesMs } from "../timeline/travel-times";
import { differentCities, sameCity } from "./places";
import { propertyTitle, sameProperty } from "../places/property";
import { sharesTraveler } from "../people/share";
import type { Perspective } from "../people/personal";

export interface Whereabouts {
  kind: "air" | "ground";
  city: string | null;
  zone: Zone;
}

export function itemCity(item: VisibleItem, look: Lookups = direct): string | null {
  if (item.type === "flight") return flightCities(item).to;
  if (item.location?.city) return item.location.city;
  const text = [item.location?.address, item.location?.name].filter(Boolean).join(", ");
  return text ? look.placeCity(text) : null;
}

export const isMove = (item: VisibleItem) => item.type === "flight" || item.type === "transfer";

function readPlaceCity(place: Location | undefined, look: Lookups): string | null {
  if (!place) return null;
  const typed = place.city ? look.placeCity(place.city) : null;
  if (typed) return typed;
  const text = [place.address, place.name].filter(Boolean).join(", ");
  return text ? look.placeCity(text) : null;
}

export function moveEnds(item: VisibleItem, look: Lookups = direct): { from: string | null; to: string | null } {
  if (item.type === "flight") return flightCities(item);
  return { from: readPlaceCity(item.transfer?.fromPlace, look), to: readPlaceCity(item.transfer?.toPlace, look) };
}

export function cityAfter(item: VisibleItem, look: Lookups = direct): string | null {
  if (item.type === "flight") return flightCities(item).to;
  if (item.type === "transfer") return readPlaceCity(item.transfer?.toPlace, look) ?? item.transfer?.toPlace?.city ?? itemCity(item, look);
  return itemCity(item, look);
}

export function cityBefore(item: VisibleItem, look: Lookups = direct): string | null {
  if (item.type === "flight") return flightCities(item).from;
  if (item.type === "transfer") return readPlaceCity(item.transfer?.fromPlace, look) ?? item.transfer?.fromPlace?.city ?? itemCity(item, look);
  return itemCity(item, look);
}

function arrivals(items: VisibleItem[], look: Lookups) {
  return items
    .filter((i) => i.type === "flight" || i.type === "transfer")
    .map((i) => ({
      at: look.ms(i.end),
      zone: i.end.zone,
      city: i.type === "flight" ? flightCities(i).to : (i.transfer?.toPlace?.city ?? itemCity(i, look)),
    }));
}

export function whereAt(atMs: number, items: VisibleItem[], homeZone: Zone, look: Lookups = direct): Whereabouts {
  const flying = items.find((i) => i.type === "flight" && look.ms(i.start) <= atMs && atMs < look.ms(i.end));
  if (flying) return { kind: "air", city: flightCities(flying).from, zone: flying.start.zone };

  const lastArrival = arrivals(items, look)
    .filter((a) => a.at <= atMs)
    .sort((a, b) => b.at - a.at)[0];
  const stay = items
    .filter((i) => i.type === "stay" && itemCity(i, look) !== null && look.ms(i.start) <= atMs && atMs < look.ms(i.end))
    .sort((a, b) => look.ms(b.start) - look.ms(a.start))[0];

  if (stay && (!lastArrival || look.ms(stay.start) > lastArrival.at)) {
    return { kind: "ground", city: itemCity(stay, look), zone: stay.start.zone };
  }
  if (lastArrival) return { kind: "ground", city: lastArrival.city, zone: lastArrival.zone };
  return { kind: "ground", city: null, zone: homeZone };
}

export type DayEntry =
  | { kind: "flight"; at: string; itemId: string; card: FlightCard }
  | { kind: "arrival"; at: string; itemId: string; time: string; text: string; label: string }
  | { kind: "in_air"; at: string; itemId: string; text: string }
  | { kind: "check_in" | "check_out"; at: string; itemId: string; time: string; text: string; place: string | null; home: string | null; lead: string | null; note: string | null }
  | { kind: "event"; at: string; itemId: string; time: string; title: string; place: string | null; home: string | null; itemType: "plan" | "transfer" }
  | { kind: "busy"; at: string; key: string; time: string }
  | { kind: "other"; at: string; itemId: string; time: string; names: string; rest: string }
  | { kind: "staying"; at: string; itemId: string; title: string; place: string | null };

export interface OthersInDays {
  lines: { itemId: string; dayKey: string; at: string; time: string; names: string; rest: string }[];
  staying: { itemId: string; dayKey: string; at: string; title: string; place: string | null } | null;
}

export interface Day {
  key: string;
  header: string;
  place: string | null;
  entries: DayEntry[];
  summary: string | null;
  isFree: boolean;
}

function placeLine(item: VisibleItem, look: Lookups): string | null {
  const city = itemCity(item, look);
  const name = item.location?.name && item.location.name !== item.title ? item.location.name : null;
  return [name, city].filter(Boolean).join(", ") || null;
}

function entriesFor(item: VisibleItem, look: Lookups, tripHomeZone: Zone, homeLabel?: string, withoutHome = false): { day: string; entry: DayEntry }[] {
  const homeZone = withoutHome ? null : tripHomeZone;
  const out: { day: string; entry: DayEntry }[] = [];
  const startDay = look.dateKey(item.start);
  const endDay = look.dateKey(item.end);
  const startTime = formatClock(toLocal(item.start));
  const endTime = formatClock(toLocal(item.end));

  if (item.type === "flight") {
    out.push({ day: startDay, entry: { kind: "flight", at: item.start.at, itemId: item.id, card: buildFlightCard(item, homeZone, homeLabel) } });
    if (endDay !== startDay) {
      let d = DateTime.fromISO(startDay).plus({ days: 1 });
      while (d.toISODate() < endDay) {
        out.push({ day: d.toISODate(), entry: { kind: "in_air", at: item.start.at, itemId: item.id, text: "In the air for the rest of the day" } });
        d = d.plus({ days: 1 });
      }
      const from = flightCities(item).from;
      out.push({
        day: endDay,
        entry: { kind: "arrival", at: item.end.at, itemId: item.id, time: endTime, text: from ? `Landed from ${from}` : "Landed", label: flightLabel(item) },
      });
    }
    return out;
  }

  if (item.type === "stay") {
    const place = itemCity(item, look);
    out.push({
      day: startDay,
      entry: {
        kind: "check_in", at: item.start.at, itemId: item.id,
        time: startTime,
        text: `${item.startIsEstimated ? `Check in from ${startTime}` : "Check in"}: ${item.title}`,
        place, home: homeReference(item.start, homeZone, homeLabel), lead: null, note: null,
      },
    });
    out.push({
      day: endDay,
      entry: {
        kind: "check_out", at: item.end.at, itemId: item.id,
        time: endTime,
        text: `${item.endIsEstimated ? `Check out by ${endTime}` : "Check out"}: ${item.title}`,
        place, home: homeReference(item.end, homeZone, homeLabel), lead: null, note: null,
      },
    });
    return out;
  }

  out.push({
    day: startDay,
    entry: {
      kind: "event", at: item.start.at, itemId: item.id, time: startTime, title: item.title,
      place: placeLine(item, look), home: homeReference(item.start, homeZone, homeLabel), itemType: item.type,
    },
  });
  return out;
}

function busyEntry(b: BusyBlock, look: Lookups): { day: string; entry: DayEntry } {
  return { day: look.dateKey(b.start), entry: { kind: "busy", at: b.start.at, key: b.key, time: formatClock(toLocal(b.start)) } };
}


function departurePhrase(departure: VisibleItem): string {
  if (departure.type !== "flight") return departure.title;
  const to = flightCities(departure).to;
  return `fly ${departure.flight?.flightNumber || "a flight"}${to ? ` to ${to}` : ""}`;
}

function airportMinutes(stay: VisibleItem): number | null {
  const minutes = stay.stay?.timeToAirportMinutes;
  return typeof minutes === "number" && minutes > 0 ? minutes : null;
}

function leaveMs(stay: VisibleItem, departure: VisibleItem, look: Lookups): number {
  if (departure.type !== "flight") return look.ms(departure.start);
  return look.ms(departure.start) - leadMs(departure) - minutesMs(airportMinutes(stay) ?? 0);
}

function checkOutWords(stay: VisibleItem, departure: VisibleItem, look: Lookups): { text: string; note: string } {
  const note = `Check-out is ${stay.endIsEstimated ? "usually " : ""}by ${formatClock(toLocal(stay.end))}`;
  if (departure.type === "flight" && airportMinutes(stay) !== null) {
    const leave = DateTime.fromMillis(leaveMs(stay, departure, look), { zone: departure.start.zone });
    return { text: `Check out of ${stay.title} before you leave, around ${formatClock(leave)}`, note };
  }
  return { text: `Check out of ${stay.title} before you leave${departure.type === "flight" ? " for the airport" : ""}`, note };
}

function checkInWords(stay: VisibleItem, arrival: VisibleItem, look: Lookups): { text: string; lead: string | null } {
  if (look.ms(arrival.end) >= look.ms(stay.start)) return { text: `Check in at ${stay.title}`, lead: "after" };
  return { text: stay.startIsEstimated ? `Check in at ${stay.title}, usually from ${formatClock(toLocal(stay.start))}` : `Check in at ${stay.title}`, lead: null };
}

const isEntryOf = (itemId: string, kinds: DayEntry["kind"][]) => (e: DayEntry) => "itemId" in e && e.itemId === itemId && kinds.includes(e.kind);
const MOVE_KINDS: DayEntry["kind"][] = ["flight", "arrival", "event"];

function moveNextTo(entries: DayEntry[], moving: (e: DayEntry) => boolean, anchor: (e: DayEntry) => boolean, side: "before" | "after"): DayEntry[] {
  const from = entries.findIndex(moving);
  const at = entries.findIndex(anchor);
  if (from < 0 || at < 0 || (side === "before" ? from < at : from > at)) return entries;
  const rest = entries.filter((_, i) => i !== from);
  const target = rest.findIndex(anchor) + (side === "after" ? 1 : 0);
  return [...rest.slice(0, target), entries[from], ...rest.slice(target)];
}

export function inTravelOrder(key: string, entries: DayEntry[], items: VisibleItem[], look: Lookups = direct): { entries: DayEntry[]; summary: string | null } {
  const stays = items.filter((i) => i.type === "stay");
  const departures = items.filter((i) => isMove(i) && look.dateKey(i.start) === key).sort((a, b) => look.ms(a.start) - look.ms(b.start));
  const leaving = stays.flatMap((stay) => {
    const departure = look.dateKey(stay.end) === key ? departures.find((d) => sameCity(cityBefore(d, look), itemCity(stay, look))) : undefined;
    return departure && look.ms(stay.end) >= leaveMs(stay, departure, look) ? [{ stay, departure }] : [];
  });
  if (!leaving.length) return { entries, summary: null };
  const arrivals = items.filter((i) => isMove(i) && look.dateKey(i.end) === key).sort((a, b) => look.ms(b.end) - look.ms(a.end));
  const arriving = stays.flatMap((stay) => {
    const arrival = look.dateKey(stay.start) === key ? arrivals.find((a) => sameCity(cityAfter(a, look), itemCity(stay, look))) : undefined;
    return arrival ? [{ stay, arrival }] : [];
  });
  let out = entries.map((e): DayEntry => {
    if (e.kind === "check_out") {
      const leave = leaving.find((l) => l.stay.id === e.itemId);
      return leave ? { ...e, ...checkOutWords(leave.stay, leave.departure, look), lead: "" } : e;
    }
    if (e.kind === "check_in") {
      const come = arriving.find((a) => a.stay.id === e.itemId);
      return come ? { ...e, ...checkInWords(come.stay, come.arrival, look) } : e;
    }
    return e;
  });
  for (const { stay, departure } of leaving) out = moveNextTo(out, isEntryOf(stay.id, ["check_out"]), isEntryOf(departure.id, MOVE_KINDS), "before");
  for (const { stay, arrival } of arriving) out = moveNextTo(out, isEntryOf(stay.id, ["check_in"]), isEntryOf(arrival.id, MOVE_KINDS), "after");
  const indexOf = (match: (e: DayEntry) => boolean) => out.findIndex(match);
  const story = leaving.flatMap(({ stay, departure }) => {
    const checkOut = indexOf(isEntryOf(stay.id, ["check_out"]));
    const leaves = indexOf(isEntryOf(departure.id, MOVE_KINDS));
    const next = arriving.find((a) => indexOf(isEntryOf(a.stay.id, ["check_in"])) > leaves);
    return checkOut >= 0 && checkOut < leaves && next ? [`Check out of ${stay.title}, ${departurePhrase(departure)}, check in at ${next.stay.title}.`] : [];
  });
  return { entries: out, summary: story[0] ?? null };
}

export interface Handover {
  before: VisibleItem;
  after: VisibleItem;
}

export type HandoverScope = "link" | "trip" | readonly string[];

export function handoverScope(view: Pick<TripView, "permissions" | "travelers"> & { perspective?: Pick<Perspective, "travelerIds"> }, travelerIds?: readonly string[]): HandoverScope {
  if (view.permissions.role === "link") return "link";
  const ids = travelerIds?.length ? travelerIds : (view.perspective?.travelerIds ?? []);
  if (ids.length) return ids;
  return view.travelers.length ? view.travelers.map((t) => t.id) : "trip";
}

function travelersIn(stay: VisibleItem, scope: "trip" | readonly string[]): string {
  if (scope === "trip") return [...stay.travelerIds].sort().join(",");
  return (stay.travelerIds.length ? stay.travelerIds.filter((t) => scope.includes(t)) : [...scope]).sort().join(",");
}

function sameTravelers(a: VisibleItem, b: VisibleItem, scope: HandoverScope): boolean {
  if (scope === "link") return false;
  const on = travelersIn(a, scope);
  return (scope === "trip" || on !== "") && on === travelersIn(b, scope);
}

function movesAway(a: VisibleItem, b: VisibleItem, moves: VisibleItem[], look: Lookups): boolean {
  const here = itemCity(a, look) ?? itemCity(b, look);
  const day = look.dateKey(a.end);
  const onDay = (ms: number) => DateTime.fromMillis(ms, { zone: a.end.zone }).toISODate() === day;
  const shared = moves.filter((m) => sharesTraveler(m, a) && sharesTraveler(m, b));
  const comesBack = (afterMs: number) => shared.some((r) => look.ms(r.start) > afterMs && onDay(look.ms(r.end)) && sameCity(cityAfter(r, look), here));
  return shared.some((m) => {
    const startMs = look.ms(m.start);
    const beforeCheckIn = startMs <= look.ms(b.start);
    if (!onDay(startMs) || (!beforeCheckIn && itemCity(b, look) !== null) || differentCities(cityBefore(m, look), here) || sameCity(cityAfter(m, look), here)) return false;
    return !comesBack(startMs);
  });
}

export function sameHotelHandover(a: VisibleItem, b: VisibleItem, scope: HandoverScope, moves: VisibleItem[], look: Lookups = direct): boolean {
  if (a.type !== "stay" || b.type !== "stay" || look.ms(a.start) >= look.ms(b.start) || look.dateKey(a.end) !== look.dateKey(b.start)) return false;
  return sameTravelers(a, b, scope) && !differentCities(itemCity(a, look), itemCity(b, look)) && sameProperty(a, b) && !movesAway(a, b, moves, look);
}

export function sameHotelHandovers(items: VisibleItem[], scope: HandoverScope, look: Lookups = direct): Handover[] {
  const stays = items.filter((i) => i.type === "stay").sort((x, y) => look.ms(x.start) - look.ms(y.start));
  const moves = items.filter(isMove);
  const taken = new Set<string>();
  const out: Handover[] = [];
  for (const after of stays) {
    const before = stays.filter((s) => !taken.has(s.id) && sameHotelHandover(s, after, scope, moves, look)).at(-1);
    if (!before) continue;
    taken.add(before.id);
    out.push({ before, after });
  }
  return out;
}

function asOneStay(entries: DayEntry[], handovers: Handover[]): DayEntry[] {
  return entries.flatMap((e): DayEntry[] => {
    if (e.kind === "check_in" && handovers.some((h) => h.after.id === e.itemId)) return [];
    const h = e.kind === "check_out" ? handovers.find((x) => x.before.id === e.itemId) : undefined;
    if (!h || e.kind !== "check_out") return [e];
    return [{ ...e, kind: "check_in", itemId: h.after.id, text: `Staying on at ${propertyTitle(h.after)} (next booking)`, lead: "", note: null }];
  });
}

export function filterByTravelers(items: VisibleItem[], travelerIds?: string[]): VisibleItem[] {
  if (!travelerIds?.length) return items;
  return items.filter((i) => i.travelerIds.some((t) => travelerIds.includes(t)));
}

function othersPlaced(others: OthersInDays | undefined): { day: string; entry: DayEntry }[] {
  if (!others) return [];
  const lines = others.lines.map((l) => ({ day: l.dayKey, entry: { kind: "other" as const, at: l.at, itemId: l.itemId, time: l.time, names: l.names, rest: l.rest } }));
  const s = others.staying;
  return s ? [...lines, { day: s.dayKey, entry: { kind: "staying" as const, at: s.at, itemId: s.itemId, title: s.title, place: s.place } }] : lines;
}

export function buildDays(view: TripView & { perspective?: Pick<Perspective, "travelerIds"> }, opts: { travelerIds?: string[]; homeLabel?: string; homeReferences?: boolean; others?: OthersInDays; lookups?: Lookups } = {}): Day[] {
  const look = opts.lookups ?? lookups();
  const items = filterByTravelers(view.items, opts.travelerIds);
  const placed = [...items.flatMap((i) => entriesFor(i, look, view.homeZone, opts.homeLabel, opts.homeReferences === false)), ...view.busy.map((b) => busyEntry(b, look)), ...othersPlaced(opts.others)];
  if (!placed.length) return [];

  const keys = placed.map((p) => p.day).sort();
  const first = DateTime.fromISO(keys[0]);
  const last = DateTime.fromISO(keys[keys.length - 1]);
  const byDay = new Map<string, DayEntry[]>();
  for (const p of placed) byDay.set(p.day, [...(byDay.get(p.day) ?? []), p.entry]);

  const days: Day[] = [];
  const handovers = sameHotelHandovers(items, handoverScope(view, opts.travelerIds), look);
  let zone: Zone = view.homeZone;
  for (let d = first; d <= last; d = d.plus({ days: 1 })) {
    const key = d.toISODate();
    const byClock = (byDay.get(key) ?? []).sort((a, b) => {
      if (a.kind === "arrival" && b.kind !== "arrival") return -1;
      if (b.kind === "arrival" && a.kind !== "arrival") return 1;
      return look.ms(a.at) - look.ms(b.at);
    });
    const handingOver = new Set(handovers.filter((h) => look.dateKey(h.before.end) === key).flatMap((h) => [h.before.id, h.after.id]));
    const ordered = inTravelOrder(key, byClock, items.filter((i) => !handingOver.has(i.id)), look);
    const [entries, summary] = [asOneStay(ordered.entries, handovers), ordered.summary];
    const noon = DateTime.fromISO(`${key}T12:00`, { zone }).toMillis();
    const where = whereAt(noon, items, view.homeZone, look);
    zone = where.zone;

    const departures = items
      .filter((i) => i.type === "flight" && look.dateKey(i.start) === key)
      .sort((a, b) => look.ms(a.start) - look.ms(b.start));
    let place = where.city;
    if (departures.length) {
      const from = flightCities(departures[0]).from;
      const to = flightCities(departures[departures.length - 1]).to;
      place = from && to ? `${from} to ${to}` : place;
    }

    days.push({ key, header: formatDayHeader(d), place, entries, summary, isFree: entries.length === 0 });
  }
  return days;
}

export interface DayGroup {
  key: string;
  keys: string[];
  header: string;
  place: string | null;
  entries: DayEntry[];
  summary: string | null;
  isFree: boolean;
}

export function groupFreeDays(days: Day[]): DayGroup[] {
  const groups: DayGroup[] = [];
  for (const day of days) {
    const last = groups.at(-1);
    if (day.isFree && last?.isFree && last.place === day.place) {
      last.keys.push(day.key);
      last.header = `${last.header.split(" to ")[0]} to ${day.header}`;
      continue;
    }
    groups.push({ key: day.key, keys: [day.key], header: day.header, place: day.place, entries: day.entries, summary: day.summary, isFree: day.isFree });
  }
  return groups;
}
