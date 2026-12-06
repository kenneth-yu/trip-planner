import { beforeAll, describe, expect, it, vi } from "vitest";
import { getTableConfig, PgTable } from "drizzle-orm/pg-core";
import { eq } from "drizzle-orm";
import * as schema from "../db/schema";
import { TRIP_ID, TRAVELERS, USERS } from "@/fixtures/december-trip";
import { jacob, kenny, testContext } from "../testing";
import { present } from "@/testing/present";
import { tick } from "@/testing/clock";
import { EventLimitExceeded, FakeGmailBookings, GMAIL_EVENT_TYPE, GMAIL_FIELDS, GMAIL_MAX_EVENTS, GoogleApiError, GoogleAuthorizationError, gmailBookingOf, googleCalendarReader, ReadBudgetSpent, type GmailBooking } from "../google/calendar-api";
import { accessTokenSource } from "../google/oauth";
import { deleteTripSync } from "../repo/gmail-sync-repo";
import { gmailEventKey, gmailWindow, syncGmailTrip } from "./gmail-sync";
import { MAX_EVENTS } from "../google/import";
import { connectGmailSync, syncOnOpen } from "./gmail-sync-service";
import { approveAllClean, approveEntry, countWaiting, decidedEntry, deleteCancelledItem, discardEntry, EntryGone, keepEntry, listInbox, NeedsDecision } from "./inbox-service";
import { listActivityLines, undoActivity } from "./activity-service";
import { getTripView, updateItem } from "./trip-service";
import type { CalendarEvent } from "@/domain/import/calendar-event";

beforeAll(() => {
  process.env.SESSION_SECRET = "test-secret-test-secret-test-secret-0123";
  process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
});

const MARKER = "PLACEHOLDER_GMAIL_MARKER";

const DINNER: CalendarEvent = {
  eventType: GMAIL_EVENT_TYPE,
  summary: "Reservation at Sushi Placeholder",
  start: { dateTime: "2026-12-03T19:00:00+09:00", timeZone: "Asia/Tokyo" },
  end: { dateTime: "2026-12-03T21:00:00+09:00", timeZone: "Asia/Tokyo" },
  location: "Tokyo",
  description: `Counter seats. ${MARKER} Confirmation PLACEHOLDER_D.`,
};

const DINNER_LATER: CalendarEvent = { ...DINNER, start: { dateTime: "2026-12-03T20:00:00+09:00", timeZone: "Asia/Tokyo" }, end: { dateTime: "2026-12-03T22:00:00+09:00", timeZone: "Asia/Tokyo" } };

const CX509_GMAIL: CalendarEvent = {
  eventType: GMAIL_EVENT_TYPE,
  summary: "Flight to Hong Kong (CX 509)",
  start: { dateTime: "2026-12-05T09:00:00+09:00", timeZone: "Asia/Tokyo" },
  end: { dateTime: "2026-12-05T13:25:00+08:00", timeZone: "Asia/Hong_Kong" },
  location: "Tokyo NRT",
  description: "",
};

function booking(id: string, updated: string, event: CalendarEvent | null, status: GmailBooking["status"] = "confirmed"): GmailBooking {
  return { id, status, updated, event };
}

async function world(opts: { withItems?: boolean } = {}) {
  const gmail = new FakeGmailBookings();
  const revoked: string[] = [];
  const made = await testContext({
    withItems: opts.withItems ?? true,
    overrides: {
      gmail: {
        reader: () => gmail,
        revoke: async (token) => {
          revoked.push(token);
          return "revoked";
        },
      },
    },
  });
  await connectGmailSync(made.ctx, TRIP_ID, kenny, "refresh-token-kenny");
  const sync = () => syncGmailTrip(made.ctx, TRIP_ID, USERS.kenny.id, { since: null });
  const inbox = () => listInbox(made.ctx, TRIP_ID, kenny);
  return { ...made, gmail, revoked, sync, inbox };
}

