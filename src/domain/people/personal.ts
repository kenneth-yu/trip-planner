import type { TripView, VisibleItem } from "../visibility/project";
import type { ItemType } from "../types";
import { formatClock, instantMs, localDateKey, toLocal } from "../time/format";
import { flightCities, flightTimes, type FlightTimes } from "../time/flight-card";
import { cityAfter, cityBefore, itemCity, whereAt } from "../time/days";
import { sameCity } from "../time/places";
import { firstName } from "./first-name";

export interface Presence {
  from: number | null;
  to: number | null;
  flights: boolean;
}

export interface Perspective {
  travelerIds: readonly string[];
  own: boolean;
}

export interface PersonalTripView extends TripView {
  perspective: Perspective;
  notYours: VisibleItem[];
}

export interface Personal {
  travelerId: string | null;
  mine: PersonalTripView;
  others: VisibleItem[];
  presence: Map<string, Presence>;
}

const byStart = (a: VisibleItem, b: VisibleItem) => instantMs(a.start) - instantMs(b.start);

const WHOLE_TRIP: Presence = { from: null, to: null, flights: false };

function tripMiddle(items: VisibleItem[]): number {
  const starts = items.map((i) => instantMs(i.start));
  const ends = items.map((i) => instantMs(i.end));
  return (Math.min(...starts) + Math.max(...ends)) / 2;
}

export function presenceOf(items: VisibleItem[], travelerId: string): Presence {
  const flights = items.filter((i) => i.type === "flight" && i.travelerIds.includes(travelerId)).sort(byStart);
  const first = flights[0];
  const last = flights.at(-1);
  if (!first || !last) return WHOLE_TRIP;
  if (flights.length > 1) return { from: instantMs(first.end), to: instantMs(last.start), flights: true };
  return inbound(first, items) ? { from: instantMs(first.end), to: null, flights: true } : { from: null, to: instantMs(first.start), flights: true };
}

function leaning(lands: boolean, leaves: boolean): boolean | null {
  return lands === leaves ? null : lands;
}

function inbound(flight: VisibleItem, items: VisibleItem[]): boolean {
  const { from, to } = flightCities(flight);
  const ground = items.filter((i) => i.type !== "flight");
  const landedAt = instantMs(flight.end);
  const leftAt = instantMs(flight.start);
  const afterLanding = ground.some((i) => instantMs(i.end) > landedAt && sameCity(cityBefore(i), to));
  const beforeLeaving = ground.some((i) => instantMs(i.start) < leftAt && sameCity(cityAfter(i), from));
  const anywhere = leaning(
    ground.some((i) => sameCity(itemCity(i), to)),
    ground.some((i) => sameCity(itemCity(i), from)),
  );
  return leaning(afterLanding, beforeLeaving) ?? anywhere ?? leftAt < tripMiddle(items);
}

export function presences(view: Pick<TripView, "items" | "travelers">): Map<string, Presence> {
  return new Map(view.travelers.map((t) => [t.id, presenceOf(view.items, t.id)]));
}

export function presentAt(presence: Presence, ms: number): boolean {
  return (presence.from === null || ms >= presence.from) && (presence.to === null || ms <= presence.to);
}

export function forEveryone(item: VisibleItem, view: Pick<TripView, "travelers">, presence: Map<string, Presence>): boolean {
  if (!item.travelerIds.length) return true;
  if (item.type === "flight" || item.type === "transfer") return false;
  const someoneFlies = [...presence.values()].some((p) => p.flights);
  const at = instantMs(item.start);
  const present = view.travelers.filter((t) => {
    const p = presence.get(t.id) ?? WHOLE_TRIP;
    return (p.flights || !someoneFlies) && presentAt(p, at);
  });
  return present.length > 0 && present.every((t) => item.travelerIds.includes(t.id));
}

export function isOn(item: VisibleItem, travelerIds: readonly string[], view: Pick<TripView, "travelers">, presence: Map<string, Presence>): boolean {
  return item.travelerIds.some((id) => travelerIds.includes(id)) || forEveryone(item, view, presence);
}

function isOwn(view: TripView, travelerIds: readonly string[]): boolean {
  return view.viewerTravelerId !== null && travelerIds.length === 1 && travelerIds[0] === view.viewerTravelerId;
}

