import type { VisibleItem } from "../visibility/project";
import type { PersonalTripView } from "../people/personal";
import { cityAfter, cityBefore, itemCity } from "../time/days";
import { instantMs } from "../time/format";
import { sameCity } from "../time/places";

export interface MoveWindow {
  fromMs: number;
  toMs: number;
}

const isMove =(i: VisibleItem) => i.type === "flight" || i.type === "transfer";

const byStart = (a: VisibleItem, b: VisibleItem) => instantMs(a.start) - instantMs(b.start);
const leaves = (m: VisibleItem, city: string) => sameCity(cityBefore(m), city) && !sameCity(cityAfter(m), city);

const staysWindow =(a: VisibleItem, b: VisibleItem): MoveWindow => ({ fromMs: instantMs(a.start), toMs: instantMs(b.end) });
export const gapWindow = (a: VisibleItem, b: VisibleItem): MoveWindow => ({ fromMs: instantMs(a.end), toMs: instantMs(b.start) });

function journeyReaches(moves: VisibleItem[], b: VisibleItem, from: string, to: string, window: MoveWindow): boolean {
  const legs = moves.filter((m) => instantMs(m.start) >= window.fromMs && instantMs(m.end) <= window.toMs).sort(byStart);
  const lastLeave = legs.findLastIndex((m) => leaves(m, from));
  if (lastLeave < 0) return false;
  const after = legs.slice(lastLeave + 1);
  if (after.some((m) => instantMs(m.start) < instantMs(b.start) && sameCity(cityAfter(m), from))) return false;
  let here = cityAfter(legs[lastLeave]);
  for (const m of after) {
    if (sameCity(here, to)) return true;
    if (sameCity(cityBefore(m), here)) here = cityAfter(m);
  }
  return sameCity(here, to);
}

export function moveBetweenStays(view: Pick<PersonalTripView, "items" | "notYours">, a: VisibleItem, b: VisibleItem, window: MoveWindow = staysWindow(a, b)): boolean {
  const [from, to] = [itemCity(a), itemCity(b)];
  if (from === null || to === null) return false;
  const yours = view.items.filter(isMove);
  const bookedForOthers = view.notYours.filter((m) => isMove(m) && m.booked && m.status === "confirmed");
  return journeyReaches(yours, b, from, to, window) || journeyReaches(bookedForOthers, b, from, to, window);
}
