import { DateTime } from "./luxon";
import type { BusyBlock, TripView, VisibleItem } from "../visibility/project";
import type { Zone } from "../types";
import { buildFlightCard, flightCities, flightLabel, type FlightCard } from "./flight-card";
import { formatClock, formatDayHeader, homeReference, instantMs, localDateKey, toLocal } from "./format";
import { memo } from "./memo";
import { resolvePlace } from "./resolve-place";
import { leadMs, minutesMs } from "../timeline/travel-times";

export interface Whereabouts {
  kind: "air" | "ground";
  city: string | null;
  zone: Zone;
}

const cityIn = memo(
  1000,
  (text: string) => text,
  (text: string): string | null => {
    const r = resolvePlace({ address: text });
    return r.status === "unknown" ? null : r.city;
  },
);

export function itemCity(item: VisibleItem): string | null {
  if (item.type === "flight") return flightCities(item).to;
  if (item.location?.city) return item.location.city;
  const text = [item.location?.address, item.location?.name].filter(Boolean).join(", ");
  return text ? cityIn(text) : null;
}

export function cityAfter(item: VisibleItem): string | null {
  if (item.type === "flight") return flightCities(item).to;
  if (item.type === "transfer") return item.transfer?.toPlace?.city ?? itemCity(item);
  return itemCity(item);
}

export function cityBefore(item: VisibleItem): string | null {
  if (item.type === "flight") return flightCities(item).from;
  if (item.type === "transfer") return item.transfer?.fromPlace?.city ?? itemCity(item);
  return itemCity(item);
}

function arrivals(items: VisibleItem[]) {
  return items
    .filter((i) => i.type === "flight" || i.type === "transfer")
    .map((i) => ({
      at: instantMs(i.end),
      zone: i.end.zone,
      city: i.type === "flight" ? flightCities(i).to : (i.transfer?.toPlace?.city ?? itemCity(i)),
    }));
}

export function whereAt(atMs: number, items: VisibleItem[], homeZone: Zone): Whereabouts {
  const flying = items.find((i) => i.type === "flight" && instantMs(i.start) <= atMs && atMs < instantMs(i.end));
  if (flying) return { kind: "air", city: flightCities(flying).from, zone: flying.start.zone };

  const lastArrival = arrivals(items)
    .filter((a) => a.at <= atMs)
    .sort((a, b) => b.at - a.at)[0];
  const stay = items
    .filter((i) => i.type === "stay" && itemCity(i) !== null && instantMs(i.start) <= atMs && atMs < instantMs(i.end))
    .sort((a, b) => instantMs(b.start) - instantMs(a.start))[0];

  if (stay && (!lastArrival || instantMs(stay.start) > lastArrival.at)) {
    return { kind: "ground", city: itemCity(stay), zone: stay.start.zone };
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

function placeLine(item: VisibleItem): string | null {
  const city = itemCity(item);
  const name = item.location?.name && item.location.name !== item.title ? item.location.name : null;
  return [name, city].filter(Boolean).join(", ") || null;
}

function entriesFor(item: VisibleItem, tripHomeZone: Zone, homeLabel?: string, withoutHome = false): { day: string; entry: DayEntry }[] {
  const homeZone = withoutHome ? null : tripHomeZone;
  const out: { day: string; entry: DayEntry }[] = [];
  const startDay = localDateKey(item.start);
  const endDay = localDateKey(item.end);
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
    const place = itemCity(item);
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
      place: placeLine(item), home: homeReference(item.start, homeZone, homeLabel), itemType: item.type,
    },
  });
  return out;
}

function busyEntry(b: BusyBlock): { day: string; entry: DayEntry } {
  return { day: localDateKey(b.start), entry: { kind: "busy", at: b.start.at, key: b.key, time: formatClock(toLocal(b.start)) } };
}

const sameCity = (a: string | null, b: string | null) => a !== null && b !== null && a.trim().toLowerCase() === b.trim().toLowerCase();
const isMove = (item: VisibleItem) => item.type === "flight" || item.type === "transfer";

function departurePhrase(departure: VisibleItem): string {
  if (departure.type !== "flight") return departure.title;
  const to = flightCities(departure).to;
  return `fly ${departure.flight?.flightNumber || "a flight"}${to ? ` to ${to}` : ""}`;
}

function airportMinutes(stay: VisibleItem): number | null {
  const minutes = stay.stay?.timeToAirportMinutes;
  return typeof minutes === "number" && minutes > 0 ? minutes : null;
}

