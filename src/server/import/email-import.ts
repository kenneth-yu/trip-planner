import { assertCanEditTrip } from "@/domain/visibility/project";
import type { Requester } from "@/domain/types";
import { MAX_EMAIL_BYTES, type EmailInput } from "@/domain/import/email/types";
import { consumeRateLimit, RATE_RULES, type RateRule } from "../security/rate-limit";
import { importEmail, listInbox } from "../services/inbox-service";
import type { ServiceContext } from "../services/context";
import { NotFound, requireAggregate } from "../services/trip-service";
import { EmlError, readEml } from "./eml";
import { importIcsText, type IcsDates, type IcsOutcome } from "./ics-import";

export const EMAIL_LABEL = "Booking email";
export const CALENDAR_FILE_LABEL = "Calendar file";

export interface EmailOutcome {
  waiting: number;
  matched: number;
}

export type FileOutcome = { kind: "email"; outcome: EmailOutcome } | { kind: "calendar"; outcome: IcsOutcome };

export class EmailImportUnavailable extends Error {
  constructor() {
    super("Bringing in booking text is not turned on.");
    this.name = "EmailImportUnavailable";
  }
}

export class TooManyEmailImports extends Error {
  constructor() {
    super("Too many imports in a row.");
    this.name = "TooManyEmailImports";
  }
}

export class NoBookingsFound extends Error {
  constructor() {
    super("No bookings found.");
    this.name = "NoBookingsFound";
  }
}

export interface EmailImportDeps {
  rules: Record<string, RateRule>;
}

const RULE_NAME: string = "emailImport";
const HEADER_LINE = /^[!-9;-~]+:/;
const CONTINUATION_LINE = /^[ \t]/;
const KNOWN_HEADERS = new Set(["date", "from", "to", "cc", "subject", "sender", "reply-to", "content-type", "mime-version", "message-id", "received", "return-path", "delivered-to"]);
const MAX_HEADER_LINES = 1000;
const CALENDAR_START = /^\s*BEGIN:VCALENDAR/i;

const defaultDeps: EmailImportDeps = { rules: RATE_RULES };

export function emailImportAvailable(rules: Record<string, RateRule> = RATE_RULES): boolean {
  return rules[RULE_NAME] !== undefined;
}

export function looksLikeRawEmail(text: string): boolean {
  const lines = text.trimStart().split(/\r?\n/, MAX_HEADER_LINES + 1);
  const end = lines.indexOf("");
  if (end < 1) return false;
  const head = lines.slice(0, end);
  if (!HEADER_LINE.test(head[0])) return false;
  if (!head.every((line) => HEADER_LINE.test(line) || CONTINUATION_LINE.test(line))) return false;
  return head.some((line) => HEADER_LINE.test(line) && KNOWN_HEADERS.has(line.slice(0, line.indexOf(":")).toLowerCase()));
}

export function looksLikeCalendar(bytes: Uint8Array): boolean {
  return CALENDAR_START.test(new TextDecoder().decode(bytes.subarray(0, 256)));
}

async function requireEditor(ctx: ServiceContext, tripId: string, requester: Requester) {
  if (requester.kind !== "member") throw new NotFound();
  assertCanEditTrip(await requireAggregate(ctx.db, tripId), requester);
  return requester;
}

async function spend(ctx: ServiceContext, userId: string, deps: EmailImportDeps) {
  const rule = deps.rules[RULE_NAME];
  if (!rule) throw new EmailImportUnavailable();
  if (!(await consumeRateLimit(ctx.db, rule, userId, ctx.now())).allowed) throw new TooManyEmailImports();
}

async function bringIn(ctx: ServiceContext, tripId: string, requester: Requester, input: EmailInput): Promise<EmailOutcome> {
  const dated = { ...input, receivedAt: input.receivedAt ?? ctx.now().toISOString() };
  const { batchId } = await importEmail(ctx, tripId, requester, dated, { source: "email", label: EMAIL_LABEL });
  if (batchId === null) throw new NoBookingsFound();
  const batch = (await listInbox(ctx, tripId, requester)).filter((entry) => entry.batchId === batchId);
  return { waiting: batch.length, matched: batch.filter((entry) => entry.match !== null).length };
}

export async function importEmailText(ctx: ServiceContext, tripId: string, requester: Requester, text: string, deps: EmailImportDeps = defaultDeps): Promise<EmailOutcome> {
  const member = await requireEditor(ctx, tripId, requester);
  const bytes = new TextEncoder().encode(text);
  if (bytes.byteLength > MAX_EMAIL_BYTES) throw new EmlError("too_large");
  await spend(ctx, member.userId, deps);
  const input: EmailInput = looksLikeRawEmail(text) ? await readEml(bytes) : { html: null, text, receivedAt: null };
  return bringIn(ctx, tripId, member, input);
}

export interface ChosenFile {
  bytes: Uint8Array;
  namedCalendar: boolean;
}

export async function importEmailFile(ctx: ServiceContext, tripId: string, requester: Requester, file: ChosenFile, dates: IcsDates, deps: EmailImportDeps = defaultDeps): Promise<FileOutcome> {
  const member = await requireEditor(ctx, tripId, requester);
  const { bytes } = file;
  if (bytes.byteLength > MAX_EMAIL_BYTES) throw new EmlError("too_large");
  if (file.namedCalendar || looksLikeCalendar(bytes)) return { kind: "calendar", outcome: await importIcsText(ctx, tripId, member, new TextDecoder().decode(bytes), CALENDAR_FILE_LABEL, dates) };
  await spend(ctx, member.userId, deps);
  return { kind: "email", outcome: await bringIn(ctx, tripId, member, await readEml(bytes)) };
}