describe("what is asked of Google", () => {
  it("asks the primary calendar for Gmail events only, deleted ones too, in the window, with only the fields the mapper reads and never a sync token", async () => {
    const urls: URL[] = [];
    const fetchImpl: typeof fetch = async (input) => {
      urls.push(new URL(String(input)));
      return Response.json({ items: [] });
    };
    const reader = googleCalendarReader(async () => "access", fetchImpl);
    await reader.listGmailBookings({ timeMin: "2026-11-29T00:00:00.000Z", timeMax: "2026-12-18T00:00:00.000Z" }, MAX_EVENTS);
    await reader.listGmailBookings({ timeMin: "2026-11-29T00:00:00.000Z", timeMax: "2026-12-18T00:00:00.000Z", updatedMin: "2026-12-01T00:00:00.000Z" }, MAX_EVENTS);
    const full = present(urls[0]);
    const recent = present(urls[1]);
    expect(full.pathname).toBe("/calendar/v3/calendars/primary/events");
    expect(Object.fromEntries(full.searchParams)).toEqual({
      eventTypes: "fromGmail",
      singleEvents: "true",
      showDeleted: "true",
      maxResults: "250",
      timeMin: "2026-11-29T00:00:00.000Z",
      timeMax: "2026-12-18T00:00:00.000Z",
      fields: GMAIL_FIELDS,
    });
    expect(GMAIL_FIELDS).toBe("timeZone,items(id,status,updated,summary,description,location,start,end,eventType),nextPageToken");
    expect(recent.searchParams.get("updatedMin")).toBe("2026-12-01T00:00:00.000Z");
    for (const url of urls) expect([...url.searchParams.keys()]).not.toContain("syncToken");
  });

  it("reads the trip's dates as the person sees them, 2 days either side", async () => {
    const { ctx, sync, gmail } = await world();
    const view = await getTripView(ctx, TRIP_ID, kenny);
    const window = present(gmailWindow(view.items));
    await sync();
    expect(gmail.requests).toEqual([{ ...window, updatedMin: undefined }]);
    expect(window.timeMin).toBe("2026-11-29T00:00:00.000Z");
    expect(Date.parse(window.timeMax) - Date.parse(window.timeMin)).toBeGreaterThan(17 * 86_400_000);
  });

  it("keeps only fromGmail events, drops what cannot be parsed, and never carries the Google id into the event", () => {
    expect(gmailBookingOf({ id: "a", status: "confirmed", updated: "2026-11-01T00:00:00Z", eventType: "default", start: { date: "2026-12-01" }, end: { date: "2026-12-02" } })).toBeNull();
    expect(gmailBookingOf({ id: "a", status: "weird", updated: "2026-11-01T00:00:00Z" })).toBeNull();
    expect(gmailBookingOf({ status: "confirmed" })).toBeNull();
    expect(gmailBookingOf({ id: "gone", status: "cancelled", updated: "2026-11-01T00:00:00Z" })).toEqual({ id: "gone", status: "cancelled", updated: "2026-11-01T00:00:00Z", event: null });
    const kept = present(gmailBookingOf({ id: "secret-google-id", status: "confirmed", updated: "2026-11-01T00:00:00Z", eventType: "fromGmail", summary: "Stay", start: { date: "2026-12-01" }, end: { date: "2026-12-03" }, attendees: [{ email: "x@example.test" }] }));
    expect(JSON.stringify(kept.event)).not.toContain("secret-google-id");
    expect(JSON.stringify(kept.event)).not.toContain("attendees");
  });

  it("reads nothing for a trip with no dates", async () => {
    const { sync, gmail } = await world({ withItems: false });
    expect(await sync()).toEqual({ kind: "no_dates" });
    expect(gmail.requests).toEqual([]);
  });
});

