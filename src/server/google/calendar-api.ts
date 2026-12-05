import { z } from "zod";
import type { CalendarEvent } from "@/domain/import/calendar-event";
import type { MirrorEvent } from "@/domain/mirror/calendar-mirror";

const Created = z.object({ id: z.string() });

export const MIRROR_SCOPE = "https://www.googleapis.com/auth/calendar.app.created";
export const IMPORT_SCOPE = "https://www.googleapis.com/auth/calendar.readonly";

export interface GoogleCalendarApi {
  createCalendar(summary: string, timeZone: string): Promise<{ id: string }>;
  deleteCalendar(calendarId: string): Promise<void>;
  insertEvent(calendarId: string, event: MirrorEvent): Promise<{ id: string }>;
  updateEvent(calendarId: string, eventId: string, event: MirrorEvent): Promise<void>;
  deleteEvent(calendarId: string, eventId: string): Promise<void>;
}

export interface ListedCalendar {
  id: string;
  summary: string;
  primary: boolean;
}

export interface RawCalendar extends ListedCalendar {
  description?: string;
}

export const MIRROR_DESCRIPTION = "Kept in sync by Seecha. Edit the trip in the app.";
export const MIRROR_SUFFIX = " (Seecha)";
const FORMER_MIRROR_DESCRIPTION = "Kept in sync by Trip planner. Edit the trip in the app.";
const FORMER_MIRROR_SUFFIX = " (Trip planner)";
const MIRROR_DESCRIPTIONS = new Set([MIRROR_DESCRIPTION, FORMER_MIRROR_DESCRIPTION]);
const MIRROR_SUFFIXES = [MIRROR_SUFFIX, FORMER_MIRROR_SUFFIX];

function isMirrorCalendar(c: RawCalendar): boolean {
  return (c.description !== undefined && MIRROR_DESCRIPTIONS.has(c.description)) || MIRROR_SUFFIXES.some((suffix) => c.summary.endsWith(suffix));
}
const SYSTEM_CALENDAR = /@group\.v\.calendar\.google\.com$|@import\.calendar\.google\.com$|#(holiday|contacts|weeknum)@/;

export function offerableCalendars(all: RawCalendar[]): ListedCalendar[] {
  return all
    .filter((c) => !SYSTEM_CALENDAR.test(c.id) && !isMirrorCalendar(c))
    .map(({ id, summary, primary }) => ({ id, summary, primary }))
    .sort((a, b) => Number(b.primary) - Number(a.primary) || a.summary.localeCompare(b.summary, "en", { sensitivity: "base" }) || a.id.localeCompare(b.id));
}

export const SUMMARY_MAX = 300;
export const DESCRIPTION_MAX = 8000;
export const LOCATION_MAX = 500;
export const READ_TIMEOUT_MS = 15_000;

export class EventLimitExceeded extends Error {
  constructor(readonly limit: number) {
    super(`More than ${limit} events`);
    this.name = "EventLimitExceeded";
  }
}

export interface EventRange {
  timeMin: string;
  timeMax: string;
}

export interface GoogleCalendarReader {
  listCalendars(): Promise<ListedCalendar[]>;
  listEvents(calendarId: string, range: EventRange, limit?: number): Promise<CalendarEvent[]>;
}

export interface GmailRange extends EventRange {
  updatedMin?: string;
}

export interface GmailBooking {
  id: string;
  status: "confirmed" | "tentative" | "cancelled";
  updated: string;
  event: CalendarEvent | null;
}

export interface GmailBookingReader {
  listGmailBookings(range: GmailRange, limit: number): Promise<GmailBooking[]>;
}

export class ReadBudgetSpent extends Error {
  constructor() {
    super("The time for this run is spent.");
    this.name = "ReadBudgetSpent";
  }
}

export interface GmailGoogle {
  reader(refreshToken: string, budget?: AbortSignal): GmailBookingReader;
  revoke(refreshToken: string): Promise<"revoked" | "unreachable">;
}

export const GMAIL_EVENT_TYPE = "fromGmail";
export const GMAIL_FIELDS = "timeZone,items(id,status,updated,summary,description,location,start,end,eventType),nextPageToken";
export const GMAIL_MAX_EVENTS = 500;

export class GoogleApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "GoogleApiError";
  }
}

export class GoogleAuthorizationError extends GoogleApiError {
  constructor(status: number, message: string) {
    super(status, message);
    this.name = "GoogleAuthorizationError";
  }
}

const BASE = "https://www.googleapis.com/calendar/v3";

const TRANSIENT_FORBIDDEN_REASONS = ["rateLimitExceeded", "userRateLimitExceeded", "quotaExceeded", "dailyLimitExceeded", "backendError"] as const;
const AUTHORIZATION_FORBIDDEN_REASONS = ["forbidden", "insufficientPermissions", "insufficientFilePermissions", "domainPolicy", "accessNotConfigured", "authError"] as const;

