import { sentences } from "../patterns";
import { normalizeText } from "./html-text";

export interface Unit {
  index: number;
  para: number;
  text: string;
}

export const MAX_UNIT_CHARS = 1000;
export const MAX_UNITS = 20000;

export function toUnits(text: string): { units: Unit[]; overflow: boolean } {
  const units: Unit[] = [];
  let para = 0;
  for (const line of normalizeText(text).split("\n")) {
    if (line === "") {
      para += 1;
      continue;
    }
    for (const piece of sentences(line)) {
      if (units.length >= MAX_UNITS) return { units, overflow: true };
      units.push({ index: units.length, para, text: piece.slice(0, MAX_UNIT_CHARS) });
    }
  }
  return { units, overflow: false };
}

export type Label = "dep" | "arr" | "other" | null;

const KEYWORDS = /\b(?:(depart\w*|leav\w*)|(arriv\w*|land\w*)|(board\w*|check[- ]?(?:in|out)|gate|booked|issued|ticketed|purchased|ordered|sent))/gi;
const LABEL_WINDOW = 40;

export function labelBefore(text: string, index: number): Label {
  const window = text.slice(Math.max(0, index - LABEL_WINDOW), index);
  let label: Label = null;
  for (const m of window.matchAll(KEYWORDS)) {
    if (m[1] !== undefined) label = "dep";
    else if (m[2] !== undefined) label = "arr";
    else label = "other";
  }
  return label;
}

const PERSONAL = /^\s*[-*•]?\s*(?:passengers?|travell?ers?|guests?|name|ticket holder|booked for|prepared for|dear|hi|hello)\b|\b(?:passengers?|travell?ers?|guests?|names?)\s*:/i;

export function isPersonal(text: string): boolean {
  return PERSONAL.test(text);
}

export function mentionsLinkOrAddress(text: string): boolean {
  return text.includes("://") || /\bwww\./i.test(text) || text.includes("@");
}