describe("what happens to each event", () => {
  it("a new booking becomes an inbox entry from Gmail, for the group as with any calendar plan", async () => {
    const { sync, gmail, inbox } = await world();
    gmail.bookings = [booking("dinner", "2026-11-20T00:00:00Z", DINNER)];
    expect(await sync()).toEqual({ kind: "checked", newBookings: 1, changes: 0 });
    const [entry] = await inbox();
    expect(present(entry).source).toBe("gmail");
    expect(present(entry).label).toBe("Gmail bookings");
    expect(present(entry).proposed.title).toContain("Sushi Placeholder");
    expect(present(entry).proposed.travelerIds).toEqual([TRAVELERS.kenny, TRAVELERS.jacob]);
    expect(present(entry).intent).toBe("add");
  });

  it("a flight that looks like one on the trip but differs comes in matched to it, for the importer's traveler", async () => {
    const { sync, gmail, inbox } = await world();
    gmail.bookings = [booking("cx", "2026-11-20T00:00:00Z", CX509_GMAIL)];
    expect(await sync()).toEqual({ kind: "checked", newBookings: 0, changes: 1 });
    const [entry] = await inbox();
    expect(present(entry).match?.title).toBe("CX509");
    expect(present(entry).proposed.travelerIds).toEqual([TRAVELERS.kenny]);
  });

  it("the same version is never proposed twice", async () => {
    const { sync, gmail, inbox } = await world();
    gmail.bookings = [booking("dinner", "2026-11-20T00:00:00Z", DINNER)];
    await sync();
    expect(await sync()).toEqual({ kind: "checked", newBookings: 0, changes: 0 });
    expect(await inbox()).toHaveLength(1);
  });

  it("a change to a waiting entry replaces it, since it never reached the trip", async () => {
    const { sync, gmail, inbox } = await world();
    gmail.bookings = [booking("dinner", "2026-11-20T00:00:00Z", DINNER)];
    await sync();
    const first = present((await inbox())[0]).id;
    gmail.bookings = [booking("dinner", "2026-11-21T00:00:00Z", DINNER_LATER)];
    await sync();
    const after = await inbox();
    expect(after).toHaveLength(1);
    expect(present(after[0]).id).not.toBe(first);
    expect(present(after[0]).proposed.start.at).toBe("2026-12-03T11:00:00.000Z");
  });

  it("a change to an added booking is an entry matched to that item, showing what changed", async () => {
    const { ctx, sync, gmail, inbox } = await world();
    gmail.bookings = [booking("dinner", "2026-11-20T00:00:00Z", DINNER)];
    await sync();
    const saved = await approveEntry(ctx, TRIP_ID, present((await inbox())[0]).id, kenny);
    gmail.bookings = [booking("dinner", "2026-11-21T00:00:00Z", DINNER_LATER)];
    expect(await sync()).toEqual({ kind: "checked", newBookings: 0, changes: 1 });
    const [change] = await inbox();
    expect(present(change).match?.itemId).toBe(saved.itemId);
    expect(present(change).match?.differences.map((d) => d.field)).toEqual(["start", "end"]);
  });

  it("an added booking whose new version changes nothing on the item makes no entry", async () => {
    const { ctx, sync, gmail, inbox } = await world();
    gmail.bookings = [booking("dinner", "2026-11-20T00:00:00Z", DINNER)];
    await sync();
    await approveEntry(ctx, TRIP_ID, present((await inbox())[0]).id, kenny);
    gmail.bookings = [booking("dinner", "2026-11-22T00:00:00Z", DINNER)];
    expect(await sync()).toEqual({ kind: "checked", newBookings: 0, changes: 0 });
    expect(await inbox()).toEqual([]);
  });

  it("a second Gmail record of a booking already on the trip is recorded as already there", async () => {
    const { ctx, sync, gmail, inbox, db } = await world();
    gmail.bookings = [booking("dinner", "2026-11-20T00:00:00Z", DINNER)];
    await sync();
    await approveEntry(ctx, TRIP_ID, present((await inbox())[0]).id, kenny);
    gmail.bookings = [booking("dinner", "2026-11-20T00:00:00Z", DINNER), booking("dinner-copy", "2026-11-20T00:00:00Z", DINNER)];
    expect(await sync()).toEqual({ kind: "checked", newBookings: 0, changes: 0 });
    const [row] = await db.select().from(schema.gmailSyncEvents).where(eq(schema.gmailSyncEvents.eventKey, gmailEventKey("dinner-copy")));
    expect(present(row).state).toBe("already");
  });

  it("a discarded booking never comes back, changed or cancelled", async () => {
    const { ctx, sync, gmail, inbox } = await world();
    gmail.bookings = [booking("dinner", "2026-11-20T00:00:00Z", DINNER)];
    await sync();
    await discardEntry(ctx, TRIP_ID, present((await inbox())[0]).id, kenny);
    gmail.bookings = [booking("dinner", "2026-11-21T00:00:00Z", DINNER_LATER)];
    expect(await sync()).toEqual({ kind: "checked", newBookings: 0, changes: 0 });
    gmail.bookings = [booking("dinner", "2026-11-22T00:00:00Z", null, "cancelled")];
    expect(await sync()).toEqual({ kind: "checked", newBookings: 0, changes: 0 });
    expect(await inbox()).toEqual([]);
  });

  it("a cancelled booking still waiting is removed from the inbox", async () => {
    const { ctx, sync, gmail, inbox } = await world();
    gmail.bookings = [booking("dinner", "2026-11-20T00:00:00Z", DINNER)];
    await sync();
    gmail.bookings = [booking("dinner", "2026-11-21T00:00:00Z", null, "cancelled")];
    await sync();
    expect(await inbox()).toEqual([]);
    expect(await countWaiting(ctx, TRIP_ID, kenny)).toBe(0);
  });

  it("a cancelled booking that was added becomes a cancelled entry that counts in the inbox and is never added by Add all", async () => {
    const { ctx, sync, gmail, inbox } = await world();
    gmail.bookings = [booking("dinner", "2026-11-20T00:00:00Z", DINNER)];
    await sync();
    const saved = await approveEntry(ctx, TRIP_ID, present((await inbox())[0]).id, kenny);
    gmail.bookings = [booking("dinner", "2026-11-21T00:00:00Z", null, "cancelled")];
    expect(await sync()).toEqual({ kind: "checked", newBookings: 0, changes: 1 });
    const [entry] = await inbox();
    expect(present(entry).intent).toBe("remove");
    expect(present(entry).match?.itemId).toBe(saved.itemId);
    expect(present(entry).clean).toBe(false);
    expect(present(entry).proposed.private).toEqual([]);
    expect(await countWaiting(ctx, TRIP_ID, kenny)).toBe(1);
    await expect(approveEntry(ctx, TRIP_ID, present(entry).id, kenny)).rejects.toBeInstanceOf(NeedsDecision);
    expect((await approveAllClean(ctx, TRIP_ID, kenny)).added).toBe(0);
    expect((await getTripView(ctx, TRIP_ID, kenny)).items.some((i) => i.id === saved.itemId)).toBe(true);
  });

  async function cancelledEntry() {
    const made = await world();
    made.gmail.bookings = [booking("dinner", "2026-11-20T00:00:00Z", DINNER)];
    await made.sync();
    const saved = await approveEntry(made.ctx, TRIP_ID, present((await made.inbox())[0]).id, kenny);
    made.gmail.bookings = [booking("dinner", "2026-11-21T00:00:00Z", null, "cancelled")];
    await made.sync();
    return { ...made, itemId: saved.itemId, entryId: present((await made.inbox())[0]).id };
  }

  it("Delete on a cancelled entry deletes the item with an undo, clears the entry, and the booking stays cancelled", async () => {
    const { ctx, sync, inbox, itemId, entryId } = await cancelledEntry();
    tick();
    const done = await deleteCancelledItem(ctx, TRIP_ID, entryId, kenny);
    expect(done.kind).toBe("deleted");
    expect((await getTripView(ctx, TRIP_ID, kenny)).items.some((i) => i.id === itemId)).toBe(false);
    expect(await inbox()).toEqual([]);
    if (done.kind !== "deleted") throw new Error("expected a delete");
    await undoActivity(ctx, TRIP_ID, kenny, done.activityId);
    expect((await getTripView(ctx, TRIP_ID, kenny)).items.some((i) => i.id === itemId)).toBe(true);
    expect(await sync()).toEqual({ kind: "checked", newBookings: 0, changes: 0 });
    expect(await inbox()).toEqual([]);
  });

  it("Keep on a cancelled entry leaves the item and the entry never comes back", async () => {
    const { ctx, sync, inbox, itemId, entryId } = await cancelledEntry();
    await keepEntry(ctx, TRIP_ID, entryId, kenny);
    expect((await getTripView(ctx, TRIP_ID, kenny)).items.some((i) => i.id === itemId)).toBe(true);
    expect(await inbox()).toEqual([]);
    expect(await sync()).toEqual({ kind: "checked", newBookings: 0, changes: 0 });
    expect(await countWaiting(ctx, TRIP_ID, kenny)).toBe(0);
  });

  it("a time with an offset but no zone of its own takes the calendar's zone, as in the Google Calendar import", async () => {
    const reader = googleCalendarReader(async () => "access", async () =>
      Response.json({ timeZone: "Asia/Tokyo", items: [{ id: "x", status: "confirmed", updated: "2026-11-01T00:00:00Z", eventType: "fromGmail", summary: "Dinner", start: { dateTime: "2026-12-03T19:00:00+09:00" }, end: { dateTime: "2026-12-03T21:00:00+09:00", timeZone: "Asia/Tokyo" } }] }),
    );
    const [found] = await reader.listGmailBookings({ timeMin: "2026-11-29T00:00:00.000Z", timeMax: "2026-12-18T00:00:00.000Z" }, MAX_EVENTS);
    expect(present(present(found).event).start).toEqual({ dateTime: "2026-12-03T19:00:00+09:00", timeZone: "Asia/Tokyo" });
  });

  it("an event that is not fromGmail is never read", async () => {
    const reader = googleCalendarReader(async () => "access", async () => Response.json({ items: [{ id: "x", status: "confirmed", updated: "2026-11-01T00:00:00Z", eventType: "default", summary: "Dentist", start: { date: "2026-12-02" }, end: { date: "2026-12-03" } }] }));
    expect(await reader.listGmailBookings({ timeMin: "2026-11-29T00:00:00.000Z", timeMax: "2026-12-18T00:00:00.000Z" }, MAX_EVENTS)).toEqual([]);
  });
});

