import { itemCity, whereAt, type Day } from "../time/days";
import { formatClock, formatShortDate, instantMs, localDateKey } from "../time/format";
import { DateTime } from "../time/luxon";
import { cityZone, sameCity } from "../time/places";
import { resolvePlace } from "../time/resolve-place";
import type { Location, Requester, Visibility, Zone } from "../types";
import type { TripView } from "../visibility/project";

export type IdeaState = "open" | "done" | "dropped";

export interface Idea {
  id: string;
  tripId: string;
  title: string;
  location: Location | null;
  city: string | null;
  note: string;
  visibility: Visibility;
  visibleToUserIds: string[];
  state: IdeaState;
  onDate: string | null;
  startsAt: string | null;
  whenZone: Zone | null;
  createdBy: string | null;
  doneBy: string | null;
  doneAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export const ANYWHERE = "Anywhere";
export const MAX_SUGGESTIONS = 4;
export const MAX_IDEAS_PER_CITY = 3;
const NOTE_PREVIEW = 60;
const DAY_STARTS = 9;
const DAY_ENDS = 21;
const MIN_GAP_MINUTES = 120;

export function canSeeIdea(idea: Pick<Idea, "visibility" | "createdBy" | "visibleToUserIds">, requester: Requester): boolean {
  if (requester.kind !== "member") return false;
  if (idea.createdBy !== null && idea.createdBy === requester.userId) return true;
  if (idea.visibility === "everyone") return true;
  return idea.visibility === "specific" && idea.visibleToUserIds.includes(requester.userId);
}

export function ideaCity(idea: Pick<Idea, "city" | "location">): string | null {
  if (idea.city) return idea.city;
  if (idea.location?.city) return idea.location.city;
  const text = [idea.location?.address, idea.location?.name].filter(Boolean).join(", ");
  if (!text) return null;
  const resolved = resolvePlace({ address: text });
  return resolved.status === "unknown" ? null : resolved.city;
}

export interface IdeaPlace {
  city: string | null;
  location: Location | null;
}

function tripSpelling(text: string, tripCities: readonly string[]): string | null {
  const wanted = text.trim().toLowerCase();
  return tripCities.find((city) => city.toLowerCase() === wanted) ?? null;
}

export function ideaPlace(where: string | undefined, tripCities: readonly string[]): IdeaPlace {
  const text = where?.trim();
  if (!text) return { city: null, location: null };
  const resolved = resolvePlace({ address: text });
  const known = resolved.status === "unknown" ? null : resolved.city;
  const city = tripSpelling(text, tripCities) ?? (known ? (tripSpelling(known, tripCities) ?? known) : resolved.status === "unknown" && !text.includes(",") && !/\d/.test(text) ? text : null);
  const isCity = city !== null && city.toLowerCase() === text.toLowerCase();
  return { city, location: isCity ? null : { name: text, ...(city ? { city } : {}) } };
}

export function tripCities(view: TripView, days: Day[]): string[] {
  const other = days.map(otherCity).filter((city): city is string => city !== null);
  return [...new Set([...dayCities(view, days).keys(), ...other])];
}

export interface IdeaGroup {
  city: string | null;
  title: string;
  ideas: Idea[];
}

function dayCities(view: TripView, days: Day[]): Map<string, { first: string; last: string }> {
  const cities = new Map<string, { first: string; last: string }>();
  const note = (city: string | null, first: string, last: string) => {
    if (!city) return;
    const seen = cities.get(city);
    cities.set(city, { first: seen && seen.first < first ? seen.first : first, last: seen && seen.last > last ? seen.last : last });
  };
  for (const day of days) note(sleepCity(day), day.key, day.key);
  for (const item of view.items) if (item.type === "stay") note(itemCity(item), localDateKey(item.start), localDateKey(item.end));
  return new Map([...cities].sort((a, b) => a[1].first.localeCompare(b[1].first)));
}

export function sleepCity(day: Pick<Day, "place">): string | null {
  if (!day.place) return null;
  return day.place.includes(" to ") ? (day.place.split(" to ").at(-1) ?? null) : day.place;
}

export function otherCity(day: Pick<Day, "place">): string | null {
  return day.place?.includes(" to ") ? (day.place.split(" to ")[0] ?? null) : null;
}

const rangeTitle = (city: string, first: string, last: string) => {
  const a = DateTime.fromISO(first);
  const b = DateTime.fromISO(last);
  const dates = a.toISODate() === b.toISODate() ? formatShortDate(a) : a.month === b.month ? `${formatShortDate(a)} to ${b.day}` : `${formatShortDate(a)} to ${formatShortDate(b)}`;
  return `${city}, ${dates}`;
};

export function whenOrder(a: Idea, b: Idea): number {
  if (a.onDate === null || b.onDate === null) return a.onDate === b.onDate ? 0 : a.onDate === null ? 1 : -1;
  if (a.onDate !== b.onDate) return a.onDate.localeCompare(b.onDate);
  if (a.startsAt === null || b.startsAt === null) return a.startsAt === b.startsAt ? 0 : a.startsAt === null ? -1 : 1;
  return a.startsAt.localeCompare(b.startsAt);
}

export function localTime(idea: Pick<Idea, "startsAt" | "whenZone">): string | null {
  return idea.startsAt && idea.whenZone ? formatClock(DateTime.fromISO(idea.startsAt, { zone: "utc" }).setZone(idea.whenZone)) : null;
}

export function groupIdeas(view: TripView, days: Day[], ideas: Idea[]): IdeaGroup[] {
  const route = dayCities(view, days);
  const byCity = new Map<string | null, Idea[]>();
  for (const idea of ideas) {
    const city = ideaCity(idea);
    byCity.set(city, [...(byCity.get(city) ?? []), idea]);
  }
  const groups: IdeaGroup[] = [];
  for (const [city, span] of route) {
    const list = byCity.get(city);
    if (list) groups.push({ city, title: rangeTitle(city, span.first, span.last), ideas: [...list].sort(whenOrder) });
    byCity.delete(city);
  }
  for (const [city, list] of byCity) if (city !== null) groups.push({ city, title: city, ideas: [...list].sort(whenOrder) });
  const anywhere = byCity.get(null);
  if (anywhere) groups.push({ city: null, title: ANYWHERE, ideas: [...anywhere].sort(whenOrder) });
  return groups;
}

export interface DayIdeas {
  city: string;
  line: string;
  ideas: Idea[];
}

export function ideasForDay(day: Pick<Day, "place" | "key"> & { keys?: string[] }, ideas: Idea[]): DayIdeas[] {
  const keys = day.keys ?? [day.key];
  const open = ideas.filter((idea) => idea.state === "open");
  const home = [sleepCity(day), otherCity(day)].filter((city): city is string => city !== null);
  const cityOf = (idea: Idea) => ideaCity(idea) ?? (idea.onDate !== null && keys.includes(idea.onDate) ? sleepCity(day) : null);
  const here = open.filter((idea) => (idea.onDate === null ? home.includes(ideaCity(idea) ?? "") : keys.includes(idea.onDate)));
  const cities = [...home, ...here.map(cityOf).filter((city): city is string => city !== null)];
  const found: DayIdeas[] = [];
  for (const city of [...new Set(cities)]) {
    const list = here.filter((idea) => cityOf(idea) === city).sort(whenOrder);
    const ordered = [...list.filter((idea) => idea.startsAt !== null).sort(whenOrder), ...list.filter((idea) => idea.startsAt === null)];
    if (ordered.length > 0) found.push({ city, line: `${ordered.length} ${ordered.length === 1 ? "idea" : "ideas"} for ${city}`, ideas: ordered });
  }
  return found;
}

export interface DayIdeaGroup {
  city: string;
  shown: Idea[];
  total: number;
}

export function cutForDay(found: DayIdeas[], max: number = MAX_IDEAS_PER_CITY): DayIdeaGroup[] {
  return found.map((group) => ({ city: group.city, shown: group.ideas.slice(0, max), total: group.ideas.length }));
}

export function cityDays(days: Day[], city: string, fromKey?: string): Day[] {
  return days.filter((day) => (sleepCity(day) === city || otherCity(day) === city) && (fromKey === undefined || day.key >= fromKey));
}

export function isTravelDay(day: Pick<Day, "place">): boolean {
  return day.place?.includes(" to ") ?? false;
}

export function ideaSecondLine(idea: Idea): string | null {
  const note = (idea.note.split("\n")[0] ?? "").trim();
  const preview = note.length > NOTE_PREVIEW ? `${note.slice(0, NOTE_PREVIEW - 1).trimEnd()}…` : note;
  const parts = [idea.location?.name ?? null, localTime(idea), preview];
  return parts.filter((part): part is string => part !== null && part !== "").join(" · ") || null;
}

export interface FreeTime {
  dayKey: string;
  startLocal: string;
  endLocal: string | null;
  span: string;
}

function cityZoneOf(view: TripView, city: string, atMs: number): Zone {
  return cityZone(city) ?? whereAt(atMs, view.items.filter((item) => sameCity(itemCity(item), city)), view.homeZone).zone;
}

export function freeTime(view: TripView, days: Day[], city: string, onlyDay?: string): FreeTime[] {
  const found: FreeTime[] = [];
  const taken = [...view.items.filter((item) => item.type !== "stay").map((item) => [instantMs(item.start), instantMs(item.end)] as const), ...view.busy.map((block) => [instantMs(block.start), instantMs(block.end)] as const)];
  for (const day of days) {
    if (sleepCity(day) !== city || isTravelDay(day) || (onlyDay !== undefined && day.key !== onlyDay)) continue;
    const zone = cityZoneOf(view, city, DateTime.fromISO(`${day.key}T12:00`, { zone: view.homeZone }).toMillis());
    const open = DateTime.fromISO(`${day.key}T${String(DAY_STARTS).padStart(2, "0")}:00`, { zone });
    const close = DateTime.fromISO(`${day.key}T${String(DAY_ENDS).padStart(2, "0")}:00`, { zone });
    const blocks = taken
      .map(([start, end]) => [Math.max(start, open.toMillis()), Math.min(end, close.toMillis())] as const)
      .filter(([start, end]) => end > start)
      .sort((a, b) => a[0] - b[0]);
    let cursor = open.toMillis();
    const gaps: [number, number][] = [];
    for (const [start, end] of blocks) {
      if (start > cursor) gaps.push([cursor, start]);
      cursor = Math.max(cursor, end);
    }
    if (close.toMillis() > cursor) gaps.push([cursor, close.toMillis()]);
    for (const [start, end] of gaps) {
      if ((end - start) / 60_000 < MIN_GAP_MINUTES) continue;
      const from = DateTime.fromMillis(start, { zone });
      const to = DateTime.fromMillis(end, { zone });
      const wholeDay = start === open.toMillis() && end === close.toMillis();
      found.push({
        dayKey: day.key,
        span: wholeDay ? `From ${formatClock(from)}, free all day` : `${formatClock(from)} to ${formatClock(to)}`,
        startLocal: from.toFormat("yyyy-LL-dd'T'HH:mm"),
        endLocal: wholeDay ? null : to.toFormat("yyyy-LL-dd'T'HH:mm"),
      });
    }
  }
  return found.slice(0, MAX_SUGGESTIONS);
}
