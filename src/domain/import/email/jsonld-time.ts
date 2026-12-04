import { DateTime } from "../../time/luxon";
import type { Zone, ZonedTime } from "../../types";
import { fromLocal } from "../../time/format";

export class Unreadable extends Error {
  constructor() {
    super("unreadable");
    this.name = "Unreadable";
  }
}

const HAS_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
const HAS_OFFSET = /(?:Z|[+-]\d{2}(?::?\d{2})?)$/i;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const WALL = "yyyy-MM-dd'T'HH:mm";
const EARLIEST_YEAR = 1970;
const LATEST_YEAR = 2100;

function inRange(dt: DateTime): DateTime {
  if (dt.year < EARLIEST_YEAR || dt.year > LATEST_YEAR) throw new Unreadable();
  return dt;
}

function attempt<T>(read: () => T): T {
  try {
    return read();
  } catch (e) {
    if (e instanceof Unreadable) throw e;
    throw new Unreadable();
  }
}

export interface ReadInstant {
  time: ZonedTime;
  wallClockDiffers: boolean;
}

export function isDateOnly(text: string): boolean {
  return DATE_ONLY.test(text.trim());
}

export function readDateTime(text: string, zone: Zone): ReadInstant {
  const trimmed = text.trim();
  if (!HAS_TIME.test(trimmed)) throw new Unreadable();
  return attempt(() => {
    if (HAS_OFFSET.test(trimmed)) {
      const stated = inRange(DateTime.fromISO(trimmed, { setZone: true }));
      const inZone = stated.setZone(zone);
      return { time: { at: stated.toUTC().toISO(), zone }, wallClockDiffers: stated.toFormat(WALL) !== inZone.toFormat(WALL) };
    }
    const local = inRange(DateTime.fromISO(trimmed, { zone }));
    return { time: { at: local.toUTC().toISO(), zone }, wallClockDiffers: false };
  });
}

export function readDay(text: string): string {
  const trimmed = text.trim();
  if (!DATE_ONLY.test(trimmed)) throw new Unreadable();
  return attempt(() => inRange(DateTime.fromISO(trimmed, { zone: "utc" })).toISODate());
}

export function atClock(day: string, clock: string, zone: Zone): ZonedTime {
  return attempt(() => fromLocal(`${day}T${clock}`, zone));
}

export function localDay(text: string): string {
  const trimmed = text.trim();
  if (DATE_ONLY.test(trimmed)) return readDay(trimmed);
  if (!HAS_TIME.test(trimmed)) throw new Unreadable();
  return attempt(() => inRange(DateTime.fromISO(trimmed.slice(0, 10), { zone: "utc" })).toISODate());
}

export function endsBeforeStart(start: ZonedTime, end: ZonedTime): boolean {
  return Date.parse(end.at) < Date.parse(start.at);
}