const ErrorBody = z.object({ error: z.object({ errors: z.array(z.object({ reason: z.string() })).optional() }) });

async function forbiddenReason(res: Response): Promise<string | null> {
  let body: unknown = null;
  try {
    body = await res.json();
  } catch (e) {
    if (!(e instanceof SyntaxError)) throw e;
  }
  const parsed = ErrorBody.safeParse(body);
  return parsed.success ? (parsed.data.error.errors?.[0]?.reason ?? null) : null;
}

async function failureFor(method: string, res: Response): Promise<GoogleApiError> {
  if (res.status === 401) return new GoogleAuthorizationError(401, `Google Calendar ${method} failed: 401`);
  if (res.status !== 403) return new GoogleApiError(res.status, `Google Calendar ${method} failed: ${res.status}`);
  const reason = await forbiddenReason(res);
  const known = [...TRANSIENT_FORBIDDEN_REASONS, ...AUTHORIZATION_FORBIDDEN_REASONS].find((r) => r === reason);
  const message = `Google Calendar ${method} failed: 403 ${known ?? "unclassified"}`;
  return AUTHORIZATION_FORBIDDEN_REASONS.some((r) => r === known) ? new GoogleAuthorizationError(403, message) : new GoogleApiError(403, message);
}

export function googleCalendarRest(getAccessToken: () => Promise<string>, fetchImpl: typeof fetch = fetch): GoogleCalendarApi {
  async function call(method: string, path: string, body?: unknown): Promise<unknown> {
    const res = await fetchImpl(`${BASE}${path}`, {
      method,
      headers: { authorization: `Bearer ${await getAccessToken()}`, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!res.ok) throw await failureFor(method, res);
    return res.status === 204 ? undefined : res.json();
  }
  const cal = (id: string) => encodeURIComponent(id);
  return {
    createCalendar: async (summary, timeZone) =>
      Created.parse(await call("POST", "/calendars", { summary, timeZone, description: MIRROR_DESCRIPTION })),
    deleteCalendar: async (calendarId) => {
      try {
        await call("DELETE", `/calendars/${cal(calendarId)}`);
      } catch (e) {
        if (e instanceof GoogleApiError && (e.status === 404 || e.status === 410)) return;
        throw e;
      }
    },
    insertEvent: async (calendarId, event) => Created.parse(await call("POST", `/calendars/${cal(calendarId)}/events`, event)),
    updateEvent: async (calendarId, eventId, event) => {
      await call("PUT", `/calendars/${cal(calendarId)}/events/${encodeURIComponent(eventId)}`, event);
    },
    deleteEvent: async (calendarId, eventId) => {
      try {
        await call("DELETE", `/calendars/${cal(calendarId)}/events/${encodeURIComponent(eventId)}`);
      } catch (e) {
        if (e instanceof GoogleApiError && (e.status === 404 || e.status === 410)) return;
        throw e;
      }
    },
  };
}

const capped = (max: number) => z.string().transform((text) => text.slice(0, max)).optional();
const EventTime = z.object({ dateTime: z.string().optional(), date: z.string().optional(), timeZone: z.string().optional() });
const EventResource = z.object({
  id: z.string().optional(),
  status: z.string().optional(),
  summary: capped(SUMMARY_MAX),
  description: capped(DESCRIPTION_MAX),
  location: capped(LOCATION_MAX),
  htmlLink: z.string().optional(),
  eventType: z.string().max(40).optional(),
  start: EventTime,
  end: EventTime,
});
const CalendarListPage = z.object({
  nextPageToken: z.string().optional(),
  items: z.array(z.object({ id: z.string(), summary: z.string().optional(), summaryOverride: z.string().optional(), description: z.string().optional(), primary: z.boolean().optional() })).default([]),
});
const EventsPage = z.object({ nextPageToken: z.string().optional(), timeZone: z.string().optional(), items: z.array(z.unknown()).default([]) });
const MAX_PAGES = 20;

function zonedBy(time: z.infer<typeof EventTime>, calendarZone: string | undefined): z.infer<typeof EventTime> {
  return time.dateTime && !time.timeZone && calendarZone ? { ...time, timeZone: calendarZone } : time;
}

const GmailResource = z.object({
  id: z.string().min(1).max(1024),
  status: z.enum(["confirmed", "tentative", "cancelled"]),
  updated: z.string().min(1).max(40),
  summary: capped(SUMMARY_MAX),
  description: capped(DESCRIPTION_MAX),
  location: capped(LOCATION_MAX),
  eventType: z.string().max(40).optional(),
  start: EventTime.optional(),
  end: EventTime.optional(),
});
const GmailPage = z.object({ nextPageToken: z.string().optional(), timeZone: z.string().max(64).optional(), items: z.array(z.unknown()).default([]) });

export function gmailBookingOf(raw: unknown, calendarZone?: string): GmailBooking | null {
  const parsed = GmailResource.safeParse(raw);
  if (!parsed.success) return null;
  const e = parsed.data;
  if (e.eventType !== undefined && e.eventType !== GMAIL_EVENT_TYPE) return null;
  const event = e.status !== "cancelled" && e.start && e.end ? { summary: e.summary, description: e.description, location: e.location, eventType: GMAIL_EVENT_TYPE, start: zonedBy(e.start, calendarZone), end: zonedBy(e.end, calendarZone) } : null;
  return { id: e.id, status: e.status, updated: e.updated, event };
}

export function gmailParams(range: GmailRange): URLSearchParams {
  const params = new URLSearchParams({ eventTypes: GMAIL_EVENT_TYPE, singleEvents: "true", showDeleted: "true", maxResults: "250", timeMin: range.timeMin, timeMax: range.timeMax, fields: GMAIL_FIELDS });
  if (range.updatedMin) params.set("updatedMin", range.updatedMin);
  return params;
}

export function googleCalendarReader(getAccessToken: () => Promise<string>, fetchImpl: typeof fetch = fetch, budget?: AbortSignal): GoogleCalendarReader & GmailBookingReader {
  async function get(path: string, params: URLSearchParams): Promise<unknown> {
    if (budget?.aborted) throw new ReadBudgetSpent();
    const authorization = `Bearer ${await getAccessToken()}`;
    if (budget?.aborted) throw new ReadBudgetSpent();
    const timeout = AbortSignal.timeout(READ_TIMEOUT_MS);
    let res: Response;
    try {
      res = await fetchImpl(`${BASE}${path}?${params}`, { method: "GET", headers: { authorization }, signal: budget ? AbortSignal.any([timeout, budget]) : timeout });
    } catch (e) {
      if (e instanceof Error) throw new GoogleApiError(503, `Google Calendar GET could not be reached: ${e.name}`);
      throw e;
    }
    if (!res.ok) throw await failureFor("GET", res);
    return res.json();
  }
  return {
    listCalendars: async () => {
      const found: RawCalendar[] = [];
      let pageToken: string | undefined;
      for (let page = 0; page < MAX_PAGES; page++) {
        const params = new URLSearchParams({ maxResults: "250", minAccessRole: "reader" });
        if (pageToken) params.set("pageToken", pageToken);
        const parsed = CalendarListPage.parse(await get("/users/me/calendarList", params));
        for (const item of parsed.items) found.push({ id: item.id, summary: item.summaryOverride ?? item.summary ?? item.id, primary: item.primary === true, description: item.description });
        pageToken = parsed.nextPageToken;
        if (!pageToken) return offerableCalendars(found);
      }
      throw new GoogleApiError(502, "Google Calendar listing did not end");
    },
    listEvents: async (calendarId, range, limit = Number.POSITIVE_INFINITY) => {
      const events: CalendarEvent[] = [];
      let calendarZone: string | undefined;
      let pageToken: string | undefined;
      for (let page = 0; page < MAX_PAGES; page++) {
        const params = new URLSearchParams({ singleEvents: "true", orderBy: "startTime", maxResults: "250", timeMin: range.timeMin, timeMax: range.timeMax });
        if (pageToken) params.set("pageToken", pageToken);
        const parsed = EventsPage.parse(await get(`/calendars/${encodeURIComponent(calendarId)}/events`, params));
        calendarZone = parsed.timeZone ?? calendarZone;
        for (const raw of parsed.items) {
          const event = EventResource.parse(raw);
          if (event.status === "cancelled") continue;
          events.push({ id: event.id, summary: event.summary, description: event.description, location: event.location, htmlLink: event.htmlLink, eventType: event.eventType, start: zonedBy(event.start, calendarZone), end: zonedBy(event.end, calendarZone) });
          if (events.length > limit) throw new EventLimitExceeded(limit);
        }
        pageToken = parsed.nextPageToken;
        if (!pageToken) return events;
      }
      throw new GoogleApiError(502, "Google Calendar events did not end");
    },
    listGmailBookings: async (range, limit) => {
      const bookings: GmailBooking[] = [];
      let calendarZone: string | undefined;
      let pageToken: string | undefined;
      for (let page = 0; page < MAX_PAGES; page++) {
        const params = gmailParams(range);
        if (pageToken) params.set("pageToken", pageToken);
        const parsed = GmailPage.parse(await get("/calendars/primary/events", params));
        calendarZone = parsed.timeZone ?? calendarZone;
        for (const raw of parsed.items) {
          const booking = gmailBookingOf(raw, calendarZone);
          if (!booking) continue;
          bookings.push(booking);
          if (bookings.length > limit) throw new EventLimitExceeded(limit);
        }
        pageToken = parsed.nextPageToken;
        if (!pageToken) return bookings;
      }
      throw new GoogleApiError(502, "Google Calendar events did not end");
    },
  };
}

const edgeOf = (time: { dateTime?: string; date?: string }) => Date.parse(time.dateTime ?? `${time.date}T00:00:00Z`);

export class FakeGmailBookings implements GmailBookingReader {
  bookings: GmailBooking[] = [];
  requests: GmailRange[] = [];
  failNext: Error | null = null;

  async listGmailBookings(range: GmailRange, limit: number): Promise<GmailBooking[]> {
    this.requests.push({ ...range });
    if (this.failNext) {
      const e = this.failNext;
      this.failNext = null;
      throw e;
    }
    const from = Date.parse(range.timeMin);
    const to = Date.parse(range.timeMax);
    const since = range.updatedMin ? Date.parse(range.updatedMin) : Number.NEGATIVE_INFINITY;
    const found = this.bookings.filter((b) => Date.parse(b.updated) >= since && (b.event === null || (edgeOf(b.event.end) > from && edgeOf(b.event.start) < to)));
    if (found.length > limit) throw new EventLimitExceeded(limit);
    return structuredClone(found);
  }
}

export class FakeGoogleCalendar implements GoogleCalendarApi, GoogleCalendarReader {
  readable = new Map<string, { summary: string; events: CalendarEvent[]; primary: boolean; description?: string }>();
  reads: string[] = [];

  seedCalendar(summary: string, events: CalendarEvent[], options: { primary?: boolean; id?: string; description?: string } = {}): string {
    const id = options.id ?? `read-${this.readable.size + 1}@group.calendar.google.com`;
    this.readable.set(id, { summary, events: structuredClone(events), primary: options.primary === true, description: options.description });
    return id;
  }
  async listCalendars(): Promise<ListedCalendar[]> {
    this.maybeFail();
    this.reads.push("listCalendars");
    return offerableCalendars([...this.readable.entries()].map(([id, c]) => ({ id, summary: c.summary, primary: c.primary, description: c.description })));
  }
  async listEvents(calendarId: string, range: EventRange, limit = Number.POSITIVE_INFINITY): Promise<CalendarEvent[]> {
    this.maybeFail();
    this.reads.push(`listEvents ${calendarId}`);
    const calendar = this.readable.get(calendarId);
    if (!calendar) throw new GoogleApiError(404, "Calendar not found");
    const from = Date.parse(range.timeMin);
    const to = Date.parse(range.timeMax);
    const edge = (time: { dateTime?: string; date?: string }) => Date.parse(time.dateTime ?? `${time.date}T00:00:00Z`);
    const inRange = calendar.events.filter((e) => edge(e.end) > from && edge(e.start) < to);
    if (inRange.length > limit) throw new EventLimitExceeded(limit);
    return structuredClone(inRange);
  }

  calendars = new Map<string, { summary: string; timeZone: string; events: Map<string, MirrorEvent> }>();
  calls: string[] = [];
  private n = 0;
  failNext: Error | null = null;

  private maybeFail() {
    if (this.failNext) {
      const e = this.failNext;
      this.failNext = null;
      throw e;
    }
  }

  async createCalendar(summary: string, timeZone: string) {
    this.maybeFail();
    const id = `cal-${++this.n}@group.calendar.google.com`;
    this.calendars.set(id, { summary, timeZone, events: new Map() });
    this.calls.push(`createCalendar ${summary}`);
    return { id };
  }
  async deleteCalendar(calendarId: string) {
    this.maybeFail();
    this.calendars.delete(calendarId);
    this.calls.push(`deleteCalendar ${calendarId}`);
  }
  async insertEvent(calendarId: string, event: MirrorEvent) {
    this.maybeFail();
    const id = `evt${++this.n}`;
    this.cal(calendarId).events.set(id, structuredClone(event));
    this.calls.push(`insert ${event.summary}`);
    return { id };
  }
  async updateEvent(calendarId: string, eventId: string, event: MirrorEvent) {
    this.maybeFail();
    const c = this.cal(calendarId);
    if (!c.events.has(eventId)) throw new GoogleApiError(404, "Not found");
    c.events.set(eventId, structuredClone(event));
    this.calls.push(`update ${event.summary}`);
  }
  async deleteEvent(calendarId: string, eventId: string) {
    this.maybeFail();
    this.cal(calendarId).events.delete(eventId);
    this.calls.push(`delete ${eventId}`);
  }
  private cal(id: string) {
    const c = this.calendars.get(id);
    if (!c) throw new GoogleApiError(404, "Calendar not found");
    return c;
  }
  allEvents(): MirrorEvent[] {
    return [...this.calendars.values()].flatMap((c) => [...c.events.values()]);
  }
}
