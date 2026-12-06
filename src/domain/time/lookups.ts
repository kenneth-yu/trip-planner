import type { ZonedTime } from "../types";
import { instantMs, localDateKey } from "./format";
import { memo } from "./memo";
import { resolvePlace } from "./resolve-place";

export interface Lookups {
  dateKey: (t: ZonedTime) => string;
  ms: (t: ZonedTime | string) => number;
  placeCity: (text: string) => string | null;
}

function placeCity(text: string): string | null {
  const r = resolvePlace({ address: text });
  return r.status === "unknown" ? null : r.city;
}

export const direct: Lookups = { dateKey: localDateKey, ms: instantMs, placeCity };

export function lookups(): Lookups {
  return {
    dateKey: memo((t: ZonedTime) => `${t.zone} ${t.at}`, localDateKey),
    ms: memo((t: ZonedTime | string) => (typeof t === "string" ? t : t.at), instantMs),
    placeCity: memo((text: string) => text, placeCity),
  };
}