describe("limits and failures", () => {
  it("reads at most 500 events and writes nothing past that", async () => {
    const { sync, gmail, inbox } = await world();
    gmail.bookings = Array.from({ length: MAX_EVENTS + 1 }, (_, i) => booking(`b${i}`, "2026-11-20T00:00:00Z", DINNER));
    expect(await sync()).toEqual({ kind: "too_many" });
    expect(MAX_EVENTS).toBe(500);
    expect(GMAIL_MAX_EVENTS).toBe(MAX_EVENTS);
    expect(await inbox()).toEqual([]);
    const reader = googleCalendarReader(async () => "access", async () => Response.json({ items: Array.from({ length: 3 }, (_, i) => ({ id: `e${i}`, status: "cancelled", updated: "2026-11-01T00:00:00Z" })) }));
    await expect(reader.listGmailBookings({ timeMin: "a", timeMax: "b" }, 2)).rejects.toThrow(EventLimitExceeded);
  });

  it("a refused refresh pauses the connection and stops every sync for the person, with no retry", async () => {
    const { ctx, sync, gmail, db } = await world();
    gmail.failNext = new GoogleAuthorizationError(400, "Google sign in failed: 400");
    expect(await sync()).toEqual({ kind: "paused" });
    const [conn] = await db.select().from(schema.gmailSyncConnections);
    expect(present(conn).state).toBe("reconnect");
    expect(present(conn).pausedAt?.toISOString()).toBe(ctx.now().toISOString());
    expect(await sync()).toEqual({ kind: "paused" });
    expect(gmail.requests).toHaveLength(1);
  });

  it("Google out of reach changes nothing and says so", async () => {
    const { sync, gmail, inbox } = await world();
    gmail.bookings = [booking("dinner", "2026-11-20T00:00:00Z", DINNER)];
    gmail.failNext = new GoogleApiError(503, "Google Calendar GET could not be reached: TimeoutError");
    expect(await sync()).toEqual({ kind: "unreachable" });
    expect(await inbox()).toEqual([]);
  });

  it("never starts a read once the run's time is spent, and gives the token refresh a time limit", async () => {
    const calls: (AbortSignal | null | undefined)[] = [];
    const fetchImpl: typeof fetch = async (_input, init) => {
      calls.push(init?.signal);
      return Response.json({ access_token: "access", expires_in: 3600, token_type: "Bearer", scope: "https://www.googleapis.com/auth/calendar.readonly" });
    };
    const spent = AbortSignal.abort();
    const reader = googleCalendarReader(async () => "access", fetchImpl, spent);
    await expect(reader.listGmailBookings({ timeMin: "a", timeMax: "b" }, MAX_EVENTS)).rejects.toThrow(ReadBudgetSpent);
    expect(calls).toEqual([]);
    await accessTokenSource({ clientId: "c", clientSecret: "s", redirectUri: "https://trips.test/cb" }, "refresh", fetchImpl)();
    expect(present(calls[0]).aborted).toBe(false);
  });

  it("does nothing without the Google setup", async () => {
    const made = await testContext({ withItems: true });
    await connectGmailSync(made.ctx, TRIP_ID, kenny, "refresh-token-kenny");
    expect(await syncGmailTrip(made.ctx, TRIP_ID, USERS.kenny.id, { since: null })).toEqual({ kind: "unavailable" });
  });
});

