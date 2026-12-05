import { DateTime } from "../../time/luxon";

export interface TripSpan {
  start: string;
  end: string;
}

export interface MonthDay {
  month: number;
  day: number;
}

export interface DateMention {
  index: number;
  length: number;
  iso: string | null;
  hasYear: boolean;
}

export type YearlessDates = (md: MonthDay) => string | null;

const FIRST_YEAR = 1970;
const LAST_YEAR = 2100;
const LOOKAHEAD_YEARS = 8;

const MONTH_WORDS = [
  ["january", "jan"],
  ["february", "feb"],
  ["march", "mar"],
  ["april", "apr"],
  ["may"],
  ["june", "jun"],
  ["july", "jul"],
  ["august", "aug"],
  ["september", "sept", "sep"],
  ["october", "oct"],
  ["november", "nov"],
  ["december", "dec"],
];

function spellings(word: string): string[] {
  return [word[0].toUpperCase() + word.slice(1), word.toUpperCase()];
}

const MONTH_LOOKUP = new Map<string, number>(MONTH_WORDS.flatMap((words, i) => words.flatMap((w) => spellings(w).map((s): [string, number] => [s, i + 1]))));
const MONTH_SOURCE = [...MONTH_LOOKUP.keys()].sort((a, b) => b.length - a.length).join("|");
const YEAR_SOURCE = "(19[7-9]\\d|20\\d{2}|2100)";
const ORDINAL = "(?:st|nd|rd|th)?";

const DATE_PATTERN = new RegExp(
  [
    "\\b(\\d{4})-(\\d{2})-(\\d{2})\\b",
    `\\b(${MONTH_SOURCE})\\.?\\s+(\\d{1,2})${ORDINAL}\\b(?:,?\\s+${YEAR_SOURCE}(?![\\d:]))?`,
    `\\b(\\d{1,2})${ORDINAL}\\s+(${MONTH_SOURCE})\\b\\.?(?:,?\\s+${YEAR_SOURCE}(?![\\d:]))?`,
  ].join("|"),
  "g",
);

function daysIn(year: number, month: number): number {
  return DateTime.fromObject({ year, month }, { zone: "utc" }).daysInMonth;
}

export function isoOf(year: number, month: number, day: number): string | null {
  if (year < FIRST_YEAR || year > LAST_YEAR || month < 1 || month > 12 || day < 1) return null;
  if (day > daysIn(year, month)) return null;
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function mentionFrom(m: RegExpExecArray, yearless: YearlessDates): DateMention {
  const base = { index: m.index, length: m[0].length };
  if (m[1] !== undefined) return { ...base, iso: isoOf(Number(m[1]), Number(m[2]), Number(m[3])), hasYear: true };
  const monthWord = m[4] ?? m[8];
  const dayText = m[5] ?? m[7];
  const yearText = m[6] ?? m[9];
  const month = MONTH_LOOKUP.get(monthWord);
  const day = Number(dayText);
  if (month === undefined) return { ...base, iso: null, hasYear: yearText !== undefined };
  if (yearText !== undefined) return { ...base, iso: isoOf(Number(yearText), month, day), hasYear: true };
  if (day < 1 || day > 31) return { ...base, iso: null, hasYear: false };
  return { ...base, iso: yearless({ month, day }), hasYear: false };
}

export function findDates(text: string, yearless: YearlessDates): DateMention[] {
  const found: DateMention[] = [];
  let end = 0;
  for (const m of text.matchAll(DATE_PATTERN)) {
    if (m.index < end) continue;
    found.push(mentionFrom(m, yearless));
    end = m.index + m[0].length;
  }
  return found;
}

const NOT_AM_PM_OR_DURATION = "(?!\\s*[ap]\\.?m\\b)(?!\\s*(?:h|hrs?|hours?|m|mins?|minutes?)\\b)";
const CLOCK_24 = `(\\d{1,2}):(\\d{2})(?![\\d:])${NOT_AM_PM_OR_DURATION}`;
const CLOCK_AFTER_DATE = new RegExp(`^,?\\s+${CLOCK_24}`, "i");
const CLOCK_BEFORE_DATE = new RegExp(`(?<![\\d:])${CLOCK_24},?\\s+$`, "i");
const CLOCK_SHAPE = new RegExp(`\\d:\\d{2}(?::\\d+)*${NOT_AM_PM_OR_DURATION}`, "gi");

function clock24(m: RegExpExecArray | null): string | null {
  if (!m) return null;
  const hour = Number(m[1]);
  const minute = Number(m[2]);
  if (hour > 23 || minute > 59) return null;
  return `${String(hour).padStart(2, "0")}:${m[2]}`;
}

export function clockAfterDate(text: string, mention: DateMention): string | null {
  return clock24(CLOCK_AFTER_DATE.exec(text.slice(mention.index + mention.length)));
}

export function clockBeforeDate(text: string, mention: DateMention): string | null {
  return clock24(CLOCK_BEFORE_DATE.exec(text.slice(0, mention.index)));
}

export function countClockShapes(text: string): number {
  return [...text.matchAll(CLOCK_SHAPE)].length;
}

export function receivedDay(receivedAt: string | null): string | null {
  if (receivedAt === null) return null;
  const ms = Date.parse(receivedAt);
  if (!Number.isFinite(ms)) return null;
  const year = new Date(ms).getUTCFullYear();
  if (year < FIRST_YEAR || year > LAST_YEAR) return null;
  return DateTime.fromMillis(ms, { zone: "utc" }).toISODate();
}

export function firstOnOrAfter(md: MonthDay, from: string): string | null {
  const startYear = Number(from.slice(0, 4));
  for (let year = startYear; year <= startYear + LOOKAHEAD_YEARS; year++) {
    const iso = isoOf(year, md.month, md.day);
    if (iso !== null && iso >= from) return iso;
  }
  return null;
}

export function insideSpan(md: MonthDay, span: TripSpan): string | null {
  const startYear = Number(span.start.slice(0, 4));
  const endYear = Number(span.end.slice(0, 4));
  for (let year = startYear; year <= endYear; year++) {
    const iso = isoOf(year, md.month, md.day);
    if (iso !== null && iso >= span.start && iso <= span.end) return iso;
  }
  return null;
}

export function yearlessDates(span: TripSpan | null, receivedAt: string | null): YearlessDates {
  const received = receivedDay(receivedAt);
  return (md) => {
    const inTrip = span ? insideSpan(md, span) : null;
    if (inTrip !== null) return inTrip;
    return received === null ? null : firstOnOrAfter(md, received);
  };
}
