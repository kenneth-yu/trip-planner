import type { Location, StayDetails } from "../types";

export interface Property {
  title: string;
  stay?: Pick<StayDetails, "propertyName">;
  location?: Pick<Location, "address"> | null;
}

const COMMON_WORDS = new Set(["hotel", "the", "stay", "at", "a", "an", "and", "of", "in", "inn", "airbnb", "by", "room", "rooms"]);

export function normalizeName(s: string): readonly string[] {
  return s
    .toLowerCase()
    .replace(/\([^)]*\)/g, " ")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter((w) => w && !COMMON_WORDS.has(w));
}

const STREET_ABBREVIATIONS: Record<string, string> = { rd: "road", st: "street", str: "street", ave: "avenue", av: "avenue", blvd: "boulevard", dr: "drive", ln: "lane", hwy: "highway", sq: "square", ct: "court", pl: "place", tce: "terrace", cres: "crescent", pde: "parade" };
const STREET_TYPES = new Set(["road", "street", "avenue", "boulevard", "drive", "lane", "highway", "square", "court", "place", "way", "terrace", "crescent", "close", "parade", "row", "walk", "quay", "path", "rue", "via", "calle", "avenida", "strada", "straat", "gade", "gata", "dori"]);
const STREET_SUFFIXES = /(strasse|straße|gasse|weg|allee|straat|gatan|vej|dori|dōri)$/u;
const UNIT_PREFIX = /^(?:(?:shop|unit|flat|floor|fl|level|lvl|suite|ste|room|rm|apt|apartment|block|blk|tower|lot|stall|kiosk)\.?\s*[\p{L}\p{N}-]+|#\s*[\p{L}\p{N}-]+|[\p{N}g]+\s*\/\s*f)\b\s*/iu;
const HOUSE_NUMBER = /^\d{1,5}[a-z]?(?:[-/]\d{1,4}[a-z]?)?$/;

function isStreetName(words: string[]): boolean {
  return words.length > 0 && words.every((w) => /^\p{L}[\p{L}'-]*$/u.test(w)) && words.some((w) => STREET_TYPES.has(w) || STREET_SUFFIXES.test(w));
}

export function streetOf(address: string | undefined): string | null {
  if (!address) return null;
  for (const raw of address.split(/[,\n;]/)) {
    let segment = raw.trim().toLowerCase();
    for (let unit = UNIT_PREFIX.exec(segment); unit; unit = UNIT_PREFIX.exec(segment)) segment = segment.slice(unit[0].length);
    const words = segment
      .replace(/[.,]/g, " ")
      .split(/\s+/)
      .filter(Boolean)
      .map((w) => STREET_ABBREVIATIONS[w] ?? w);
    if (words.length < 2) continue;
    const [first, last] = [words[0], words[words.length - 1]];
    if (HOUSE_NUMBER.test(first) && isStreetName(words.slice(1))) return words.join(" ");
    if (HOUSE_NUMBER.test(last) && isStreetName(words.slice(0, -1))) return [last, ...words.slice(0, -1)].join(" ");
  }
  return null;
}

export function propertyTitle(record: Pick<Property, "title" | "stay">): string {
  return record.stay?.propertyName ?? record.title;
}

export function sameProperty(a: Property, b: Property, words: (title: string) => readonly string[] = normalizeName): boolean {
  const street = streetOf(a.location?.address);
  if (street !== null && street === streetOf(b.location?.address)) return true;
  const name = words(propertyTitle(a)).join(" ");
  return name !== "" && name === words(propertyTitle(b)).join(" ");
}
