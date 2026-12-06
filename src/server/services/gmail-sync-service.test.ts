import { beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import * as t from "../db/schema";
import { TRIP_ID, USERS } from "@/fixtures/december-trip";
import { jacob, kenny, testContext } from "../testing";
import { present } from "@/testing/present";
import { decryptSecret } from "../auth/tokens";
import { EventLimitExceeded, FakeGmailBookings, GMAIL_EVENT_TYPE, GoogleApiError, GoogleAuthorizationError } from "../google/calendar-api";
import { syncGmailTrip } from "./gmail-sync";
import { AccessDenied } from "@/domain/visibility/project";
import type { Requester } from "@/domain/types";
import { checkGmailNow, connectGmailSync, disconnectGmailSync, firstGmailCheck, gmailSyncPausedOn, gmailSyncStatus, runDailyGmailSync, stopGmailSync, turnOnGmailSync } from "./gmail-sync-service";
import { changeRole, removeMember } from "./sharing-service";
import { deleteAccount, deleteTrip } from "./deletion-service";
import { createTrip, quickAddItem } from "./trip-service";
import { countWaiting, discardEntry, listInbox } from "./inbox-service";
import { listActivityLines } from "./activity-service";

beforeAll(() => {
  process.env.SESSION_SECRET = "test-secret-test-secret-test-secret-0123";
  process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
});

const lwin: Requester = { kind: "member", userId: USERS.lwin.id, homeZone: USERS.lwin.homeZone };
const TOKEN = "refresh-token-PLACEHOLDER";

async function world(revoke: "revoked" | "unreachable" = "revoked") {
  const gmail = new FakeGmailBookings();
  const revoked: string[] = [];
  const made = await testContext({
    withItems: true,
    overrides: {
      gmail: {
        reader: () => gmail,
        revoke: async (token) => {
          revoked.push(token);
          return revoke;
        },
      },
    },
  });
  return { ...made, gmail, revoked };
}

async function rowsFor(db: Awaited<ReturnType<typeof world>>["db"], userId: string) {
  return {
    connections: await db.select().from(t.gmailSyncConnections).where(eq(t.gmailSyncConnections.userId, userId)),
    trips: await db.select().from(t.gmailSyncTrips).where(eq(t.gmailSyncTrips.userId, userId)),
    events: await db.select().from(t.gmailSyncEvents).where(eq(t.gmailSyncEvents.userId, userId)),
  };
}

const NOTHING = { connections: [], trips: [], events: [] };

const DINNER = {
  id: "dinner",
  status: "confirmed" as const,
  updated: "2026-11-20T00:00:00Z",
  event: { eventType: GMAIL_EVENT_TYPE, summary: "Reservation at Sushi Placeholder", start: { dateTime: "2026-12-03T19:00:00+09:00", timeZone: "Asia/Tokyo" }, end: { dateTime: "2026-12-03T21:00:00+09:00", timeZone: "Asia/Tokyo" }, location: "Tokyo", description: "" },
};

const LUNCH = { ...DINNER, id: "lunch", event: { ...DINNER.event, summary: "Lunch at Placeholder", start: { dateTime: "2026-12-04T12:00:00+09:00", timeZone: "Asia/Tokyo" }, end: { dateTime: "2026-12-04T13:00:00+09:00", timeZone: "Asia/Tokyo" } } };

describe("who can turn it on", () => {
  it("lets an editor connect and turns sync on for that trip", async () => {
    const { ctx } = await world();
    await connectGmailSync(ctx, TRIP_ID, jacob, TOKEN);
    expect(await gmailSyncStatus(ctx, TRIP_ID, jacob)).toMatchObject({ connection: "On", on: true, lastCheckedAt: null, hasDates: true });
  });

  it("refuses a viewer and a stranger, and stores nothing", async () => {
    const { ctx, db } = await world();
    await changeRole(ctx, TRIP_ID, kenny, USERS.jacob.id, "viewer");
    await expect(connectGmailSync(ctx, TRIP_ID, jacob, TOKEN)).rejects.toThrow(AccessDenied);
    await expect(connectGmailSync(ctx, TRIP_ID, lwin, TOKEN)).rejects.toThrow(AccessDenied);
    await expect(turnOnGmailSync(ctx, TRIP_ID, jacob)).rejects.toThrow(AccessDenied);
    await expect(checkGmailNow(ctx, TRIP_ID, lwin)).rejects.toThrow(AccessDenied);
    await expect(gmailSyncStatus(ctx, TRIP_ID, lwin)).rejects.toThrow(AccessDenied);
    expect(await rowsFor(db, USERS.jacob.id)).toEqual(NOTHING);
    expect(await rowsFor(db, USERS.lwin.id)).toEqual(NOTHING);
  });

  it("stores the refresh token sealed, never readable as plain text, and no email", async () => {
    const { ctx, db } = await world();
    await connectGmailSync(ctx, TRIP_ID, kenny, TOKEN);
    const [row] = await db.select().from(t.gmailSyncConnections);
    expect(present(row).refreshTokenEnc).not.toContain("PLACEHOLDER");
    expect(decryptSecret(present(row).refreshTokenEnc)).toBe(TOKEN);
    expect(JSON.stringify(row)).not.toContain("@");
  });

  it("turns on a second trip with one tap and no Google screen while the connection is good", async () => {
    const { ctx } = await world();
    expect(await turnOnGmailSync(ctx, TRIP_ID, kenny)).toBe("needs_google");
    const second = await createTrip(ctx, { id: USERS.kenny.id, name: USERS.kenny.name }, "Lisbon");
    await connectGmailSync(ctx, second, kenny, TOKEN);
    expect(await turnOnGmailSync(ctx, TRIP_ID, kenny)).toBe("on");
    expect((await gmailSyncStatus(ctx, TRIP_ID, kenny)).on).toBe(true);
  });

  it("asks for Google again once the connection is paused", async () => {
    const { ctx, gmail } = await world();
    await connectGmailSync(ctx, TRIP_ID, kenny, TOKEN);
    const { GoogleAuthorizationError } = await import("../google/calendar-api");
    gmail.failNext = new GoogleAuthorizationError(401, "Google Calendar GET failed: 401");
    expect(await checkGmailNow(ctx, TRIP_ID, kenny)).toEqual({ kind: "paused" });
    expect(await gmailSyncPausedOn(ctx, TRIP_ID, USERS.kenny.id)).toBe(true);
    expect(await gmailSyncPausedOn(ctx, TRIP_ID, USERS.jacob.id)).toBe(false);
    await stopGmailSync(ctx, TRIP_ID, kenny);
    expect(await turnOnGmailSync(ctx, TRIP_ID, kenny)).toBe("needs_google");
    await connectGmailSync(ctx, TRIP_ID, kenny, TOKEN);
    expect(await gmailSyncStatus(ctx, TRIP_ID, kenny)).toMatchObject({ connection: "On", pausedAt: null, on: true });
  });

  it("says no dates for a trip with nothing on it", async () => {
    const { ctx } = await world();
    const empty = await createTrip(ctx, { id: USERS.kenny.id, name: USERS.kenny.name }, "Somewhere");
    await connectGmailSync(ctx, empty, kenny, TOKEN);
    expect((await gmailSyncStatus(ctx, empty, kenny)).hasDates).toBe(false);
    await quickAddItem(ctx, empty, kenny, { type: "plan", title: "Lunch", city: "Tokyo", startLocal: "2026-12-03T12:00", endLocal: "2026-12-03T13:00" });
    expect((await gmailSyncStatus(ctx, empty, kenny)).hasDates).toBe(true);
  });
});

describe("stopping and disconnecting", () => {
  it("stopping one trip deletes its rows and keeps the connection while another trip still syncs", async () => {
    const { ctx, db, gmail, revoked } = await world();
    gmail.bookings = [DINNER];
    await connectGmailSync(ctx, TRIP_ID, kenny, TOKEN);
    const second = await createTrip(ctx, { id: USERS.kenny.id, name: USERS.kenny.name }, "Lisbon");
    await turnOnGmailSync(ctx, second, kenny);
    await checkGmailNow(ctx, TRIP_ID, kenny);
    expect(await stopGmailSync(ctx, TRIP_ID, kenny)).toBe("none");
    const rows = await rowsFor(db, USERS.kenny.id);
    expect(rows.connections).toHaveLength(1);
    expect(rows.trips.map((r) => r.tripId)).toEqual([second]);
    expect(rows.events).toEqual([]);
    expect(revoked).toEqual([]);
  });

  it("stopping the last trip revokes the token at Google and deletes the connection too", async () => {
    const { ctx, db, gmail, revoked } = await world();
    gmail.bookings = [DINNER];
    await connectGmailSync(ctx, TRIP_ID, kenny, TOKEN);
    await checkGmailNow(ctx, TRIP_ID, kenny);
    expect(await stopGmailSync(ctx, TRIP_ID, kenny)).toBe("revoked");
    expect(revoked).toEqual([TOKEN]);
    expect(await rowsFor(db, USERS.kenny.id)).toEqual(NOTHING);
  });

  it("disconnecting works while sync is paused", async () => {
    const { ctx, db, gmail, revoked } = await world();
    await connectGmailSync(ctx, TRIP_ID, kenny, TOKEN);
    gmail.failNext = new GoogleAuthorizationError(401, "Google Calendar GET failed: 401");
    expect(await checkGmailNow(ctx, TRIP_ID, kenny)).toEqual({ kind: "paused" });
    expect(await disconnectGmailSync(ctx, kenny)).toBe("revoked");
    expect(revoked).toEqual([TOKEN]);
    expect(await rowsFor(db, USERS.kenny.id)).toEqual(NOTHING);
  });

  it("connecting again with a new token revokes the one it replaces, and never the one in use", async () => {
    const { ctx, revoked } = await world();
    await connectGmailSync(ctx, TRIP_ID, kenny, TOKEN);
    await connectGmailSync(ctx, TRIP_ID, kenny, TOKEN);
    expect(revoked).toEqual([]);
    await connectGmailSync(ctx, TRIP_ID, kenny, "refresh-token-newer");
    expect(revoked).toEqual([TOKEN]);
  });

  it("a token that cannot be opened does not block disconnecting or deleting the account: the rows go anyway", async () => {
    const { ctx, db, revoked } = await world();
    await connectGmailSync(ctx, TRIP_ID, kenny, TOKEN);
    await connectGmailSync(ctx, TRIP_ID, jacob, TOKEN);
    await db.update(t.gmailSyncConnections).set({ refreshTokenEnc: "k1.broken.token.value" });
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(await disconnectGmailSync(ctx, kenny)).toBe("unreachable");
    expect(await rowsFor(db, USERS.kenny.id)).toEqual(NOTHING);
    expect(await deleteAccount(ctx, USERS.jacob.id, { removeHiddenItemsInSharedTrips: true })).toEqual({ blockedBy: [] });
    expect(await rowsFor(db, USERS.jacob.id)).toEqual(NOTHING);
    expect(revoked).toEqual([]);
    for (const call of errors.mock.calls) expect(JSON.stringify(call)).not.toContain("broken");
    errors.mockRestore();
  });

  it("disconnecting revokes the token at Google and deletes every row, but leaves waiting entries for the person to decide", async () => {
    const { ctx, db, gmail, revoked } = await world();
    gmail.bookings = [DINNER];
    await connectGmailSync(ctx, TRIP_ID, kenny, TOKEN);
    await checkGmailNow(ctx, TRIP_ID, kenny);
    expect(await disconnectGmailSync(ctx, kenny)).toBe("revoked");
    expect(revoked).toEqual([TOKEN]);
    expect(await rowsFor(db, USERS.kenny.id)).toEqual(NOTHING);
    expect(await listInbox(ctx, TRIP_ID, kenny)).toHaveLength(1);
  });

  it("deletes every row even when Google cannot confirm the revoke", async () => {
    const { ctx, db } = await world("unreachable");
    await connectGmailSync(ctx, TRIP_ID, kenny, TOKEN);
    expect(await disconnectGmailSync(ctx, kenny)).toBe("unreachable");
    expect(await rowsFor(db, USERS.kenny.id)).toEqual(NOTHING);
  });

  it("a role change to viewer deletes that trip's rows for the person", async () => {
    const { ctx, db, gmail } = await world();
    gmail.bookings = [DINNER];
    await connectGmailSync(ctx, TRIP_ID, jacob, TOKEN);
    await checkGmailNow(ctx, TRIP_ID, jacob);
    expect((await rowsFor(db, USERS.jacob.id)).events).toHaveLength(1);
    await changeRole(ctx, TRIP_ID, kenny, USERS.jacob.id, "viewer");
    const rows = await rowsFor(db, USERS.jacob.id);
    expect(rows.trips).toEqual([]);
    expect(rows.events).toEqual([]);
  });

  it("when a role change to viewer takes the person's last synced trip, the token is revoked and the connection deleted", async () => {
    const { ctx, db, revoked } = await world();
    await connectGmailSync(ctx, TRIP_ID, jacob, TOKEN);
    await changeRole(ctx, TRIP_ID, kenny, USERS.jacob.id, "viewer");
    expect(revoked).toEqual([TOKEN]);
    expect(await rowsFor(db, USERS.jacob.id)).toEqual(NOTHING);
  });

  it("removing the person from their last synced trip deletes its rows, revokes the token and deletes the connection", async () => {
    const { ctx, db, revoked } = await world();
    await connectGmailSync(ctx, TRIP_ID, jacob, TOKEN);
    await removeMember(ctx, TRIP_ID, kenny, USERS.jacob.id);
    expect(revoked).toEqual([TOKEN]);
    expect(await rowsFor(db, USERS.jacob.id)).toEqual(NOTHING);
  });

  it("a role change to viewer or a removal deletes the person's Gmail entries on that trip, waiting and decided, so none is left for no one", async () => {
    for (const leave of [(ctx: Awaited<ReturnType<typeof world>>["ctx"]) => changeRole(ctx, TRIP_ID, kenny, USERS.jacob.id, "viewer"), (ctx: Awaited<ReturnType<typeof world>>["ctx"]) => removeMember(ctx, TRIP_ID, kenny, USERS.jacob.id)]) {
      const { ctx, db, gmail } = await world();
      gmail.bookings = [DINNER, LUNCH];
      await connectGmailSync(ctx, TRIP_ID, jacob, TOKEN);
      await checkGmailNow(ctx, TRIP_ID, jacob);
      await discardEntry(ctx, TRIP_ID, present((await listInbox(ctx, TRIP_ID, jacob))[0]).id, jacob);
      const gmailEntries = () => db.select({ state: t.importedItems.state }).from(t.importedItems).innerJoin(t.importBatches, eq(t.importBatches.id, t.importedItems.batchId)).where(eq(t.importBatches.source, "gmail"));
      expect((await gmailEntries()).map((e) => e.state).sort()).toEqual(["discarded", "pending"]);
      await leave(ctx);
      expect(await gmailEntries()).toEqual([]);
    }
  });

  it("a sync for someone who became a viewer reads nothing and deletes their rows", async () => {
    const { ctx, db, gmail } = await world();
    await connectGmailSync(ctx, TRIP_ID, jacob, TOKEN);
    await db.update(t.memberships).set({ role: "viewer" }).where(eq(t.memberships.userId, USERS.jacob.id));
    expect(await syncGmailTrip(ctx, TRIP_ID, USERS.jacob.id, { since: null })).toEqual({ kind: "off" });
    expect(gmail.requests).toEqual([]);
    expect(await rowsFor(db, USERS.jacob.id)).toEqual(NOTHING);
  });
});

describe("the first check after connecting", () => {
  it("is on when it reads, and says unreachable when Google can't be reached", async () => {
    const { ctx, gmail } = await world();
    gmail.bookings = [DINNER];
    await connectGmailSync(ctx, TRIP_ID, kenny, TOKEN);
    expect(await firstGmailCheck(ctx, TRIP_ID, kenny)).toBe("on");
    gmail.failNext = new GoogleApiError(503, "Google Calendar GET could not be reached: TimeoutError");
    expect(await firstGmailCheck(ctx, TRIP_ID, kenny)).toBe("unreachable");
  });

  it("says too_many when Gmail has more than 500 bookings in the dates", async () => {
    const { ctx, gmail } = await world();
    await connectGmailSync(ctx, TRIP_ID, kenny, TOKEN);
    gmail.failNext = new EventLimitExceeded(500);
    expect(await firstGmailCheck(ctx, TRIP_ID, kenny)).toBe("too_many");
  });

  it("stops at its time limit and says unreachable, so the redirect still lands", async () => {
    const { ctx, gmail } = await world();
    await connectGmailSync(ctx, TRIP_ID, kenny, TOKEN);
    expect(await firstGmailCheck(ctx, TRIP_ID, kenny, AbortSignal.abort())).toBe("unreachable");
    expect(gmail.requests).toEqual([]);
  });

  it("an error that is not Google's, such as the database, says the check didn't finish, logged by name only", async () => {
    const { ctx, gmail } = await world();
    await connectGmailSync(ctx, TRIP_ID, kenny, TOKEN);
    gmail.failNext = new TypeError("PLACEHOLDER_DB_DETAIL");
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(await firstGmailCheck(ctx, TRIP_ID, kenny)).toBe("unfinished");
    expect(JSON.stringify(errors.mock.calls)).not.toContain("PLACEHOLDER");
    errors.mockRestore();
  });
});

describe("deletion", () => {
  it("deleting the trip leaves no sync row for it", async () => {
    const { ctx, db, gmail } = await world();
    gmail.bookings = [DINNER];
    await connectGmailSync(ctx, TRIP_ID, kenny, TOKEN);
    await checkGmailNow(ctx, TRIP_ID, kenny);
    await deleteTrip(ctx, TRIP_ID, kenny);
    const rows = await rowsFor(db, USERS.kenny.id);
    expect(rows.trips).toEqual([]);
    expect(rows.events).toEqual([]);
  });

  it("deleting the person's last synced trip revokes the token and deletes the connection, for everyone who synced it", async () => {
    const { ctx, db, revoked } = await world();
    await connectGmailSync(ctx, TRIP_ID, kenny, TOKEN);
    await connectGmailSync(ctx, TRIP_ID, jacob, "refresh-token-jacob");
    await deleteTrip(ctx, TRIP_ID, kenny);
    expect(revoked.sort()).toEqual([TOKEN, "refresh-token-jacob"].sort());
    expect(await rowsFor(db, USERS.kenny.id)).toEqual(NOTHING);
    expect(await rowsFor(db, USERS.jacob.id)).toEqual(NOTHING);
  });

  it("deleting a trip keeps the connection while the person still syncs another trip", async () => {
    const { ctx, db, revoked } = await world();
    await connectGmailSync(ctx, TRIP_ID, kenny, TOKEN);
    const second = await createTrip(ctx, { id: USERS.kenny.id, name: USERS.kenny.name }, "Lisbon");
    await turnOnGmailSync(ctx, second, kenny);
    await deleteTrip(ctx, TRIP_ID, kenny);
    expect(revoked).toEqual([]);
    expect((await rowsFor(db, USERS.kenny.id)).connections).toHaveLength(1);
  });

  it("deleting the account deletes the person's Gmail entries and their inbox lines, so none passes to the owner", async () => {
    const { ctx, db, gmail } = await world();
    gmail.bookings = [DINNER];
    await connectGmailSync(ctx, TRIP_ID, jacob, TOKEN);
    await checkGmailNow(ctx, TRIP_ID, jacob);
    expect(await countWaiting(ctx, TRIP_ID, jacob)).toBe(1);
    await deleteAccount(ctx, USERS.jacob.id, { removeHiddenItemsInSharedTrips: true });
    expect(await listInbox(ctx, TRIP_ID, kenny)).toEqual([]);
    expect(await countWaiting(ctx, TRIP_ID, kenny)).toBe(0);
    expect(await db.select().from(t.importBatches).where(eq(t.importBatches.source, "gmail"))).toEqual([]);
    expect((await listActivityLines(ctx, TRIP_ID, kenny)).lines.filter((l) => l.kind === "imported")).toEqual([]);
  });

  it("deleting the account revokes first, then leaves no row for the person", async () => {
    const { ctx, db, gmail, revoked } = await world();
    gmail.bookings = [DINNER];
    await connectGmailSync(ctx, TRIP_ID, jacob, TOKEN);
    await checkGmailNow(ctx, TRIP_ID, jacob);
    expect(await deleteAccount(ctx, USERS.jacob.id, { removeHiddenItemsInSharedTrips: true })).toEqual({ blockedBy: [] });
    expect(revoked).toEqual([TOKEN]);
    expect(await rowsFor(db, USERS.jacob.id)).toEqual(NOTHING);
  });
});

describe("the daily run", () => {
  async function many(n: number) {
    const made = await world();
    await connectGmailSync(made.ctx, TRIP_ID, kenny, TOKEN);
    for (let i = 1; i < n; i++) {
      const trip = await createTrip(made.ctx, { id: USERS.kenny.id, name: USERS.kenny.name }, `Trip ${i}`);
      await quickAddItem(made.ctx, trip, kenny, { type: "plan", title: "Lunch", city: "Tokyo", startLocal: "2026-12-03T12:00", endLocal: "2026-12-03T13:00" });
      await turnOnGmailSync(made.ctx, trip, kenny);
    }
    return made;
  }

  it("syncs at most the batch size, oldest check first", async () => {
    const { ctx, gmail, db } = await many(3);
    const result = await runDailyGmailSync(ctx, () => 0, { maxPairs: 2, budgetMs: 50_000 });
    expect(result).toMatchObject({ pairs: 2, checked: 2, stoppedEarly: false });
    expect(gmail.requests).toHaveLength(2);
    const unchecked = (await db.select().from(t.gmailSyncTrips)).filter((r) => r.lastFullAt === null);
    expect(unchecked).toHaveLength(1);
    await runDailyGmailSync(ctx, () => 0, { maxPairs: 1, budgetMs: 50_000 });
    expect((await db.select().from(t.gmailSyncTrips)).filter((r) => r.lastFullAt === null)).toEqual([]);
  });

  it("gives each read only the time left in the run", async () => {
    const budgets: (AbortSignal | undefined)[] = [];
    const gmail = new FakeGmailBookings();
    const { ctx } = await testContext({ withItems: true, overrides: { gmail: { reader: (_token, budget) => (budgets.push(budget), gmail), revoke: async () => "revoked" } } });
    await connectGmailSync(ctx, TRIP_ID, kenny, TOKEN);
    await runDailyGmailSync(ctx, () => 0, { maxPairs: 200, budgetMs: 50_000 });
    expect(budgets).toHaveLength(1);
    expect(present(budgets[0]).aborted).toBe(false);
  });

  it("address lookups count against the run's time: a hung lookup ends with the budget, and the booking still lands without a place", async () => {
    const gmail = new FakeGmailBookings();
    gmail.bookings = [{ ...DINNER, event: { ...DINNER.event, location: "1-2-3 Placeholder-dori, Chuo" } }, { ...DINNER, id: "lunch", event: { ...DINNER.event, summary: "Lunch at Placeholder", location: "4-5-6 Placeholder-cho, Minato" } }];
    const asked: string[] = [];
    const geocoder = {
      lookup: (query: string, signal?: AbortSignal) => {
        asked.push(query);
        return new Promise<null>((_, reject) => signal?.addEventListener("abort", () => reject(signal.reason)));
      },
    };
    const { ctx } = await testContext({ withItems: true, overrides: { geocoder, gmail: { reader: () => gmail, revoke: async () => "revoked" } } });
    await connectGmailSync(ctx, TRIP_ID, kenny, TOKEN);
    expect(await runDailyGmailSync(ctx, () => 0, { maxPairs: 200, budgetMs: 300 })).toMatchObject({ checked: 1, failed: 0 });
    expect(asked).toHaveLength(1);
    expect(await listInbox(ctx, TRIP_ID, kenny)).toHaveLength(2);
  });

  it("an address lookup that fails (a 429) means no place: the bookings still land, lookups stop for that sync, and Check now succeeds", async () => {
    const gmail = new FakeGmailBookings();
    gmail.bookings = [{ ...DINNER, event: { ...DINNER.event, location: "1-2-3 Placeholder-dori, Chuo" } }, { ...LUNCH, event: { ...LUNCH.event, location: "4-5-6 Placeholder-cho, Minato" } }];
    const asked: string[] = [];
    const geocoder = {
      lookup: async (query: string) => {
        asked.push(query);
        throw new Error("Address lookup failed: 429");
      },
    };
    const { ctx } = await testContext({ withItems: true, overrides: { geocoder, gmail: { reader: () => gmail, revoke: async () => "revoked" } } });
    await connectGmailSync(ctx, TRIP_ID, kenny, TOKEN);
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(await checkGmailNow(ctx, TRIP_ID, kenny)).toEqual({ kind: "checked", newBookings: 2, changes: 0 });
    expect(JSON.stringify(errors.mock.calls)).not.toMatch(/Placeholder|429/);
    errors.mockRestore();
    expect(asked).toHaveLength(1);
    expect(await listInbox(ctx, TRIP_ID, kenny)).toHaveLength(2);
  });

  it("stops when the time budget is spent", async () => {
    const { ctx, gmail } = await many(3);
    let spent = 0;
    const result = await runDailyGmailSync(ctx, () => (spent += 30_000) - 30_000, { maxPairs: 200, budgetMs: 50_000 });
    expect(result).toMatchObject({ pairs: 2, stoppedEarly: true });
    expect(gmail.requests).toHaveLength(2);
  });

  it("skips a paused person and a trip whose window has ended", async () => {
    const later = new Date("2027-02-01T00:00:00Z");
    const gmail = new FakeGmailBookings();
    const { ctx } = await testContext({ withItems: true, overrides: { now: () => later, gmail: { reader: () => gmail, revoke: async () => "revoked" } } });
    await connectGmailSync(ctx, TRIP_ID, kenny, TOKEN);
    expect(await runDailyGmailSync(ctx, () => 0)).toMatchObject({ pairs: 1, checked: 0, skipped: 1 });
    expect(gmail.requests).toEqual([]);
  });
});
