import { z } from "zod";

export const MAX_BLOCKS = 20;
export const MAX_BLOCK_BYTES = 256 * 1024;
export const MAX_RESERVATIONS = 50;

const MAX_WALK_NODES = 2000;
const MAX_WALK_DEPTH = 6;

export interface ExtractedBlocks {
  blocks: string[];
  skipped: boolean;
}

const OPEN_TAG = /<script\b([^>]{0,1000})>/gi;
const CLOSE_TAG = /<\/script\s*>/gi;
const TYPE_ATTRIBUTE = /(?<![\w-])type\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i;

function isJsonLd(attributes: string): boolean {
  const match = TYPE_ATTRIBUTE.exec(attributes);
  if (!match) return false;
  const value = (match[1] ?? match[2] ?? match[3] ?? "").split(";")[0].trim().toLowerCase();
  return value === "application/ld+json";
}

const utf8 = new TextEncoder();

function overBlockLimit(body: string): boolean {
  return body.length > MAX_BLOCK_BYTES || utf8.encode(body).length > MAX_BLOCK_BYTES;
}

export function extractBlocks(source: string): ExtractedBlocks {
  const blocks: string[] = [];
  let skipped = false;
  let seen = 0;
  let from = 0;
  for (;;) {
    OPEN_TAG.lastIndex = from;
    const open = OPEN_TAG.exec(source);
    if (!open) break;
    const bodyStart = open.index + open[0].length;
    CLOSE_TAG.lastIndex = bodyStart;
    const close = CLOSE_TAG.exec(source);
    if (!close) break;
    from = close.index + close[0].length;
    if (!isJsonLd(open[1])) continue;
    seen += 1;
    if (seen > MAX_BLOCKS) {
      skipped = true;
      break;
    }
    const body = source.slice(bodyStart, close.index);
    if (overBlockLimit(body)) skipped = true;
    else blocks.push(body);
  }
  return { blocks, skipped };
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const SCHEMA_PREFIX = /^https?:\/\/schema\.org\//i;

export function typeNames(node: Record<string, unknown>): string[] {
  const raw = node["@type"];
  const list = Array.isArray(raw) ? raw : [raw];
  return list.filter((t): t is string => typeof t === "string").map((t) => t.trim().replace(SCHEMA_PREFIX, "").replace(/^schema:/i, ""));
}

export type ReservationKind = "FlightReservation" | "LodgingReservation" | "EventReservation";

export interface Candidate {
  kind: ReservationKind;
  node: Record<string, unknown>;
}

function kindOf(names: string[]): ReservationKind | null {
  if (names.includes("FlightReservation")) return "FlightReservation";
  if (names.includes("LodgingReservation")) return "LodgingReservation";
  if (names.includes("EventReservation")) return "EventReservation";
  return null;
}

function canonical(value: unknown, depth: number): string | null {
  if (depth > MAX_WALK_DEPTH) return null;
  if (Array.isArray(value)) {
    const items: string[] = [];
    for (const item of value) {
      const text = canonical(item, depth + 1);
      if (text === null) return null;
      items.push(text);
    }
    return `[${items.join(",")}]`;
  }
  if (isRecord(value)) {
    const entries: string[] = [];
    for (const key of Object.keys(value).sort()) {
      const text = canonical(value[key], depth + 1);
      if (text === null) return null;
      entries.push(`${JSON.stringify(key)}:${text}`);
    }
    return `{${entries.join(",")}}`;
  }
  return JSON.stringify(value);
}

export function distinctCandidates(candidates: Candidate[]): Candidate[] {
  const seen = new Set<string>();
  return candidates.filter((candidate) => {
    const key = canonical(candidate.node, 0);
    if (key === null) return true;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function findReservations(root: unknown): Candidate[] {
  const found: Candidate[] = [];
  let visited = 0;
  const visit = (value: unknown, depth: number) => {
    visited += 1;
    if (visited > MAX_WALK_NODES || depth > MAX_WALK_DEPTH) return;
    if (Array.isArray(value)) {
      for (const item of value) visit(item, depth + 1);
      return;
    }
    if (!isRecord(value)) return;
    const kind = kindOf(typeNames(value));
    if (kind) {
      found.push({ kind, node: value });
      return;
    }
    for (const child of Object.values(value)) {
      if (typeof child === "object" && child !== null) visit(child, depth + 1);
    }
  };
  visit(root, 0);
  return found;
}

const collapse = (s: string) => s.replace(/[\s\u0000-\u001f\u007f]+/g, " ").trim();

export const cleanText = (max: number) =>
  z
    .string()
    .transform(collapse)
    .pipe(z.string().min(1).max(max));

const scalarText = (max: number) =>
  z
    .union([z.string(), z.number()])
    .transform((v) => collapse(String(v)))
    .pipe(z.string().min(1).max(max));

const soft = <T extends z.ZodType>(schema: T) => schema.optional().catch(undefined);

const firstOf = <T extends z.ZodType>(schema: T) =>
  z.union([schema, z.array(schema).min(1).transform((items) => items[0])]);

const amount = z
  .union([z.string(), z.number()])
  .transform((v) => String(v).trim())
  .transform((s) => (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(s) ? s.replace(/,/g, "") : s))
  .pipe(z.string().regex(/^\d{1,12}(\.\d{1,4})?$/));

const currency = z
  .string()
  .trim()
  .regex(/^[A-Za-z]{3}$/)
  .transform((s) => s.toUpperCase());

const ticket = z.object({
  ticketedSeat: soft(firstOf(z.object({ seatNumber: soft(scalarText(10)) }))),
});

const reservationFields = {
  reservationNumber: soft(scalarText(40)),
  totalPrice: soft(amount),
  priceCurrency: soft(currency),
};

const airline = z.object({ name: soft(cleanText(80)), iataCode: soft(z.string().trim().toUpperCase().regex(/^[A-Z0-9]{2}$/)) });
const airport = z.object({ iataCode: soft(z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/)) });

export const flightReservationSchema = z.object({
  ...reservationFields,
  reservedTicket: soft(firstOf(ticket)),
  reservationFor: soft(
    firstOf(
      z.object({
        flightNumber: soft(scalarText(12)),
        airline: soft(firstOf(airline)),
        departureAirport: soft(firstOf(airport)),
        arrivalAirport: soft(firstOf(airport)),
        departureTime: soft(z.string().max(64)),
        arrivalTime: soft(z.string().max(64)),
      }),
    ),
  ),
});

export type FlightReservationData = z.infer<typeof flightReservationSchema>;

const postalAddress = z.union([
  cleanText(300).transform((s) => ({ text: s })),
  z
    .object({
      streetAddress: soft(cleanText(150)),
      addressLocality: soft(cleanText(80)),
      addressRegion: soft(cleanText(80)),
      postalCode: soft(scalarText(20)),
      addressCountry: soft(z.union([cleanText(80), z.object({ name: soft(cleanText(80)) }).transform((c) => c.name)])),
    })
    .transform((a) => ({ ...a, text: undefined })),
]);

export type AddressData = z.infer<typeof postalAddress>;

export const lodgingReservationSchema = z.object({
  ...reservationFields,
  checkinTime: soft(z.string().max(64)),
  checkoutTime: soft(z.string().max(64)),
  reservationFor: soft(
    firstOf(
      z.object({
        "@type": soft(z.union([z.string(), z.array(z.string())])),
        name: soft(cleanText(120)),
        address: soft(firstOf(postalAddress)),
        checkinTime: soft(z.string().max(64)),
        checkoutTime: soft(z.string().max(64)),
      }),
    ),
  ),
});

export type LodgingReservationData = z.infer<typeof lodgingReservationSchema>;

const place = z.union([
  cleanText(200).transform((s) => ({ name: s.split(",")[0].trim() || undefined, address: { text: s } })),
  z.object({ name: soft(cleanText(120)), address: soft(firstOf(postalAddress)) }),
]);

export const eventReservationSchema = z.object({
  ...reservationFields,
  reservationFor: soft(
    firstOf(
      z.object({
        name: soft(cleanText(120)),
        startDate: soft(z.string().max(64)),
        endDate: soft(z.string().max(64)),
        location: soft(firstOf(place)),
      }),
    ),
  ),
});

export type EventReservationData = z.infer<typeof eventReservationSchema>;

export type PlaceData = z.infer<typeof place>;

const STATUS_KEYS = ["@id", "@type", "name", "url"];

function statusText(raw: unknown): string | null {
  const first = Array.isArray(raw) ? raw[0] : raw;
  if (typeof first === "string") return first;
  if (!isRecord(first)) return null;
  for (const key of STATUS_KEYS) {
    const value = first[key];
    if (typeof value === "string") return value;
  }
  return null;
}

export function statusOf(node: Record<string, unknown>): "cancelled" | "unconfirmed" | "confirmed" {
  const raw = statusText(node.reservationStatus);
  if (raw === null) return "confirmed";
  const last = raw.trim().split(/[/:#]/).pop()?.toLowerCase() ?? "";
  if (last === "reservationcancelled") return "cancelled";
  if (last === "reservationpending" || last === "reservationhold") return "unconfirmed";
  return "confirmed";
}
