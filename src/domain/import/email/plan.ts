import { localDateKey } from "../../time/format";
import type { VisibleItem } from "../../visibility/project";
import type { MapContext } from "../calendar-event";
import { forTheGroup, planProposals, zoneOnDateFrom } from "../pipeline";
import { parseReservations } from "./reservations";
import { extractFromTextWithin } from "./text";
import type { TripSpan } from "./text-dates";
import type { EmailImportPlanner, EmailParseResult } from "./types";

export function pickResult(structured: EmailParseResult, text: () => EmailParseResult): EmailParseResult {
  return structured.proposals.length > 0 || structured.cancelled > 0 ? structured : text();
}

export function spanOf(existing: VisibleItem[]): TripSpan | null {
  if (existing.length === 0) return null;
  const starts = existing.map((i) => localDateKey(i.start));
  const ends = existing.map((i) => localDateKey(i.end));
  return { start: starts.reduce((a, b) => (a < b ? a : b)), end: ends.reduce((a, b) => (a > b ? a : b)) };
}

export const planEmailImport: EmailImportPlanner = (input, existing, ctx) => {
  const mapCtx: MapContext = {
    travelerIds: ctx.defaultTravelerIds,
    homeZone: ctx.homeZone,
    zoneOnDate: zoneOnDateFrom(existing, ctx.homeZone),
    geocode: ctx.geocode,
  };
  const result = pickResult(parseReservations(input, mapCtx), () => extractFromTextWithin(input, mapCtx, spanOf(existing)));
  const proposals = result.proposals.map((p) => forTheGroup(p, ctx));
  const entries = planProposals(proposals, existing, proposals);
  return entries.map((entry, i) => (i === 0 ? { ...entry, unparsed: [...new Set([...entry.unparsed, ...result.unparsed])] } : entry));
};
