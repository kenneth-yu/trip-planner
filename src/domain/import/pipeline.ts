import { DateTime } from "../time/luxon";
import type { Item, Zone } from "../types";
import { whereAt } from "../time/days";
import type { VisibleItem } from "../visibility/project";
import { DATE_TRUST, mapCalendarEvent, type CalendarEvent } from "./calendar-event";
import { consolidate, matchRecords, Memo, preferredOf, recordTrust, type Match, type Mergeable } from "./matching";
import type { Difference, ProposedItem } from "./proposal";
import type { PlaceContext } from "../time/resolve-place";
import { InputProblem } from "./problem";

export interface InboxEntryDraft {
  proposed: ProposedItem;
  raw: unknown[];
  match: (Match & { itemId: string }) | null;
  differences: Difference[];
  unparsed: string[];
}

export interface ImportContext {
  calendarTravelers: Record<string, string[]>;
  defaultTravelerIds: string[];
  groupTravelerIds?: string[];
  homeZone: Zone;
  geocode?: PlaceContext["geocode"];
}

export function zoneOnDateFrom(items: VisibleItem[], homeZone: Zone) {
  const confirmed = items.filter((i) => i.status === "confirmed");
  return (isoDate: string): Zone | null => {
    if (!confirmed.length) return null;
    let zone = homeZone;
    for (let i = 0; i < 2; i++) zone = whereAt(DateTime.fromISO(`${isoDate}T12:00`, { zone }).toMillis(), confirmed, homeZone).zone;
    return zone === homeZone ? null : zone;
  };
}

export function matchAgainst(proposed: ProposedItem, items: (VisibleItem | Item)[], memo: Memo = new Memo()): (Match & { itemId: string }) | null {
  let best: (Match & { itemId: string }) | null = null;
  for (const item of items) {
    const m = matchRecords(item, proposed, memo);
    if (!m) continue;
    if (!best || (m.strength === "strong" && best.strength === "possible")) best = { ...m, itemId: item.id };
  }
  return best;
}

export function forTheGroup(proposed: ProposedItem, ctx: Pick<ImportContext, "groupTravelerIds">): ProposedItem {
  const group = ctx.groupTravelerIds;
  if (!group || (proposed.type !== "stay" && proposed.type !== "plan")) return proposed;
  return { ...proposed, travelerIds: [...group] };
}

export function planCalendarImport(events: CalendarEvent[], existing: VisibleItem[], ctx: ImportContext): InboxEntryDraft[] {
  const zoneOnDate = zoneOnDateFrom(existing, ctx.homeZone);
  const mapped = events.map((ev, i) => {
    try {
      const named = (ev.calendar && Object.hasOwn(ctx.calendarTravelers, ev.calendar) && ctx.calendarTravelers[ev.calendar]) || null;
      const result = mapCalendarEvent(ev, {
        travelerIds: named || ctx.defaultTravelerIds,
        zoneOnDate,
        homeZone: ctx.homeZone,
        geocode: ctx.geocode,
      });
      return named ? result : { ...result, proposed: forTheGroup(result.proposed, ctx) };
    } catch (e) {
      if (e instanceof InputProblem) throw new InputProblem(`Event ${i + 1}: ${e.message}`);
      throw e;
    }
  });
  return planProposals(
    mapped.map((m) => m.proposed),
    existing,
    events.map(withoutEventType),
    mapped.map((m) => m.unparsed),
    mapped.map((m) => recordTrust(m.proposed, DATE_TRUST[m.dates])),
  );
}

function withoutEventType(ev: CalendarEvent): CalendarEvent {
  const kept = { ...ev };
  delete kept.eventType;
  return kept;
}

export function withPreferred(match: Match, existing: Mergeable, incomingTrust: number): Match {
  const trust = [recordTrust(existing), incomingTrust];
  return { ...match, differences: match.differences.map((d) => (d.field === "start" || d.field === "end" ? preferredOf(d, (i) => trust[i] ?? 0) : d)) };
}

export function planProposals(proposals: ProposedItem[], existing: (VisibleItem | Item)[], raw: unknown[] = proposals, unparsed: string[][] = [], trust: number[] = []): InboxEntryDraft[] {
  const memo = new Memo();
  return consolidate(proposals, trust).map((cluster) => {
    const found = matchAgainst(cluster.proposed, existing, memo);
    const target = found ? existing.find((i) => i.id === found.itemId) : undefined;
    const known = cluster.sources.flatMap((i) => (trust[i] === undefined ? [] : [trust[i]]));
    const incomingTrust = known.length ? Math.max(...known) : recordTrust(cluster.proposed);
    const match = found && target ? { ...withPreferred(found, target, incomingTrust), itemId: found.itemId } : found;
    return {
      proposed: cluster.proposed,
      raw: cluster.sources.map((i) => raw[i]),
      match,
      differences: cluster.differences,
      unparsed: [...new Set(cluster.sources.flatMap((i) => unparsed[i] ?? []))],
    };
  });
}

export function isClean(entry: { match: unknown; differences: unknown[]; proposed: Pick<ProposedItem, "problems"> }): boolean {
  return !entry.match && !entry.differences.length && !entry.proposed.problems.length;
}
