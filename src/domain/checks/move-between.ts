import type { VisibleItem } from "../visibility/project";
import type { PersonalTripView } from "../people/personal";
import { isMove, itemCity, moveEnds } from "../time/days";
import { DateTime } from "../time/luxon";
import { direct, type Lookups } from "../time/lookups";
import { differentCities, sameCity } from "../time/places";

export interface MoveWindow {
  fromMs: number;
  toMs: number;
}

interface Leg {
  item: VisibleItem;
  startMs: number;
  endMs: number;
  from: string | null;
  to: string | null;
}

interface Stays {
  from: string;
  to: string;
  checkInMs: number;
  movingDay: MoveWindow;
}

const staysWindow = (a: VisibleItem, b: VisibleItem, look: Lookups): MoveWindow => ({ fromMs: look.ms(a.start), toMs: look.ms(b.end) });

export const gapWindow = (a: VisibleItem, b: VisibleItem, look: Lookups = direct): MoveWindow => ({ fromMs: look.ms(a.end), toMs: look.ms(b.start) });

function movingDay(a: VisibleItem, b: VisibleItem, look: Lookups): MoveWindow {
  return {
    fromMs: DateTime.fromISO(look.dateKey(a.end), { zone: a.end.zone }).toMillis(),
    toMs: DateTime.fromISO(look.dateKey(b.start), { zone: b.start.zone }).plus({ days: 1 }).toMillis(),
  };
}

function legsIn(moves: VisibleItem[], window: MoveWindow, look: Lookups): Leg[] {
  return moves
    .map((m) => ({ item: m, startMs: look.ms(m.start), endMs: look.ms(m.end), ...moveEnds(m, look) }))
    .filter((leg) => leg.startMs >= window.fromMs && leg.endMs <= window.toMs)
    .sort((x, y) => x.startMs - y.startMs);
}

const onMovingDay = (stays: Stays, leg: Leg) => leg.startMs >= stays.movingDay.fromMs && leg.endMs <= stays.movingDay.toMs;

function whereAfterUnreadable(leg: Leg, here: string | null, stays: Stays): string | null {
  return sameCity(here, stays.to) && !onMovingDay(stays, leg) ? null : here;
}

interface Followed {
  here: string | null;
  first: Leg | null;
  arrived: Leg | null;
  after: Leg[];
}

function follow(legs: Leg[], stays: Stays, follows: (leg: Leg) => boolean): Followed {
  let here: string | null = stays.from;
  let first: Leg | null = null;
  let arrived: Leg | null = null;
  let next = 0;
  for (const [at, leg] of legs.entries()) {
    if (leg.startMs >= stays.checkInMs && sameCity(leg.from, stays.to)) return { here, first, arrived, after: legs.slice(next, at) };
    const leavesHere = sameCity(leg.from, here ?? stays.from);
    if (!leavesHere || !(follows(leg) || leg.to === null)) continue;
    here = leg.to ?? whereAfterUnreadable(leg, here, stays);
    first = first ?? leg;
    arrived = leg.to === null ? arrived : leg;
    next = at + 1;
  }
  return { here, first, arrived, after: legs.slice(next) };
}

const arrivesForStay = (legs: Leg[], stays: Stays, follows: (leg: Leg) => boolean) => sameCity(follow(legs, stays, follows).here, stays.to);

const directBetween = (stays: Stays) => (leg: Leg) =>
  (sameCity(leg.from, stays.from) && sameCity(leg.to, stays.to)) || (sameCity(leg.from, stays.to) && sameCity(leg.to, stays.from));

const mayConnect = (stays: Stays) => (leg: Leg) =>
  (leg.from === null || leg.to === null) &&
  (leg.from === null || sameCity(leg.from, stays.from)) &&
  (leg.to === null || sameCity(leg.to, stays.to)) &&
  onMovingDay(stays, leg);

export interface OpenLeg {
  from: string;
  to: string;
  via: VisibleItem | null;
  toward: VisibleItem | null;
  by: VisibleItem["start"] | null;
}

type MoveView = Pick<PersonalTripView, "items" | "notYours">;

function staysOf(a: VisibleItem, b: VisibleItem, look: Lookups, from: string | null = itemCity(a, look), to: string | null = itemCity(b, look)): Stays | null {
  return from === null || to === null ? null : { from, to, checkInMs: look.ms(b.start), movingDay: movingDay(a, b, look) };
}

const yourLegs = (view: MoveView, window: MoveWindow, look: Lookups) => legsIn(view.items.filter(isMove), window, look);
const bookedForOthers = (view: MoveView, window: MoveWindow, look: Lookups) => legsIn(view.notYours.filter((m) => isMove(m) && m.booked && m.status === "confirmed"), window, look);

function connected(view: MoveView, stays: Stays, window: MoveWindow, look: Lookups): boolean {
  const yours = yourLegs(view, window, look);
  const forOthers = bookedForOthers(view, window, look);
  return arrivesForStay(yours, stays, () => true) || yours.some(mayConnect(stays)) || arrivesForStay(forOthers, stays, directBetween(stays));
}