export function viewFor(view: TripView, travelerIds: readonly string[], presence: Map<string, Presence> = presences(view)): PersonalTripView {
  const notYours = view.items.filter((i) => !isOn(i, travelerIds, view, presence));
  const perspective = { travelerIds: [...travelerIds], own: isOwn(view, travelerIds) };
  return { ...view, items: view.items.filter((i) => isOn(i, travelerIds, view, presence)), notYours, perspective };
}

export function wholeTripView(view: TripView): PersonalTripView {
  return { ...view, notYours: [], perspective: { travelerIds: [], own: false } };
}

export function personalView(view: TripView): Personal {
  const presence = presences(view);
  const me = view.viewerTravelerId;
  if (me === null || !view.travelers.some((t) => t.id === me)) {
    return { travelerId: null, mine: { ...view, notYours: [], perspective: { travelerIds: [], own: true } }, others: [], presence };
  }
  const mine = viewFor(view, [me], presence);
  return { travelerId: me, mine, others: mine.notYours, presence };
}

export function* perspectives(view: TripView): Generator<PersonalTripView, void, undefined> {
  const personal = personalView(view);
  yield personal.mine;
  for (const t of view.travelers) {
    if (t.id !== personal.travelerId) yield viewFor(view, [t.id], personal.presence);
  }
}

export function itemPerspective(view: TripView, item: VisibleItem): PersonalTripView {
  const personal = personalView(view);
  if (personal.travelerId === null || personal.mine.items.some((i) => i.id === item.id)) return personal.mine;
  return viewFor(view, item.travelerIds, personal.presence);
}

export function joinNames(names: readonly string[]): string {
  return names.length <= 2 ? names.join(" and ") : `${names.slice(0, 2).join(", ")} and ${names.length - 2} more`;
}

export function namesOf(view: Pick<TripView, "travelers">, travelerIds: readonly string[]): { text: string; many: boolean } {
  const names = view.travelers.filter((t) => travelerIds.includes(t.id)).map((t) => firstName(t.name));
  return { text: joinNames(names), many: names.length > 1 };
}

export function statusTitle(item: VisibleItem): string {
  return (item.type === "flight" && item.flight?.flightNumber) || item.title;
}

export function sharingStatus(lead: string, item: VisibleItem, view: TripView, memberNames: ReadonlyMap<string, string>): string | null {
  if (forEveryone(item, view, presences(view))) return null;
  if (item.visibility === "everyone") return `${lead} Everyone on the trip can see it.`;
  if (item.visibility === "only_me") return `${lead} Only you can see it.`;
  const names = item.visibleToUserIds.flatMap((id) => {
    const name = memberNames.get(id);
    return name ? [firstName(name)] : [];
  });
  return names.length ? `${lead} ${joinNames(names)} can see it.` : `${lead} Only you can see it.`;
}

const TYPE_WORD: Record<ItemType, string> = { flight: "flight", stay: "stay", plan: "plan", transfer: "transfer" };

export function whoseLine(view: TripView, item: VisibleItem): string | null {
  const personal = personalView(view);
  if (forEveryone(item, view, personal.presence)) return null;
  if (personal.travelerId !== null && item.travelerIds.includes(personal.travelerId)) return null;
  const names = namesOf(view, item.travelerIds);
  return names.text ? `${names.text}'s ${TYPE_WORD[item.type]}` : null;
}

export function withNames(view: TripView): TripView {
  const presence = presences(view);
  const items = view.items.map((item) => {
    if (forEveryone(item, view, presence)) return item;
    const names = namesOf(view, item.travelerIds).text;
    if (!names) return item;
    if (item.type === "flight" && item.flight) return { ...item, flight: { ...item.flight, flightNumber: `${names} · ${item.flight.flightNumber || "Flight"}` } };
    return { ...item, title: `${names} · ${item.title}` };
  });
  return { ...view, items };
}

export interface OtherLine {
  key: string;
  itemId: string;
  dayKey: string;
  at: string;
  time: string;
  names: string;
  rest: string;
  travel: string | null;
  glance?: FlightTimes;
}

const verb = (many: boolean, one: string, more: string) => (many ? more : one);

const travelAt = (item: VisibleItem, words: string) => (item.status === "confirmed" ? words : `${words}, not sure yet`);

const MODE_WORD: Record<string, string> = { train: "Train", ferry: "Ferry", car: "Car", bus: "Bus", border: "Border crossing" };

