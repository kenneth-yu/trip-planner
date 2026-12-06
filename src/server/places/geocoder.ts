import { createHash } from "node:crypto";
import { eq, lt, sql } from "drizzle-orm";
import { z } from "zod";
import * as t from "../db/schema";
import type { DbOrTx } from "../repo/trip-repo";
import type { GeoHit } from "@/domain/time/resolve-place";

export interface Geocoder {
  lookup(query: string, signal?: AbortSignal): Promise<GeoHit | null>;
}

export const GEOCODE_TIMEOUT_MS = 5_000;

const NominatimResult = z.array(z.object({ lat: z.string(), lon: z.string(), display_name: z.string() }));

export function nominatimGeocoder(opts: { userAgent: string; minIntervalMs?: number; fetchImpl?: typeof fetch; baseUrl?: string }): Geocoder {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const minInterval = opts.minIntervalMs ?? 1100;
  let lastStart = Number.NEGATIVE_INFINITY;
  let queue: Promise<void> = Promise.resolve();
  const waitForInterval = async () => {
    for (let wait = lastStart + minInterval - Date.now(); wait > 0; wait = lastStart + minInterval - Date.now()) {
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
  };
  return {
    async lookup(query, signal) {
      const url = new URL(opts.baseUrl ?? "https://nominatim.openstreetmap.org/search");
      url.searchParams.set("q", query);
      url.searchParams.set("format", "jsonv2");
      url.searchParams.set("limit", "1");
      const previous = queue;
      const turn = Promise.withResolvers<void>();
      queue = turn.promise;
      await previous;
      await waitForInterval();
      let pending: Promise<Response>;
      try {
        signal?.throwIfAborted();
        const timeout = AbortSignal.timeout(GEOCODE_TIMEOUT_MS);
        pending = fetchImpl(url, { headers: { "user-agent": opts.userAgent, "accept-language": "en" }, signal: signal ? AbortSignal.any([timeout, signal]) : timeout });
      } finally {
        lastStart = Date.now();
        turn.resolve();
      }
      const res = await pending;
      if (!res.ok) throw new Error(`Address lookup failed: ${res.status}`);
      const [hit] = NominatimResult.parse(await res.json());
      return hit ? { lat: Number(hit.lat), lng: Number(hit.lon), label: hit.display_name } : null;
    },
  };
}

export class FakeGeocoder implements Geocoder {
  calls: string[] = [];
  constructor(private readonly known: Record<string, GeoHit>) {}
  async lookup(query: string) {
    this.calls.push(query);
    return this.known[query] ?? null;
  }
}

export function geocodeKey(query: string): string {
  return createHash("sha256").update(query.trim().toLowerCase().replace(/\s+/g, " ")).digest("hex");
}

const CachedHit = z.object({ lat: z.number(), lng: z.number(), label: z.string() }).nullable();

export const GEOCODE_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const GEOCODE_CACHE_MAX_ROWS = 5000;

export function cachedGeocoder(db: DbOrTx, inner: Geocoder, opts: { now?: () => Date; maxRows?: number } = {}): Geocoder {
  const now = opts.now ?? (() => new Date());
  const maxRows = opts.maxRows ?? GEOCODE_CACHE_MAX_ROWS;
  return {
    async lookup(query, signal) {
      const key = geocodeKey(query);
      const oldest = new Date(now().getTime() - GEOCODE_CACHE_TTL_MS);
      const [row] = await db.select().from(t.geocodeCache).where(eq(t.geocodeCache.key, key));
      if (row && row.createdAt >= oldest) return CachedHit.parse(row.hit);
      const hit = await inner.lookup(query, signal);
      await db.insert(t.geocodeCache).values({ key, hit, createdAt: now() }).onConflictDoUpdate({ target: t.geocodeCache.key, set: { hit, createdAt: now() } });
      await db.delete(t.geocodeCache).where(lt(t.geocodeCache.createdAt, oldest));
      await db.delete(t.geocodeCache).where(sql`${t.geocodeCache.key} in (select ${t.geocodeCache.key} from ${t.geocodeCache} order by ${t.geocodeCache.createdAt} desc offset ${maxRows})`);
      return hit;
    },
  };
}