export function moveBetweenStays(view: MoveView, a: VisibleItem, b: VisibleItem, look: Lookups = direct, window: MoveWindow = staysWindow(a, b, look)): boolean {
  const stays = staysOf(a, b, look);
  return stays !== null && connected(view, stays, window, look);
}

export function reachesFirstStay(view: MoveView, from: string, since: VisibleItem, stay: VisibleItem, look: Lookups = direct): boolean {
  const stays = staysOf(since, stay, look, from);
  return stays !== null && connected(view, stays, { fromMs: look.ms(since.start), toMs: look.ms(stay.end) }, look);
}

export function leavesLastStay(view: MoveView, stay: VisibleItem, to: string, next: VisibleItem, look: Lookups = direct): boolean {
  const stays = staysOf(stay, next, look, itemCity(stay, look), to);
  return stays !== null && connected(view, stays, { fromMs: look.ms(stay.start), toMs: look.ms(next.start) }, look);
}

const dayStartOf = (ms: number, zone: string) => DateTime.fromMillis(ms, { zone }).startOf("day").toMillis();
const byOnward = (onward: Leg, stays: Stays) => (onward.startMs < stays.checkInMs ? onward.item.start : null);

function onwardFromElsewhere(view: MoveView, stays: Stays, window: MoveWindow, look: Lookups): Leg | null {
  const [yours, others] = [yourLegs(view, window, look), bookedForOthers(view, window, look)];
  const leaves = [...yours, ...others].filter((leg) => leg.startMs >= stays.checkInMs && sameCity(leg.from, stays.to)).map((leg) => leg.startMs);
  const untilMs = Math.min(Infinity, ...leaves);
  const into = (legs: Leg[]) => legs.find((leg) => leg.startMs < untilMs && differentCities(leg.from, stays.from) && differentCities(leg.from, stays.to) && sameCity(leg.to, stays.to));
  return into(yours) ?? into(others) ?? null;
}

function towardOnward(view: MoveView, stays: Stays, window: MoveWindow, look: Lookups, between: OpenLeg): OpenLeg | null {
  const onward = onwardFromElsewhere(view, stays, window, look);
  if (onward === null || onward.from === null) return between;
  const movingDay = { fromMs: Math.min(stays.movingDay.fromMs, dayStartOf(onward.startMs, onward.item.start.zone)), toMs: onward.startMs };
  const toStart: Stays = { from: stays.from, to: onward.from, checkInMs: onward.startMs, movingDay };
  const toOnward = { fromMs: window.fromMs, toMs: onward.startMs };
  if (connected({ items: view.items, notYours: [] }, toStart, toOnward, look)) return null;
  if (connected(view, toStart, toOnward, look)) return between;
  return { from: stays.from, to: onward.from, via: null, toward: onward.item, by: byOnward(onward, stays) };
}

export function openLeg(view: MoveView, a: VisibleItem, b: VisibleItem, look: Lookups = direct): OpenLeg | null {
  const stays = staysOf(a, b, look);
  const window = staysWindow(a, b, look);
  if (stays === null || connected(view, stays, window, look)) return null;
  const yours = yourLegs(view, window, look);
  const { here, arrived, after } = follow(yours, stays, () => true);
  const between = { from: stays.from, to: stays.to, via: null, toward: null, by: null };
  if (here === null) return between;
  if (sameCity(here, stays.from)) return towardOnward(view, stays, window, look, between);
  if (arrived === null) return between;
  const onward = follow(after, stays, () => true);
  if (!sameCity(onward.here, stays.to) || onward.first === null) return between;
  const byMs = Math.min(onward.first.startMs, stays.checkInMs);
  const back: Stays = { from: here, to: stays.from, checkInMs: byMs, movingDay: { fromMs: dayStartOf(byMs, onward.first.item.start.zone), toMs: byMs } };
  if (yours.some((leg) => leg.startMs >= arrived.endMs && mayConnect(back)(leg))) return null;
  return { from: here, to: stays.from, via: arrived.item, toward: null, by: byOnward(onward.first, stays) };
}

export const cityStays = (items: VisibleItem[], look: Lookups = direct) =>
  items.filter((s) => s.type === "stay" && itemCity(s, look) !== null).sort((x, y) => look.ms(x.start) - look.ms(y.start));

export interface OpenChange {
  before: VisibleItem;
  after: VisibleItem;
  leg: OpenLeg;
}

export function changeItems(before: VisibleItem, after: VisibleItem, leg: OpenLeg | null): VisibleItem[] {
  const named = leg?.via ?? leg?.toward;
  return named ? [before, after, named] : [before, after];
}

export const changeId = ({ before, after, leg }: OpenChange): string => changeItems(before, after, leg).map((i) => i.id).join(" ");

export function openChanges(view: MoveView, look: Lookups = direct): OpenChange[] {
  const stays = cityStays(view.items, look);
  return stays.slice(1).flatMap((after, at) => {
    const before = stays[at];
    if (sameCity(itemCity(before, look), itemCity(after, look))) return [];
    const leg = openLeg(view, before, after, look);
    return leg ? [{ before, after, leg }] : [];
  });
}
