import type { ServiceContext } from "./context";
import { cachedGeocoder } from "../places/geocoder";
import { zoneOnDateFrom } from "@/domain/import/pipeline";
import { resolvePlace, type GeoHit, type PlaceContext, type PlaceQuery } from "@/domain/time/resolve-place";
import type { VisibleItem } from "@/domain/visibility/project";
import type { Zone } from "@/domain/types";

export function lookupText(q: PlaceQuery): string {
  return [q.address, q.city, q.country].filter(Boolean).join(", ");
}

const timedOut = (e: unknown) => e instanceof DOMException && (e.name === "TimeoutError" || e.name === "AbortError");

export interface LookupLimits {
  budget?: AbortSignal;
  stopOnError?: boolean;
}

export async function placeContextFor(ctx: ServiceContext, items: VisibleItem[], homeZone: Zone, queries: PlaceQuery[], limits: LookupLimits = {}): Promise<PlaceContext> {
  const { budget, stopOnError = false } = limits;
  const zoneOnDate = zoneOnDateFrom(items, homeZone);
  if (!ctx.geocoder) return { homeZone, zoneOnDate };
  const geocoder = cachedGeocoder(ctx.db, ctx.geocoder);
  const hits = new Map<string, GeoHit | null>();
  for (const q of queries) {
    const text = lookupText(q);
    if (!q.address || hits.has(text)) continue;
    if (resolvePlace(q).status === "sure") continue;
    if (budget?.aborted) break;
    try {
      hits.set(text, await geocoder.lookup(text, budget));
    } catch (e) {
      if (stopOnError) {
        console.error("Address lookups stopped for this sync", { error: e instanceof Error ? e.name : "unknown" });
        break;
      }
      if (!timedOut(e)) throw e;
      if (budget?.aborted) break;
      hits.set(text, null);
    }
  }
  return { homeZone, zoneOnDate, geocode: (q) => hits.get(lookupText(q)) ?? null };
}
