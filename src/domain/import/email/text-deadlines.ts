import type { DeadlineKind, Zone } from "../../types";
import { DateTime } from "../../time/luxon";
import { readClock, readNamedZone } from "../patterns";
import { clockAfterDate, clockBeforeDate, countClockShapes, findDates, type DateMention, type YearlessDates } from "./text-dates";

interface DeadlinePattern {
  re: RegExp;
  kind: DeadlineKind;
  whenNoTime: "start" | "end";
}

const PATTERNS: DeadlinePattern[] = [
  { re: /free cancell?ation (?:until|before|through)\s+(.+)/i, kind: "free_cancellation", whenNoTime: "start" },
  { re: /non[- ]?refundable after\s+(?!that)(.+)/i, kind: "free_cancellation", whenNoTime: "end" },
  { re: /cancel or change by\s+(.+)/i, kind: "change", whenNoTime: "start" },
  { re: /partial refund if cancell?ed before\s+(.+)/i, kind: "partial_refund", whenNoTime: "start" },
];

const CONSEQUENCE: Record<DeadlineKind, string> = {
  free_cancellation: "Non refundable after this",
  partial_refund: "Only a partial refund before this, none after",
  change: "Changes cost extra after this",
  other: "Check the booking terms",
};

export function looksLikeDeadline(sentence: string): boolean {
  return PATTERNS.some((p) => p.re.test(sentence));
}

export interface TextDeadline {
  kind: DeadlineKind;
  local: string;
  zone: Zone;
  consequence: string;
}

export type DeadlineRead = { status: "none" } | { status: "unreadable" } | { status: "read"; deadline: TextDeadline };

type ClockRead = { status: "unreadable" } | { status: "read"; clock: string | null };

const AM_PM_CLOCK_TEXT = /\b\d{1,2}(?::\d{2})?\s*(?:am|pm)\b|\b(?:noon|midnight)\b/i;

function readTime(clause: string, date: DateMention): ClockRead {
  const amPm = readClock(clause);
  const twentyFour = clockAfterDate(clause, date) ?? clockBeforeDate(clause, date);
  const unreadClocks = amPm === null ? clause : clause.replace(AM_PM_CLOCK_TEXT, " ");
  if (countClockShapes(unreadClocks) !== (twentyFour === null ? 0 : 1)) return { status: "unreadable" };
  if (amPm !== null && twentyFour !== null && amPm !== twentyFour) return { status: "unreadable" };
  return { status: "read", clock: twentyFour ?? amPm };
}

export function readDeadline(sentence: string, itemZone: Zone | null, yearless: YearlessDates): DeadlineRead {
  for (const p of PATTERNS) {
    const m = p.re.exec(sentence);
    if (!m) continue;
    const zone = readNamedZone(sentence) ?? itemZone;
    const mention = findDates(m[1], yearless)[0];
    const date = mention?.iso ?? null;
    if (mention === undefined || date === null || zone === null) return { status: "unreadable" };
    const time = readTime(m[1], mention);
    if (time.status === "unreadable") return time;
    const { clock } = time;
    const local = clock === null && p.whenNoTime === "end" ? DateTime.fromISO(date).plus({ days: 1 }).toFormat("yyyy-MM-dd'T'00:00") : `${date}T${clock ?? "00:00"}`;
    return { status: "read", deadline: { kind: p.kind, local, zone, consequence: CONSEQUENCE[p.kind] } };
  }
  return { status: "none" };
}

const CANCELLED = [/\b(?:has|have|had|was|were|is)\s+(?:been\s+)?cancell?ed\b/i, /\bcancell?ation\s+(?:is\s+|has been\s+)?confirmed\b/i];
const HEDGED = /\b(?:not|never|if|unless|can|could|may|might|will|would|should|when|whether)\b/i;

export function saysCancelled(sentence: string): boolean {
  return CANCELLED.some((re) => re.test(sentence)) && !HEDGED.test(sentence);
}