function flightLine(item: VisibleItem, mine: TripView, names: { text: string; many: boolean }): OtherLine {
  const { from, to } = flightCities(item);
  const number = item.flight?.flightNumber ?? "";
  const suffix = number ? ` · ${number}` : "";
  const fromCity = from ?? item.flight?.fromAirport ?? "";
  const toCity = to ?? item.flight?.toAirport ?? "";
  const here = whereAt(instantMs(item.start), mine.items, mine.homeZone);
  const leavesYourCity = here.kind === "ground" && sameCity(here.city, from);
  const at = leavesYourCity ? item.start : item.end;
  const time = formatClock(toLocal(at));
  const dayKey = localDateKey(at);
  const times = flightTimes(item, names.many);
  const glance = dayKey === localDateKey(item.end) ? { glance: { text: travelAt(item, times.text), words: travelAt(item, times.words) } } : {};
  const base = { key: `other:${item.id}`, itemId: item.id, dayKey, at: at.at, time, names: names.text, ...glance };
  return leavesYourCity
    ? { ...base, rest: `${verb(names.many, "flies", "fly")} to ${toCity}${suffix}`, travel: travelAt(item, `${verb(names.many, "leaves", "leave")} ${time}`) }
    : { ...base, rest: `${verb(names.many, "lands", "land")} from ${fromCity}${suffix}`, travel: travelAt(item, `${verb(names.many, "lands", "land")} ${time}`) };
}

export function otherLines(personal: Personal): OtherLine[] {
  const { mine, others } = personal;
  return others
    .flatMap((item): OtherLine[] => {
      const names = namesOf(mine, item.travelerIds);
      if (!names.text) return [];
      if (item.type === "flight") return [flightLine(item, mine, names)];
      const time = formatClock(toLocal(item.start));
      const base = { itemId: item.id, dayKey: localDateKey(item.start), at: item.start.at, time, names: names.text };
      if (item.type === "transfer") {
        const how = (item.transfer?.mode && MODE_WORD[item.transfer.mode]) || item.title;
        const to = cityAfter(item);
        const rest = to ? `${verb(names.many, "leaves", "leave")} for ${to} · ${how}` : `${verb(names.many, "leaves", "leave")} · ${how}`;
        return [{ ...base, key: `other:${item.id}`, rest, travel: travelAt(item, `${verb(names.many, "leaves", "leave")} ${time}`) }];
      }
      if (item.type === "stay") {
        const out = { ...base, key: `other-out:${item.id}`, dayKey: localDateKey(item.end), at: item.end.at, time: formatClock(toLocal(item.end)), rest: `${verb(names.many, "checks out", "check out")} of ${item.title}`, travel: null };
        return [{ ...base, key: `other-in:${item.id}`, rest: `${verb(names.many, "checks in", "check in")} at ${item.title}`, travel: null }, out];
      }
      return [{ ...base, key: `other:${item.id}`, rest: item.title, travel: null }];
    })
    .sort((a, b) => instantMs(a.at) - instantMs(b.at));
}

export interface StayingRow {
  itemId: string;
  dayKey: string;
  at: string;
  title: string;
  place: string | null;
}

export function stayingRow(personal: Personal): StayingRow | null {
  if (personal.travelerId === null) return null;
  const me = personal.travelerId;
  const presence = personal.presence.get(me);
  if (!presence || presence.from === null) return null;
  const from = presence.from;
  const landing = personal.mine.items.find((i) => i.type === "flight" && i.travelerIds.includes(me) && instantMs(i.end) === from);
  const stay = personal.mine.items.find((i) => i.type === "stay" && instantMs(i.start) < from && from < instantMs(i.end));
  if (!landing || !stay) return null;
  return { itemId: stay.id, dayKey: localDateKey(landing.end), at: new Date(from + 1).toISOString(), title: `Staying at ${stay.title}`, place: itemCity(stay) };
}

export function storedTravelers(type: ItemType, picked: readonly string[], all: readonly string[]): string[] {
  const unique = [...new Set(picked)];
  if ((type === "stay" || type === "plan") && all.length > 0 && all.every((id) => unique.includes(id))) return [];
  return unique;
}

export function defaultTravelers(type: ItemType, me: string | null, all: readonly string[]): string[] {
  if ((type === "flight" || type === "transfer") && me !== null && all.includes(me)) return [me];
  return [...all];
}
