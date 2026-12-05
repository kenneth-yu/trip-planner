import type { Zone, ZonedTime } from "../../types";
import { fromLocal } from "../../time/format";
import { airportByCode, airportZone } from "../../time/places";
import { airlineFor } from "../airlines";
import type { MapContext } from "../calendar-event";
import { extractFlightNumber, readClock } from "../patterns";
import type { ProposedItem } from "../proposal";
import { clockAfterDate, findDates, type DateMention, type YearlessDates } from "./text-dates";
import { looksLikeDeadline } from "./text-deadlines";
import { privateRows } from "./text-private";
import { isPersonal, labelBefore, type Unit } from "./text-units";

export const MAX_SEGMENT_UNITS = 6;

const FLIGHT = /\b([A-Z]{2}|[A-Z]\d|\d[A-Z])\s?(\d{1,4})\b(?![A-Za-z:])/g;
const TIME = /\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b|\b(noon|midnight)\b/gi;
const AIRPORT_CODE = /\b[A-Z]{3}\b/g;
const STAY_START = /^\s*[-*•]?\s*check[- ]?(?:in|out)\b|^\s*[-*•]?\s*(?:hotel|property)(?: name)?\s*:/i;
const NOT_AIRPORTS = new Set([
  "JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC",
  "MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN",
  "USD", "JPY", "HKD", "CNY", "RMB", "EUR", "GBP", "PNR", "THE", "AND", "FOR", "YOU", "NOT", "ALL", "ARE", "PAY", "TAX", "FEE", "VAT", "NEW", "OLD", "ONE", "TWO", "SEE", "OUT",
]);

export function isStayUnit(text: string): boolean {
  return STAY_START.test(text);
}

export function flightNumbersIn(text: string): string[] {
  const found: string[] = [];
  const saysFlight = /\bflight\b/i.test(text);
  for (const m of text.matchAll(FLIGHT)) {
    const number = `${m[1]}${m[2]}`;
    if (extractFlightNumber(m[0]) !== number) continue;
    if (!saysFlight && airlineFor(number) === null) continue;
    if (!found.includes(number)) found.push(number);
  }
  return found;
}

interface Occurrence {
  code: string;
  from: boolean;
  to: boolean;
}

function airportOccurrences(text: string): Occurrence[] {
  const found: Occurrence[] = [];
  for (const m of text.matchAll(AIRPORT_CODE)) {
    if (NOT_AIRPORTS.has(m[0]) || airportByCode(m[0]) === null) continue;
    const before = text.slice(Math.max(0, m.index - 16), m.index);
    const last = [...before.matchAll(/(depart\w*|leav\w*|from|origin)|(arriv\w*|land\w*|\bto\b|destination|→|->|—>|–>)/gi)].at(-1);
    found.push({ code: m[0], from: last?.[1] !== undefined, to: last?.[2] !== undefined });
  }
  return found;
}

export function readRoute(units: Unit[]): { from: string | null; to: string | null } {
  const occurrences = units.flatMap((u) => airportOccurrences(u.text));
  const distinct = [...new Set(occurrences.map((o) => o.code))];
  let from = occurrences.find((o) => o.from)?.code ?? null;
  let to = occurrences.find((o) => o.to)?.code ?? null;
  if (from !== null && from === to) to = null;
  if (distinct.length === 2) {
    const other = (code: string | null) => distinct.find((c) => c !== code) ?? null;
    if (from === null && to === null) {
      from = distinct[0];
      to = distinct[1];
    } else if (to === null) to = other(from);
    else if (from === null) from = other(to);
  }
  return { from, to };
}

export interface LegFacts {
  head: Unit[];
  unread: Unit[];
  depDate: DateMention | null;
  arrDate: DateMention | null;
  depTime: string | null;
  arrTime: string | null;
  from: string | null;
  to: string | null;
  text: string;
  range: [number, number];
}

const NO_YEAR: YearlessDates = () => null;

function clocksIn(text: string): { clock: string; index: number }[] {
  const found: { clock: string; index: number }[] = [];
  for (const m of text.matchAll(TIME)) {
    const clock = readClock(m[0]);
    if (clock !== null) found.push({ clock, index: m.index });
  }
  for (const mention of findDates(text, NO_YEAR)) {
    const clock = clockAfterDate(text, mention);
    if (clock !== null) found.push({ clock, index: mention.index });
  }
  return found.sort((a, b) => a.index - b.index);
}

function readTimes(units: Unit[]): { dep: string | null; arr: string | null; ambiguous: Unit[] } {
  let dep: string | null = null;
  let arr: string | null = null;
  const loose: { clock: string; unit: Unit }[] = [];
  for (const unit of units) {
    for (const { clock, index } of clocksIn(unit.text)) {
      const label = labelBefore(unit.text, index);
      if (label === "other") continue;
      if (label === "dep") dep ??= clock;
      else if (label === "arr") arr ??= clock;
      else loose.push({ clock, unit });
    }
  }
  const slots = (dep === null ? 1 : 0) + (arr === null ? 1 : 0);
  if (loose.length > slots) return { dep, arr, ambiguous: [...new Map(loose.map((l) => [l.unit.index, l.unit])).values()] };
  for (const l of loose) {
    if (dep === null) dep = l.clock;
    else arr = l.clock;
  }
  return { dep, arr, ambiguous: [] };
}

