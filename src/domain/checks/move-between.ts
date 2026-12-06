import type { VisibleItem } from "../visibility/project";
import type { PersonalTripView } from "../people/personal";
import { isMove, itemCity, moveEnds } from "../time/days";
import { DateTime } from "../time/luxon";
import { direct, type Lookups } from "../time/lookups";
import { sameCity } from "../time/places";

export interface MoveWindow {
  fromMs: number;
  toMs: number;
}

interface Leg {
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
    .map((m) => ({ startMs: look.ms(m.start), endMs: look.ms(m.end), ...moveEnds(m, look) }))
    .filter((leg) => leg.startMs >= window.fromMs && leg.endMs <= window.toMs)
    .sort((x, y) => x.startMs - y.startMs);
}

const onMovingDay = (stays: Stays, leg: Leg) => leg.startMs >= stays.movingDay.fromMs && leg.endMs <= stays.movingDay.toMs;

function whereAfterUnreadable(leg: Leg, here: string | null, stays: Stays): string | null {
  return sameCity(here, stays.to) && !onMovingDay(stays, leg) ? null : here;
}

function arrivesForStay(legs: Leg[], stays: Stays, follows: (leg: Leg) => boolean): boolean {
  let here: string | null = stays.from;
  for (const leg of legs) {
    if (leg.startMs >= stays.checkInMs && sameCity(leg.from, stays.to)) break;
    const leavesHere = sameCity(leg.from, here ?? stays.from);
    if (leavesHere && (follows(leg) || leg.to === null)) here = leg.to ?? whereAfterUnreadable(leg, here, stays);
  }
  return sameCity(here, stays.to);
}

const directBetween = (stays: Stays) => (leg: Leg) =>
  (sameCity(leg.from, stays.from) && sameCity(leg.to, stays.to)) || (sameCity(leg.from, stays.to) && sameCity(leg.to, stays.from));

const mayConnect = (stays: Stays) => (leg: Leg) =>
  (leg.from === null || leg.to === null) &&
  (leg.from === null || sameCity(leg.from, stays.from)) &&
  (leg.to === null || sameCity(leg.to, stays.to)) &&
  onMovingDay(stays, leg);

export function moveBetweenStays(
  view: Pick<PersonalTripView, "items" | "notYours">,
  a: VisibleItem,
  b: VisibleItem,
  look: Lookups = direct,
  window: MoveWindow = staysWindow(a, b, look),
): boolean {
  const [from, to] = [itemCity(a, look), itemCity(b, look)];
  if (from === null || to === null) return false;
  const stays: Stays = { from, to, checkInMs: look.ms(b.start), movingDay: movingDay(a, b, look) };
  const yours = legsIn(view.items.filter(isMove), window, look);
  const forOthers = legsIn(view.notYours.filter((m) => isMove(m) && m.booked && m.status === "confirmed"), window, look);
  return arrivesForStay(yours, stays, () => true) || yours.some(mayConnect(stays)) || arrivesForStay(forOthers, stays, directBetween(stays));
}