describe("on open", () => {
  it("syncs at most once per 15 minutes, and then only what changed since the last check, less 10 minutes", async () => {
    let now = new Date("2026-11-27T12:00:00Z");
    const gmail = new FakeGmailBookings();
    const { ctx } = await testContext({ withItems: true, overrides: { now: () => now, gmail: { reader: () => gmail, revoke: async () => "revoked" } } });
    await connectGmailSync(ctx, TRIP_ID, kenny, "refresh-token-kenny");
    const userId = USERS.kenny.id;
    expect(await syncOnOpen(ctx, TRIP_ID, userId)).toEqual({ kind: "checked", newBookings: 0, changes: 0 });
    now = new Date("2026-11-27T12:10:00Z");
    expect(await syncOnOpen(ctx, TRIP_ID, userId)).toBeNull();
    now = new Date("2026-11-27T12:16:00Z");
    await syncOnOpen(ctx, TRIP_ID, userId);
    expect(gmail.requests.map((r) => r.updatedMin)).toEqual([undefined, "2026-11-27T11:50:00.000Z"]);
  });

  async function failing() {
    const clock = { now: new Date("2026-11-27T12:00:00Z") };
    const gmail = new FakeGmailBookings();
    let failWith: Error | null = new GoogleApiError(503, "Google Calendar GET could not be reached: TimeoutError");
    const reader = {
      listGmailBookings: async (range: Parameters<FakeGmailBookings["listGmailBookings"]>[0], limit: number) => {
        if (failWith) gmail.failNext = failWith;
        return gmail.listGmailBookings(range, limit);
      },
    };
    const made = await testContext({ withItems: true, overrides: { now: () => clock.now, gmail: { reader: () => reader, revoke: async () => "revoked" } } });
    await connectGmailSync(made.ctx, TRIP_ID, kenny, "refresh-token-kenny");
    const open = () => syncOnOpen(made.ctx, TRIP_ID, USERS.kenny.id);
    const at = (iso: string) => {
      clock.now = new Date(iso);
    };
    return { ...made, gmail, open, at, failAs: (e: Error | null) => void (failWith = e) };
  }

  it("while Google cannot be reached, opening the trip again and again reads once, then waits 3 minutes before trying again", async () => {
    const { gmail, open, at } = await failing();
    expect(await open()).toEqual({ kind: "unreachable" });
    expect(await open()).toBeNull();
    expect(await open()).toBeNull();
    expect(gmail.requests).toHaveLength(1);
    at("2026-11-27T12:02:59Z");
    expect(await open()).toBeNull();
    at("2026-11-27T12:03:00Z");
    expect(await open()).toEqual({ kind: "unreachable" });
    expect(gmail.requests).toHaveLength(2);
  });

  it("after a failed read, the next read on open asks for what changed since the last read that worked, so nothing changed during the outage is skipped", async () => {
    const { gmail, open, at, failAs } = await failing();
    failAs(null);
    expect(await open()).toMatchObject({ kind: "checked" });
    at("2026-11-27T12:16:00Z");
    failAs(new GoogleApiError(503, "Google Calendar GET could not be reached: TimeoutError"));
    expect(await open()).toEqual({ kind: "unreachable" });
    at("2026-11-27T12:19:00Z");
    failAs(null);
    expect(await open()).toMatchObject({ kind: "checked" });
    expect(gmail.requests.map((r) => r.updatedMin)).toEqual([undefined, "2026-11-27T11:50:00.000Z", "2026-11-27T11:50:00.000Z"]);
  });

  it("more than 500 bookings keeps the 15 minute wait, so a trip that is always over the limit is not read on every open", async () => {
    const { gmail, open, at, failAs } = await failing();
    failAs(new EventLimitExceeded(MAX_EVENTS));
    expect(await open()).toEqual({ kind: "too_many" });
    at("2026-11-27T12:05:00Z");
    expect(await open()).toBeNull();
    at("2026-11-27T12:14:59Z");
    expect(await open()).toBeNull();
    expect(gmail.requests).toHaveLength(1);
    at("2026-11-27T12:15:00Z");
    expect(await open()).toEqual({ kind: "too_many" });
  });
});

