import type { MapContext } from "../calendar-event";
import { fromLocal } from "../../time/format";
import type { ProposedItem } from "../proposal";
import { htmlToText } from "./html-text";
import { yearlessDates, type TripSpan } from "./text-dates";
import { readDeadline, saysCancelled } from "./text-deadlines";
import { buildFlight, flightSegments, mergeLegs, readLeg, type LegFacts } from "./text-flights";
import { hasLabelledCode } from "./text-private";
import { readStays } from "./text-stays";
import { isPersonal, mentionsLinkOrAddress, toUnits, type Unit } from "./text-units";
import { MAX_EMAIL_BYTES, type EmailInput, type EmailParseResult, type EmailParser } from "./types";

export const MAX_UNPARSED_LINES = 10;
export const MAX_UNPARSED_CHARS = 300;
export const MAX_TEXT_PROPOSALS = 50;
const TOO_MUCH = "This email has more booking facts than we read at once. Add the rest by hand.";

interface Built {
  proposal: ProposedItem;
  at: number;
  ranges: [number, number][];
}

function textOf(input: EmailInput): string {
  const plain = input.text === null ? "" : input.text.slice(0, MAX_EMAIL_BYTES);
  if (plain.trim() !== "" || input.html === null) return plain;
  return htmlToText(input.html);
}

function shown(units: Unit[], overflow: boolean): string[] {
  const seen = new Set<string>();
  const lines: string[] = [];
  const ordered = [...new Map(units.map((u) => [u.index, u])).values()].sort((a, b) => a.index - b.index);
  for (const unit of ordered) {
    if (mentionsLinkOrAddress(unit.text) || isPersonal(unit.text)) continue;
    const line = [...unit.text.replace(/\s+/g, " ").trim()].slice(0, MAX_UNPARSED_CHARS).join("");
    if (line === "" || seen.has(line)) continue;
    seen.add(line);
    lines.push(line);
  }
  if (!overflow && lines.length <= MAX_UNPARSED_LINES) return lines;
  return [...lines.slice(0, MAX_UNPARSED_LINES - 1), TOO_MUCH];
}

function paragraphsOutside(units: Unit[], taken: [number, number][]): Map<number, Unit[]> {
  const grouped = new Map<number, Unit[]>();
  const covered = new Set<number>();
  for (const [from, to] of taken) for (let i = from; i <= to; i++) covered.add(i);
  for (const unit of units) {
    if (covered.has(unit.index)) continue;
    const group = grouped.get(unit.para);
    if (group === undefined) grouped.set(unit.para, [unit]);
    else group.push(unit);
  }
  return grouped;
}

export function extractFromTextWithin(input: EmailInput, ctx: MapContext, span: TripSpan | null): EmailParseResult {
  const { units, overflow } = toUnits(textOf(input));
  if (units.some((u) => saysCancelled(u.text))) return { proposals: [], unparsed: [], cancelled: 1 };
  const yearless = yearlessDates(span, input.receivedAt);
  const unread: Unit[] = [];
  const built: Built[] = [];

  const { segments, ambiguous } = flightSegments(units);
  unread.push(...ambiguous);
  const legs = new Map<string, LegFacts>();
  for (const segment of segments) {
    const facts = readLeg(segment.units, yearless);
    const known = legs.get(segment.number);
    legs.set(segment.number, known === undefined ? facts : mergeLegs(known, facts));
  }
  for (const [number, facts] of legs) {
    const flight = buildFlight(number, facts, ctx);
    if (flight === null) {
      unread.push(...facts.head, ...facts.unread);
      continue;
    }
    unread.push(...flight.unread);
    built.push({ proposal: flight.proposal, at: facts.range[0], ranges: [facts.range] });
  }

  const flightRanges = built.flatMap((b) => b.ranges);
  const stays = readStays(units, yearless, ctx, paragraphsOutside(units, flightRanges), MAX_TEXT_PROPOSALS + 1 - built.length);
  unread.push(...stays.unread);
  for (const stay of stays.built) built.push({ proposal: stay.proposal, at: stay.range[0], ranges: [stay.range] });

  built.sort((a, b) => a.at - b.at);
  const kept = built.slice(0, MAX_TEXT_PROPOSALS);
  const tooMany = overflow || built.length > kept.length;

  for (const unit of units) {
    const owner = kept.find((b) => b.ranges.some(([from, to]) => unit.index >= from && unit.index <= to)) ?? (kept.length === 1 ? kept[0] : null);
    const read = readDeadline(unit.text, owner === null ? null : owner.proposal.start.zone, yearless);
    if (read.status === "none") continue;
    if (read.status === "unreadable" || owner === null) {
      unread.push(unit);
      continue;
    }
    const { deadline } = read;
    const at = fromLocal(deadline.local, deadline.zone);
    const duplicate = owner.proposal.deadlines.some((d) => d.kind === deadline.kind && d.at.at === at.at);
    if (!duplicate) owner.proposal.deadlines.push({ kind: deadline.kind, at, consequence: deadline.consequence, source: "parsed" });
  }

  const allRanges = kept.flatMap((b) => b.ranges);
  for (const unit of units) {
    if (allRanges.some(([from, to]) => unit.index >= from && unit.index <= to)) continue;
    if (hasLabelledCode(unit.text)) unread.push(unit);
  }

  return { proposals: kept.map((b) => b.proposal), unparsed: shown(unread, tooMany), cancelled: 0 };
}

export const extractFromText: EmailParser = (input, ctx) => extractFromTextWithin(input, ctx, null);
