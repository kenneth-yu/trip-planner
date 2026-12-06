import { DateTime } from "../time/luxon";
import type { TripView, VisibleItem } from "../visibility/project";
import { cityAfter, cityBefore, itemCity } from "../time/days";
import { formatClock, formatDayHeader, instantMs, toLocal } from "../time/format";
import { exitMs, leadMs, minutesMs } from "../timeline/travel-times";
import { presenceOf, type Perspective } from "../people/personal";
import type { Zone } from "../types";

export const NO_BASE_CHECK_HOURS = 3;
export const NO_BASE_TIP_HOURS = 2;
export const NO_BASE_PLANNED_SHARE = 0.8;

const HOUR = 3600_000;
export const GROUND_TRANSFER_PAD_MS = 1 * HOUR;
const NIGHT_PROBE = { hour: 23, minute: 30 };

export interface NoBaseWindow {
  before: VisibleItem;
  after: VisibleItem;
  fromMs: number;
  toMs: number;
  zone: Zone;
  city: string | null;
  estimated: boolean;
  planned: boolean;
  crossing: boolean;
}

interface Span {
  item: VisibleItem;
  from: number;
  to: number;
}

const byFrom = (a: { from: number }, b: { from: number }) => a.from - b.from;

const knownSame = (a: string | null, b: string | null) => a !== null && b !== null && a.trim().toLowerCase() === b.trim().toLowerCase();

function reachedBy(stay: VisibleItem, moves: VisibleItem[]): number {
  const [start, end] = [instantMs(stay.start), instantMs(stay.end)];
  const city = itemCity(stay);
  const during = (ms: number) => ms > start && ms < end;
  const arrivals = moves
    .filter((m) => knownSame(cityAfter(m), city) && cityBefore(m) !== null && !knownSame(cityBefore(m), city))
    .map((m) => ({ at: instantMs(m.end), arrives: true }));
  const departures = moves
    .filter((m) => knownSame(cityBefore(m), city) && cityAfter(m) !== null && !knownSame(cityAfter(m), city))
    .map((m) => ({ at: instantMs(m.start), arrives: false }));
  const [first] = [...arrivals, ...departures].filter((e) => during(e.at)).sort((a, b) => a.at - b.at);
  return first?.arrives ? first.at : start;
}

function spanOf(item: VisibleItem, moves: VisibleItem[]): Span | null {
  const [start, end] = [instantMs(item.start), instantMs(item.end)];
  if (item.type === "stay") return { item, from: reachedBy(item, moves), to: end };
  if (item.type === "flight") return { item, from: start - leadMs(item), to: end + exitMs(item) };
  if (item.type === "transfer") return { item, from: start - GROUND_TRANSFER_PAD_MS, to: end + GROUND_TRANSFER_PAD_MS };
  return null;
}

function toAirportMs(before: VisibleItem, after: VisibleItem): number {
  if (before.type !== "stay" || after.type !== "flight") return 0;
  const minutes = before.stay?.timeToAirportMinutes;
  return typeof minutes === "number" && minutes > 0 ? minutesMs(minutes) : 0;
}

const sameCity = (a: string | null, b: string | null) => a === null || b === null || a.trim().toLowerCase() === b.trim().toLowerCase();

function overnight(fromMs: number, toMs: number, zone: Zone): boolean {
  const from = DateTime.fromMillis(fromMs, { zone });
  const to = DateTime.fromMillis(toMs, { zone });
  if (from.toISODate() !== to.toISODate()) return true;
  const probe = from.set({ ...NIGHT_PROBE, second: 0, millisecond: 0 }).toMillis();
  return probe >= fromMs && probe <= toMs;
}

function plannedMs(plans: VisibleItem[], fromMs: number, toMs: number): number {
  const parts = plans
    .map((p) => ({ from: Math.max(fromMs, instantMs(p.start)), to: Math.min(toMs, instantMs(p.end)) }))
    .filter((p) => p.to > p.from)
    .sort(byFrom);
  let total = 0;
  let reach = fromMs;
  for (const p of parts) {
    const start = Math.max(p.from, reach);
    if (p.to > start) total += p.to - start;
    reach = Math.max(reach, p.to);
  }
  return total;
}

function estimatedEnds(before: VisibleItem, after: VisibleItem): boolean {
  return (before.type === "stay" && before.endIsEstimated) || (after.type === "stay" && after.startIsEstimated);
}