describe("what is kept", () => {
  it("a marker sentence from an event is in no table except sealed, and in no log line", async () => {
    const logged: unknown[][] = [];
    const spies = (["error", "warn", "info", "log"] as const).map((m) => vi.spyOn(console, m).mockImplementation((...args: unknown[]) => void logged.push(args)));
    const { ctx, sync, gmail, inbox, db } = await world();
    gmail.bookings = [booking("google-event-id-123", "2026-11-20T00:00:00Z", DINNER), booking("google-event-id-456", "2026-11-20T00:00:00Z", CX509_GMAIL)];
    await sync();
    await approveEntry(ctx, TRIP_ID, present((await inbox()).find((e) => e.match === null)).id, kenny);
    gmail.bookings = [booking("google-event-id-123", "2026-11-21T00:00:00Z", null, "cancelled")];
    await sync();
    const tables = Object.values(schema).flatMap((v) => (v instanceof PgTable ? [v] : []));
    for (const table of tables) {
      const rows = await db.select().from(table);
      const text = JSON.stringify(rows);
      const name = getTableConfig(table).name;
      expect(text, name).not.toContain(MARKER);
      expect(text, name).not.toContain("google-event-id");
      expect(text, name).not.toContain("refresh-token-kenny");
    }
    for (const s of spies) s.mockRestore();
    expect(JSON.stringify(logged)).not.toMatch(/PLACEHOLDER|google-event-id|refresh-token|Sushi/);
  });
});

