import { fromLocal } from "../../time/format";
import { placeZone } from "../../time/resolve-place";
import { DEFAULT_CHECK_IN, DEFAULT_CHECK_OUT, type MapContext } from "../calendar-event";
import { extractStayTimes } from "../patterns";
import type { ProposedItem } from "../proposal";
import { findDates, type YearlessDates } from "./text-dates";
import { privateRows } from "./text-private";
import { isPersonal, mentionsLinkOrAddress, type Unit } from "./text-units";

const CHECK_IN = /^\s*[-*•]?\s*check[- ]?in\b/i;
const CHECK_OUT = /^\s*[-*•]?\s*check[- ]?out\b/i;
const HOTEL = /^\s*[-*•]?\s*(hotel|property)(?: name)?\s*:\s*(.+)$/i;
const ADDRESS = /^\s*[-*•]?\s*address\s*:\s*(.+)$/i;
const MAX_NAME = 100;
const MAX_ADDRESS = 200;

interface Pending {
  para: number;
  name: string | null;
  kind: "hotel" | "rental" | "other";
  address: string | null;
  ins: Unit[];
  outs: Unit[];
}

export interface BuiltStay {
  proposal: ProposedItem;
  range: [number, number];
  unread: Unit[];
}

export interface StayRead {
  built: BuiltStay[];
  unread: Unit[];
}

function splitCheckOut(unit: Unit): Unit[] {
  const at = unit.text.slice(1).search(/\scheck[- ]?out\b/i);
  if (at === -1 || !CHECK_IN.test(unit.text)) return [unit];
  return [
    { ...unit, text: unit.text.slice(0, at + 1).trim() },
    { ...unit, text: unit.text.slice(at + 1).trim() },
  ];
}

function emptyPending(para: number): Pending {
  return { para, name: null, kind: "hotel", address: null, ins: [], outs: [] };
}

function kindOf(label: string, name: string): Pending["kind"] {
  if (label.toLowerCase() === "hotel") return "hotel";
  return /airbnb|vrbo|apartment|rental|villa/i.test(name) ? "rental" : "other";
}

function usable(value: string, max: number): string | null {
  const trimmed = value.trim();
  if (trimmed === "" || trimmed.length > max || mentionsLinkOrAddress(trimmed)) return null;
  return trimmed;
}

function clockOf(units: Unit[], side: "checkIn" | "checkOut"): string | null {
  for (const unit of units) {
    const clock = extractStayTimes(unit.text)[side];
    if (clock !== null) return clock;
  }
  return null;
}

export function readStays(units: Unit[], yearless: YearlessDates, ctx: MapContext, paragraphs: Map<number, Unit[]>): StayRead {
  const built: BuiltStay[] = [];
  const unread: Unit[] = [];
  let cur: Pending | null = null;
  const shared = new Map<Unit[], { private: ProposedItem["private"]; range: [number, number] }>();

  const sharedFor = (paragraphUnits: Unit[]) => {
    const known = shared.get(paragraphUnits);
    if (known !== undefined) return known;
    const indexes = paragraphUnits.map((u) => u.index);
    const range: [number, number] = [indexes.reduce((a, b) => Math.min(a, b)), indexes.reduce((a, b) => Math.max(a, b))];
    const made = { private: privateRows(paragraphUnits.filter((u) => !isPersonal(u.text)).map((u) => u.text).join("\n"), ctx.travelerIds), range };
    shared.set(paragraphUnits, made);
    return made;
  };

  const flush = () => {
    const stay = cur;
    cur = null;
    if (stay === null || (stay.ins.length === 0 && stay.outs.length === 0)) return;
    const inUnit = stay.ins.find((u) => findDates(u.text, yearless).length > 0);
    const outUnit = stay.outs.find((u) => findDates(u.text, yearless).length > 0);
    const inDate = inUnit ? findDates(inUnit.text, yearless)[0].iso : null;
    const outDate = outUnit ? findDates(outUnit.text, yearless)[0].iso : null;
    const all = [...stay.ins, ...stay.outs];
    if (inDate === null || outDate === null) {
      unread.push(...all);
      return;
    }
    const placed = placeZone(stay.address === null ? {} : { address: stay.address }, inDate, ctx);
    const problems: string[] = [];
    if (placed.problem) problems.push(placed.problem);
    const checkIn = clockOf(stay.ins, "checkIn");
    const checkOut = clockOf(stay.outs, "checkOut");
    const start = fromLocal(`${inDate}T${checkIn ?? DEFAULT_CHECK_IN}`, placed.zone);
    const end = fromLocal(`${outDate}T${checkOut ?? DEFAULT_CHECK_OUT}`, placed.zone);
    if (Date.parse(end.at) < Date.parse(start.at)) problems.push("This ends before it starts. Check both times.");
    if (stay.name === null) problems.push("What is this stay called?");
    const title = stay.name ?? "Stay";
    const paragraphUnits = paragraphs.get(stay.para) ?? all;
    const paragraph = sharedFor(paragraphUnits);
    built.push({
      proposal: {
        type: "stay",
        title,
        start,
        end,
        startIsEstimated: checkIn === null,
        endIsEstimated: checkOut === null,
        location: { ...(stay.name === null ? {} : { name: stay.name }), ...(stay.address === null ? {} : { address: stay.address }), ...(placed.city ? { city: placed.city } : {}) },
        stay: { propertyName: title, kind: stay.kind },
        travelerIds: [...ctx.travelerIds],
        private: structuredClone(paragraph.private),
        deadlines: [],
        notes: "",
        status: "needs_review",
        problems,
      },
      range: paragraph.range,
      unread: [],
    });
  };

  for (const original of units) {
    for (const unit of splitCheckOut(original)) {
      const hotel = HOTEL.exec(unit.text);
      if (hotel) {
        const pending: Pending | null = cur;
        if (pending !== null && (pending.name !== null || (pending.para !== unit.para && (pending.ins.length > 0 || pending.outs.length > 0)))) flush();
        const name = usable(hotel[2], MAX_NAME);
        cur ??= emptyPending(unit.para);
        cur.name = name;
        cur.kind = kindOf(hotel[1], name ?? "");
        continue;
      }
      const address = ADDRESS.exec(unit.text);
      if (address) {
        if (cur !== null && cur.para === unit.para && cur.address === null) cur.address = usable(address[1], MAX_ADDRESS);
        continue;
      }
      const isIn = CHECK_IN.test(unit.text);
      const isOut = !isIn && CHECK_OUT.test(unit.text);
      if (!isIn && !isOut) continue;
      const dated = findDates(unit.text, yearless).length > 0;
      const pending: Pending | null = cur;
      if (pending !== null && dated && (isIn ? pending.ins : pending.outs).some((u) => findDates(u.text, yearless).length > 0)) flush();
      cur ??= emptyPending(unit.para);
      (isIn ? cur.ins : cur.outs).push(unit);
    }
  }
  flush();
  return { built, unread };
}
