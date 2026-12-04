import { DateTime } from "../time/luxon";
import { instantMs, localDateKey } from "../time/format";
import type { Role } from "../types";
import type { TripView } from "../visibility/project";
import { formatTripDates, tripBounds, type TripBounds } from "./trip-grid";

export interface ListedTrip {
  view: TripView;
  role: Role;
  createdAt: string;
}

export type TripPhase = "current" | "upcoming" | "undated" | "past";

export interface TripListEntry {
  id: string;
  name: string;
  role: Role;
  phase: TripPhase;
  detail: string;
}

export interface TripListing {
  trips: TripListEntry[];
  past: TripListEntry[];
}

const PHASE_ORDER: TripPhase[] = ["current", "upcoming", "undated", "past"];

interface Placed {
  entry: TripListEntry;
  bounds: TripBounds | null;
  createdAt: string;
}

function todayIn(zone: string, nowMs: number): string {
  return DateTime.fromMillis(nowMs, { zone }).toISODate();
}

function daysBetween(fromKey: string, toKey: string): number {
  return Math.round(DateTime.fromISO(toKey, { zone: "utc" }).diff(DateTime.fromISO(fromKey, { zone: "utc" }), "days").days);
}

function phaseOf(bounds: TripBounds, nowMs: number): { phase: TripPhase; when: string | null } {
  const today = todayIn(bounds.start.zone, nowMs);
  const startKey = localDateKey(bounds.start);
  if (today < startKey) {
    const days = daysBetween(today, startKey);
    return { phase: "upcoming", when: days === 1 ? "Tomorrow" : `In ${days} days` };
  }
  if (todayIn(bounds.end.zone, nowMs) > localDateKey(bounds.end)) return { phase: "past", when: null };
  return { phase: "current", when: "Now" };
}

function place(trip: ListedTrip, nowMs: number): Placed {
  const base = { id: trip.view.trip.id, name: trip.view.trip.name, role: trip.role };
  const bounds = tripBounds(trip.view.items.filter((item) => item.booked));
  if (!bounds) return { entry: { ...base, phase: "undated", detail: "No dates yet" }, bounds, createdAt: trip.createdAt };
  const dates = formatTripDates(bounds);
  const { phase, when } = phaseOf(bounds, nowMs);
  return { entry: { ...base, phase, detail: when ? `${dates} · ${when}` : dates }, bounds, createdAt: trip.createdAt };
}

function withinPhase(a: Placed, b: Placed): number {
  if (!a.bounds || !b.bounds) return Date.parse(a.createdAt) - Date.parse(b.createdAt);
  if (a.entry.phase === "past") return instantMs(b.bounds.end) - instantMs(a.bounds.end);
  return instantMs(a.bounds.start) - instantMs(b.bounds.start);
}

function compare(a: Placed, b: Placed): number {
  return (
    PHASE_ORDER.indexOf(a.entry.phase) - PHASE_ORDER.indexOf(b.entry.phase) ||
    withinPhase(a, b) ||
    a.entry.name.localeCompare(b.entry.name, "en") ||
    a.entry.id.localeCompare(b.entry.id, "en")
  );
}

export function orderTrips(trips: ListedTrip[], nowMs: number): TripListing {
  const entries = trips
    .map((trip) => place(trip, nowMs))
    .sort(compare)
    .map((p) => p.entry);
  return { trips: entries.filter((e) => e.phase !== "past"), past: entries.filter((e) => e.phase === "past") };
}
