import { nightStatuses } from "@/domain/checks/checks";
import { otherLines, personalView, stayingRow, withNames } from "@/domain/people/personal";
import { buildDays, itemCity } from "@/domain/time/days";
import { DateTime } from "@/domain/time/luxon";
import { localDateKey } from "@/domain/time/format";
import { sleepPlan } from "@/domain/timeline/sleep-plan";
import { buildTripGrid, dayStrip, phoneOverview, upNext } from "@/domain/timeline/trip-grid";
import { visitorStatus } from "@/domain/timeline/visitor-status";
import { projectTrip, type TripView, type VisibleItem } from "@/domain/visibility/project";
import type { Requester, TripAggregate } from "@/domain/types";
import { oracleFor } from "./arbitraries";

export function tripScreens(view: TripView, nowMs: number) {
  const personal = personalView(view);
  const shown = personal.travelerId === null ? withNames(view) : personal.mine;
  const lines = otherLines(personal);
  const days = buildDays(shown, { others: { lines, staying: stayingRow(personal) } });
  const plan = sleepPlan(personal.mine);
  const grid = buildTripGrid(shown, nowMs, plan, lines, days.map((d) => d.key));
  const todayKey = DateTime.fromMillis(nowMs, { zone: view.homeZone }).toISODate();
  const overview = grid ? phoneOverview(grid, [], todayKey) : null;
  const extra: unknown[] = [];
  return { mine: personal.mine, shown, days, plan, grid, overview, strip: grid ? dayStrip(grid) : null, extra };
}

export function visitorScreens(view: TripView, nowMs: number) {
  const days = buildDays(view, { homeLabel: "your time", homeReferences: true });
  const plan = sleepPlan(view);
  const raw = buildTripGrid(view, nowMs, plan);
  const grid = raw ? { ...raw, travel: raw.travel.map((cell) => cell.filter((e) => e.kind !== "missing")) } : null;
  const extra: unknown[] = [upNext(view, nowMs), visitorStatus(view, nowMs, true)];
  return { mine: view, shown: view, days, plan, grid, overview: null, strip: grid ? dayStrip(grid) : null, extra };
}

function nightsOf(stay: VisibleItem): string[] {
  const out: string[] = [];
  let d = DateTime.fromISO(localDateKey(stay.start));
  const end = localDateKey(stay.end);
  while (d.toISODate() < end) {
    out.push(d.toISODate());
    d = d.plus({ days: 1 });
  }
  return out;
}

export function nightViolations(agg: TripAggregate, requester: Requester, nowMs: number): string[] {
  const view = projectTrip(agg, requester);
  const { mine, shown, days, grid, overview, plan, strip, extra } = requester.kind === "link" ? visitorScreens(view, nowMs) : tripScreens(view, nowMs);
  const out: string[] = [];
  if (!grid) return shown.items.length ? ["no grid for a trip with items"] : [];
  const keys = grid.days.map((d) => d.key);
  const blocksOn = (i: number) => grid.sleep.filter((s) => s.from <= i && i < s.to);

  for (const n of nightStatuses(mine)) {
    const i = keys.indexOf(n.night);
    if (i < 0) continue;
    const things = blocksOn(i).length + (grid.nights[i] === null ? 0 : 1);
    if (things !== 1) out.push(`night ${n.night} shows ${things} things in Sleeping in (blocks ${blocksOn(i).length}, mark ${grid.nights[i]})`);
  }

  if (grid.fallbackNights !== 0) out.push(`${grid.fallbackNights} nights reached the fallback`);

  const stays = shown.items.filter((i) => i.type === "stay");
  const confirmedStays = stays.filter((i) => i.status === "confirmed");
  const overlappedBy = (stay: VisibleItem, night: string, city: string | null) => confirmedStays.some((o) => o.id !== stay.id && itemCity(o) === city && nightsOf(o).includes(night));
  for (const stay of stays) {
    if (!days.some((d) => d.entries.some((e) => "itemId" in e && e.itemId === stay.id))) out.push(`stay ${stay.title} is not in the day view`);
    const city = itemCity(stay);
    for (const night of nightsOf(stay)) {
      const i = keys.indexOf(night);
      if (i < 0) continue;
      const blocks = blocksOn(i);
      if (stay.status !== "confirmed") {
        if (confirmedStays.some((o) => nightsOf(o).includes(night))) continue;
        const own = blocks.filter((b) => b.unsure);
        if (own.length !== 1) out.push(`not-sure stay ${stay.title} has ${own.length} not-sure blocks on ${night}`);
        const covering = stays.filter((o) => nightsOf(o).includes(night)).map((o) => itemCity(o));
        if (own.some((b) => !covering.includes(b.city))) out.push(`not-sure stay ${stay.title} lost its city on ${night}`);
        continue;
      }
      if (!blocks.length) out.push(`stay ${stay.title} has no block on ${night}`);
      if (blocks.some((b) => b.unsure)) out.push(`confirmed stay ${stay.title} is drawn as not sure on ${night}`);
      if (city && blocks.some((b) => b.city !== city && !overlappedBy(stay, night, b.city))) out.push(`stay ${stay.title} in ${city} is drawn as ${blocks.map((b) => b.where).join(", ")} on ${night}`);
      if (overview && overview.rows[i]?.night !== "city") out.push(`stay ${stay.title} is not on the phone overview on ${night}`);
      if (strip?.[i]?.city === null) out.push(`stay ${stay.title} is not on the day strip on ${night}`);
    }
  }

  const oracle = oracleFor(agg, requester);
  const drawn = JSON.stringify([grid, overview, strip, days, plan, extra]);
  for (const hidden of agg.items.filter((i) => !oracle.seesItem(i))) {
    for (const marker of [hidden.id, hidden.title]) if (drawn.includes(marker)) out.push(`hidden item ${hidden.id} appears on a screen`);
  }
  return out;
}