describe("hidden items and other editors", () => {
  async function added(made: Awaited<ReturnType<typeof world>>) {
    made.gmail.bookings = [booking("dinner", "2026-11-20T00:00:00Z", DINNER)];
    await made.sync();
    const saved = await approveEntry(made.ctx, TRIP_ID, present((await made.inbox())[0]).id, kenny);
    return saved.itemId;
  }

  const jacobSees = async (ctx: Awaited<ReturnType<typeof world>>["ctx"]) => ({ entries: await listInbox(ctx, TRIP_ID, jacob), count: await countWaiting(ctx, TRIP_ID, jacob) });

  it("entries from Gmail are only for the person whose Gmail it is: another editor sees neither the entry nor a count, and cannot act on it", async () => {
    const made = await world();
    made.gmail.bookings = [booking("dinner", "2026-11-20T00:00:00Z", DINNER)];
    await made.sync();
    const [entry] = await made.inbox();
    expect(await countWaiting(made.ctx, TRIP_ID, kenny)).toBe(1);
    expect(await jacobSees(made.ctx)).toEqual({ entries: [], count: 0 });
    await expect(approveEntry(made.ctx, TRIP_ID, present(entry).id, jacob)).rejects.toBeInstanceOf(EntryGone);
    await expect(discardEntry(made.ctx, TRIP_ID, present(entry).id, jacob)).rejects.toBeInstanceOf(EntryGone);
    await approveEntry(made.ctx, TRIP_ID, present(entry).id, kenny);
    expect((await getTripView(made.ctx, TRIP_ID, jacob)).items.some((i) => i.title.includes("Sushi Placeholder"))).toBe(true);
  });

  it("a change to a booking whose item is hidden is recorded quietly: no entry for anyone, no count, and the next check stays quiet", async () => {
    const made = await world();
    const itemId = await added(made);
    await updateItem(made.ctx, TRIP_ID, itemId, kenny, { visibility: "only_me" });
    made.gmail.bookings = [booking("dinner", "2026-11-21T00:00:00Z", DINNER_LATER)];
    expect(await made.sync()).toEqual({ kind: "checked", newBookings: 0, changes: 0 });
    expect(await made.inbox()).toEqual([]);
    expect(await jacobSees(made.ctx)).toEqual({ entries: [], count: 0 });
    const [row] = await made.db.select().from(schema.gmailSyncEvents).where(eq(schema.gmailSyncEvents.eventKey, gmailEventKey("dinner")));
    expect(present(row)).toMatchObject({ state: "added", version: "2026-11-21T00:00:00Z", itemId });
    expect(await made.sync()).toEqual({ kind: "checked", newBookings: 0, changes: 0 });
  });

  it("a new Gmail booking that matches a hidden item makes no entry and no count, and names nothing about the item", async () => {
    const made = await world();
    const itemId = await added(made);
    await updateItem(made.ctx, TRIP_ID, itemId, kenny, { visibility: "only_me" });
    made.gmail.bookings = [booking("dinner", "2026-11-20T00:00:00Z", DINNER), booking("dinner-again", "2026-11-22T00:00:00Z", DINNER_LATER)];
    await made.sync();
    expect(await jacobSees(made.ctx)).toEqual({ entries: [], count: 0 });
    for (const entry of await made.inbox()) expect(entry.match).toBeNull();
    const [row] = await made.db.select().from(schema.gmailSyncEvents).where(eq(schema.gmailSyncEvents.eventKey, gmailEventKey("dinner-again")));
    expect(present(row)).toMatchObject({ state: "already", itemId });
    expect(await made.inbox()).toEqual([]);
  });

  it("a cancelled booking whose item is hidden is recorded quietly: no entry for anyone and no count", async () => {
    const made = await world();
    const itemId = await added(made);
    await updateItem(made.ctx, TRIP_ID, itemId, kenny, { visibility: "only_me" });
    made.gmail.bookings = [booking("dinner", "2026-11-21T00:00:00Z", null, "cancelled")];
    expect(await made.sync()).toEqual({ kind: "checked", newBookings: 0, changes: 0 });
    expect(await made.inbox()).toEqual([]);
    expect(await jacobSees(made.ctx)).toEqual({ entries: [], count: 0 });
    const [row] = await made.db.select().from(schema.gmailSyncEvents).where(eq(schema.gmailSyncEvents.eventKey, gmailEventKey("dinner")));
    expect(present(row).state).toBe("cancelled");
    expect((await getTripView(made.ctx, TRIP_ID, kenny)).items.some((i) => i.id === itemId)).toBe(true);
  });

  it("the activity log shows another editor no line about Gmail entries: not the import, its count, a discard or a keep", async () => {
    const made = await world();
    made.gmail.bookings = [booking("dinner", "2026-11-20T00:00:00Z", DINNER), booking("cx509", "2026-11-20T00:00:00Z", CX509_GMAIL)];
    await made.sync();
    const entries = await made.inbox();
    await discardEntry(made.ctx, TRIP_ID, present(entries.find((e) => e.match === null)).id, kenny);
    await keepEntry(made.ctx, TRIP_ID, present(entries.find((e) => e.match !== null)).id, kenny);
    const mine = (await listActivityLines(made.ctx, TRIP_ID, kenny)).lines;
    expect(mine.map((l) => [l.kind, l.source ?? l.title])).toEqual(expect.arrayContaining([["imported", "Gmail"], ["discarded", "Reservation at Sushi Placeholder"], ["kept", expect.any(String)]]));
    const theirs = (await listActivityLines(made.ctx, TRIP_ID, jacob)).lines;
    expect(theirs.filter((l) => ["imported", "discarded", "kept"].includes(l.kind))).toEqual([]);
    expect(JSON.stringify(theirs)).not.toMatch(/Sushi|Gmail/);
  });

  it("an added Gmail booking is an ordinary line everyone sees", async () => {
    const made = await world();
    made.gmail.bookings = [booking("dinner", "2026-11-20T00:00:00Z", DINNER)];
    await made.sync();
    await approveEntry(made.ctx, TRIP_ID, present((await made.inbox())[0]).id, kenny);
    const theirs = (await listActivityLines(made.ctx, TRIP_ID, jacob)).lines;
    expect(theirs.find((l) => l.kind === "created" && l.title === "Reservation at Sushi Placeholder")).toBeDefined();
  });

  it("a decided Gmail entry tells another editor nothing, even with its id", async () => {
    const made = await world();
    made.gmail.bookings = [booking("dinner", "2026-11-20T00:00:00Z", DINNER)];
    await made.sync();
    const id = present((await made.inbox())[0]).id;
    await discardEntry(made.ctx, TRIP_ID, id, kenny);
    expect(await decidedEntry(made.ctx, TRIP_ID, id, jacob)).toBeNull();
    expect(await decidedEntry(made.ctx, TRIP_ID, id, kenny)).toMatchObject({ state: "discarded", by: "You" });
  });

  it("a sync that loses the person's trip row while it reads writes nothing, so a role change cannot leave rows behind", async () => {
    const gmail = new FakeGmailBookings();
    gmail.bookings = [booking("dinner", "2026-11-20T00:00:00Z", DINNER)];
    const holder: { db: Awaited<ReturnType<typeof testContext>>["db"] | null } = { db: null };
    const reader = {
      listGmailBookings: async (range: Parameters<FakeGmailBookings["listGmailBookings"]>[0], limit: number) => {
        if (holder.db) await holder.db.transaction((tx) => deleteTripSync(tx, TRIP_ID, USERS.kenny.id));
        return gmail.listGmailBookings(range, limit);
      },
    };
    const made = await testContext({ withItems: true, overrides: { gmail: { reader: () => reader, revoke: async () => "revoked" } } });
    holder.db = made.db;
    await connectGmailSync(made.ctx, TRIP_ID, kenny, "refresh-token-kenny");
    expect(await syncGmailTrip(made.ctx, TRIP_ID, USERS.kenny.id, { since: null })).toEqual({ kind: "checked", newBookings: 0, changes: 0 });
    expect(await made.db.select().from(schema.gmailSyncEvents)).toEqual([]);
    expect(await listInbox(made.ctx, TRIP_ID, kenny)).toEqual([]);
  });
});