function windowsOf(items: VisibleItem[], bounds: { from: number | null; to: number | null }): NoBaseWindow[] {
  const moves = items.filter((i) => i.type === "flight" || i.type === "transfer");
  const spans = items.map((i) => spanOf(i, moves)).filter((s): s is Span => s !== null).sort(byFrom);
  const plans = items.filter((i) => i.type === "plan");
  const out: NoBaseWindow[] = [];
  const [first, ...rest] = spans;
  if (!first) return out;
  let reach = first;
  for (const next of rest) {
    if (next.from > reach.to) {
      const [before, after] = [reach.item, next.item];
      const fromMs = reach.to;
      const toMs = next.from - toAirportMs(before, after);
      const zone = before.end.zone;
      const inside = (bounds.from === null || fromMs >= bounds.from) && (bounds.to === null || toMs <= bounds.to);
      const city = cityAfter(before) ?? cityBefore(after);
      const crossing = !sameCity(cityAfter(before), cityBefore(after));
      const between = !crossing || (before.type === "stay" && after.type === "stay");
      if (toMs - fromMs >= NO_BASE_TIP_HOURS * HOUR && inside && between && !overnight(fromMs, toMs, zone)) {
        const planned = plannedMs(plans, fromMs, toMs) >= NO_BASE_PLANNED_SHARE * (toMs - fromMs);
        out.push({ before, after, fromMs, toMs, zone, city, estimated: estimatedEnds(before, after), planned, crossing });
      }
    }
    if (next.to > reach.to) reach = next;
  }
  return out;
}

export function noBaseWindows(view: Pick<TripView, "items" | "travelers"> & { perspective: Perspective }): NoBaseWindow[] {
  const ids = view.perspective.travelerIds.length ? view.perspective.travelerIds : view.travelers.map((t) => t.id);
  if (!ids.length) return windowsOf(view.items, { from: null, to: null });
  const presence = new Map(ids.map((id) => [id, presenceOf(view.items, id)]));
  const someoneFlies = [...presence.values()].some((p) => p.flights);
  const seen = new Map<string, NoBaseWindow>();
  for (const id of ids) {
    const p = presence.get(id);
    if (!p || (someoneFlies && !p.flights)) continue;
    const own = view.items.filter((i) => !i.travelerIds.length || i.travelerIds.includes(id));
    for (const w of windowsOf(own, p)) {
      const key = `${w.before.id}|${w.after.id}|${w.fromMs}|${w.toMs}`;
      if (!seen.has(key)) seen.set(key, w);
    }
  }
  return [...seen.values()].sort((a, b) => a.fromMs - b.fromMs);
}

export function isNoBaseCheck(w: NoBaseWindow): boolean {
  return !w.planned && w.toMs - w.fromMs >= NO_BASE_CHECK_HOURS * HOUR;
}

function opening(before: VisibleItem): string {
  if (before.type === "stay") return `check-out at ${formatClock(toLocal(before.end))}`;
  if (before.type === "flight") return `land at ${formatClock(toLocal(before.end))}`;
  return `arrive at ${formatClock(toLocal(before.end))}`;
}

function closing(before: VisibleItem, after: VisibleItem, toMs: number): string {
  if (after.type === "stay") return `check-in from ${formatClock(toLocal(after.start))}`;
  const leave = formatClock(DateTime.fromMillis(toMs, { zone: after.start.zone }));
  if (after.type === "flight") return toAirportMs(before, after) > 0 ? `leave for the airport around ${leave}` : `be at the airport by ${leave}`;
  return after.transfer?.mode === "train" ? `leave for the station around ${leave}` : `leave around ${leave}`;
}

export function noBaseSentence(w: NoBaseWindow): string {
  const hours = Math.floor((w.toMs - w.fromMs) / HOUR);
  const length = `${w.estimated ? "probably " : ""}${hours} ${hours === 1 ? "hour" : "hours"}`;
  const day = formatDayHeader(DateTime.fromMillis(w.fromMs, { zone: w.zone }));
  const text = `${length} with no room on ${day}: ${opening(w.before)}, ${closing(w.before, w.after, w.toMs)}.`;
  return text[0].toUpperCase() + text.slice(1);
}

export function noBaseLocal(w: NoBaseWindow): { day: string; from: string; to: string } {
  const from = DateTime.fromMillis(w.fromMs, { zone: w.zone });
  const to = DateTime.fromMillis(w.toMs, { zone: w.zone });
  return { day: from.toISODate(), from: from.toFormat("HH:mm"), to: to.toFormat("HH:mm") };
}
