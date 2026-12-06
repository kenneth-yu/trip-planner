import { DateTime } from "@/domain/time/luxon";
import { formatClockExact, formatShortDate } from "@/domain/time/format";
import { GMAIL_COPY, waitingText } from "./copy";

export type ConnectProblem = "declined" | "expired" | "failed" | "unreachable" | "too_many" | "unfinished";

const CONNECT_PROBLEMS: Record<ConnectProblem, string> = {
  declined: "Google was not connected, so Gmail sync is off.",
  expired: "That took a while, so Google's permission ran out. Try again.",
  failed: "Google did not answer. Try again in a few minutes.",
  unreachable: GMAIL_COPY.unreachable,
  too_many: GMAIL_COPY.tooMany,
  unfinished: GMAIL_COPY.firstCheckUnfinished,
};

export function connectProblemText(value: unknown): string | null {
  return Object.entries(CONNECT_PROBLEMS).find(([problem]) => problem === value)?.[1] ?? null;
}

export function onText(lastCheckedAt: string | null, zone: string, nowIso: string, waiting = 0): string {
  const inbox = waiting > 0 ? ` ${waitingText(waiting)}` : "";
  if (!lastCheckedAt) return `Keeping this trip in sync with Gmail bookings. Not checked yet.${inbox}`;
  const at = DateTime.fromISO(lastCheckedAt, { zone: "utc" }).setZone(zone);
  const today = DateTime.fromISO(nowIso, { zone: "utc" }).setZone(zone);
  const when = at.hasSame(today, "day") ? formatClockExact(at) : formatShortDate(at);
  return `Keeping this trip in sync with Gmail bookings. Last checked ${when}.${inbox}`;
}

export function pausedText(pausedAt: string | null, zone: string): string {
  const day = pausedAt ? ` on ${formatShortDate(DateTime.fromISO(pausedAt, { zone: "utc" }).setZone(zone))}` : "";
  return `Google stopped Seecha's access${day}, so syncing is paused. Connect again to keep it going.`;
}