function readDates(units: Unit[], yearless: YearlessDates): { dep: DateMention | null; arr: DateMention | null; unread: Unit[] } {
  let dep: DateMention | null = null;
  let arr: DateMention | null = null;
  const unread: Unit[] = [];
  for (const unit of units) {
    for (const mention of findDates(unit.text, yearless)) {
      const label = labelBefore(unit.text, mention.index);
      if (label === "other") continue;
      if (mention.iso === null) unread.push(unit);
      if (label === "arr") arr ??= mention;
      else if (dep === null) dep = mention;
      else if (dep.iso !== mention.iso) unread.push(unit);
    }
  }
  return { dep, arr, unread };
}

export function readLeg(units: Unit[], yearless: YearlessDates): LegFacts {
  const facts = units.filter((u, i) => !isPersonal(u.text) && (i === 0 || !looksLikeDeadline(u.text)));
  const dates = readDates(facts, yearless);
  const times = readTimes(facts);
  const route = readRoute(facts);
  return {
    head: [units[0]],
    unread: [...dates.unread, ...times.ambiguous],
    depDate: dates.dep,
    arrDate: dates.arr,
    depTime: times.dep,
    arrTime: times.arr,
    from: route.from,
    to: route.to,
    text: units.filter((u) => !isPersonal(u.text)).map((u) => u.text).join("\n"),
    range: [units[0].index, units[units.length - 1].index],
  };
}

function readable(a: DateMention | null, b: DateMention | null): DateMention | null {
  if (a?.iso) return a;
  if (b?.iso) return b;
  return a ?? b;
}

export function mergeLegs(a: LegFacts, b: LegFacts): LegFacts {
  return {
    head: [...a.head, ...b.head],
    unread: [...a.unread, ...b.unread],
    depDate: readable(a.depDate, b.depDate),
    arrDate: readable(a.arrDate, b.arrDate),
    depTime: a.depTime ?? b.depTime,
    arrTime: a.arrTime ?? b.arrTime,
    from: a.from ?? b.from,
    to: a.to ?? b.to,
    text: `${a.text}\n${b.text}`,
    range: [Math.min(a.range[0], b.range[0]), Math.max(a.range[1], b.range[1])],
  };
}

export interface Segment {
  number: string;
  units: Unit[];
}

export function flightSegments(units: Unit[]): { segments: Segment[]; ambiguous: Unit[] } {
  const numbers = units.map((u) => flightNumbersIn(u.text));
  const segments: Segment[] = [];
  const ambiguous: Unit[] = [];
  numbers.forEach((found, i) => {
    if (found.length === 0) return;
    if (found.length > 1) {
      ambiguous.push(units[i]);
      return;
    }
    const taken = [units[i]];
    for (let j = i + 1; j < units.length && taken.length < MAX_SEGMENT_UNITS; j++) {
      if (units[j].para !== units[i].para || numbers[j].length > 0 || isStayUnit(units[j].text)) break;
      taken.push(units[j]);
    }
    segments.push({ number: found[0], units: taken });
  });
  return { segments, ambiguous };
}

export interface BuiltFlight {
  proposal: ProposedItem;
  unread: Unit[];
}

function zoned(iso: string, clock: string | null, zone: Zone): ZonedTime {
  return fromLocal(`${iso}T${clock ?? "00:00"}`, zone);
}

export function buildFlight(number: string, facts: LegFacts, ctx: MapContext): BuiltFlight | null {
  const depIso = facts.depDate?.iso ?? null;
  if (depIso === null) return null;
  const fromZone = facts.from === null ? null : airportZone(facts.from);
  const toZone = facts.to === null ? null : airportZone(facts.to);
  const problems: string[] = [];
  if (!fromZone) problems.push("Which airport does this flight leave from?");
  if (!toZone) problems.push("Which airport does this flight land at?");
  const startZone = fromZone ?? ctx.homeZone;
  const endZone = toZone ?? ctx.homeZone;
  const start = zoned(depIso, facts.depTime, startZone);
  if (facts.depTime === null) problems.push("What time does this flight leave?");
  const unread = [...facts.unread];
  const arrivalUnreadable = facts.arrDate !== null && facts.arrDate.iso === null;
  const arrIso = facts.arrDate === null ? depIso : facts.arrDate.iso;
  const arrTime = arrivalUnreadable ? null : facts.arrTime;
  const readEnd = arrIso === null ? null : zoned(arrIso, arrTime, endZone);
  let end: ZonedTime = readEnd ?? { at: start.at, zone: endZone };
  if (arrTime === null) {
    problems.push("What time does this flight land?");
    if (Date.parse(end.at) < Date.parse(start.at)) end = { at: start.at, zone: endZone };
  } else if (Date.parse(end.at) < Date.parse(start.at)) {
    problems.push("This ends before it starts. Check both times.");
  }
  const airline = airlineFor(number) ?? undefined;
  return {
    proposal: {
      type: "flight",
      title: number,
      start,
      end,
      startIsEstimated: facts.depTime === null,
      endIsEstimated: arrTime === null,
      location: null,
      flight: { flightNumber: number, fromAirport: facts.from ?? "", toAirport: facts.to ?? "", airline },
      travelerIds: [...ctx.travelerIds],
      private: privateRows(facts.text, ctx.travelerIds),
      deadlines: [],
      notes: "",
      status: "needs_review",
      problems,
    },
    unread,
  };
}