function leaveMs(stay: VisibleItem, departure: VisibleItem): number {
  if (departure.type !== "flight") return instantMs(departure.start);
  return instantMs(departure.start) - leadMs(departure) - minutesMs(airportMinutes(stay) ?? 0);
}

function checkOutWords(stay: VisibleItem, departure: VisibleItem): { text: string; note: string } {
  const note = `Check-out is ${stay.endIsEstimated ? "usually " : ""}by ${formatClock(toLocal(stay.end))}`;
  if (departure.type === "flight" && airportMinutes(stay) !== null) {
    const leave = DateTime.fromMillis(leaveMs(stay, departure), { zone: departure.start.zone });
    return { text: `Check out of ${stay.title} before you leave, around ${formatClock(leave)}`, note };
  }
  return { text: `Check out of ${stay.title} before you leave${departure.type === "flight" ? " for the airport" : ""}`, note };
}

function checkInWords(stay: VisibleItem, arrival: VisibleItem): { text: string; lead: string | null } {
  if (instantMs(arrival.end) >= instantMs(stay.start)) return { text: `Check in at ${stay.title}`, lead: "after" };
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

export function inTravelOrder(key: string, entries: DayEntry[], items: VisibleItem[]): { entries: DayEntry[]; summary: string | null } {
  const stays = items.filter((i) => i.type === "stay");
  const departures = items.filter((i) => isMove(i) && localDateKey(i.start) === key).sort((a, b) => instantMs(a.start) - instantMs(b.start));
  const leaving = stays.flatMap((stay) => {
    const departure = localDateKey(stay.end) === key ? departures.find((d) => sameCity(cityBefore(d), itemCity(stay))) : undefined;
    return departure && instantMs(stay.end) >= leaveMs(stay, departure) ? [{ stay, departure }] : [];
  });
  if (!leaving.length) return { entries, summary: null };
  const arrivals = items.filter((i) => isMove(i) && localDateKey(i.end) === key).sort((a, b) => instantMs(b.end) - instantMs(a.end));
  const arriving = stays.flatMap((stay) => {
    const arrival = localDateKey(stay.start) === key ? arrivals.find((a) => sameCity(cityAfter(a), itemCity(stay))) : undefined;
    return arrival ? [{ stay, arrival }] : [];
  });
  let out = entries.map((e): DayEntry => {
    if (e.kind === "check_out") {
      const leave = leaving.find((l) => l.stay.id === e.itemId);
      return leave ? { ...e, ...checkOutWords(leave.stay, leave.departure), lead: "" } : e;
    }
    if (e.kind === "check_in") {
      const come = arriving.find((a) => a.stay.id === e.itemId);
      return come ? { ...e, ...checkInWords(come.stay, come.arrival) } : e;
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

export function buildDays(view: TripView, opts: { travelerIds?: string[]; homeLabel?: string; homeReferences?: boolean; others?: OthersInDays } = {}): Day[] {
  const items = filterByTravelers(view.items, opts.travelerIds);
  const placed = [...items.flatMap((i) => entriesFor(i, view.homeZone, opts.homeLabel, opts.homeReferences === false)), ...view.busy.map(busyEntry), ...othersPlaced(opts.others)];
  if (!placed.length) return [];

  const keys = placed.map((p) => p.day).sort();
  const first = DateTime.fromISO(keys[0]);
  const last = DateTime.fromISO(keys[keys.length - 1]);
  const byDay = new Map<string, DayEntry[]>();
  for (const p of placed) byDay.set(p.day, [...(byDay.get(p.day) ?? []), p.entry]);

  const days: Day[] = [];
  let zone: Zone = view.homeZone;
  for (let d = first; d <= last; d = d.plus({ days: 1 })) {
    const key = d.toISODate();
    const byClock = (byDay.get(key) ?? []).sort((a, b) => {
      if (a.kind === "arrival" && b.kind !== "arrival") return -1;
      if (b.kind === "arrival" && a.kind !== "arrival") return 1;
      return instantMs(a.at) - instantMs(b.at);
    });
    const { entries, summary } = inTravelOrder(key, byClock, items);
    const noon = DateTime.fromISO(`${key}T12:00`, { zone }).toMillis();
    const where = whereAt(noon, items, view.homeZone);
    zone = where.zone;

    const departures = items
      .filter((i) => i.type === "flight" && localDateKey(i.start) === key)
      .sort((a, b) => instantMs(a.start) - instantMs(b.start));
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
