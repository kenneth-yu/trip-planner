import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TRIP_ID, USERS } from "@/fixtures/december-trip";
import { FakeGmailBookings, GMAIL_EVENT_TYPE, type GmailBooking } from "@/server/google/calendar-api";
import { jacob, kenny, testContext } from "@/server/testing";
import type { ServiceContext } from "@/server/services/context";
import { connectGmailSync, gmailSyncStatus } from "@/server/services/gmail-sync-service";
import { countWaiting } from "@/server/services/inbox-service";
import { createTrip } from "@/server/services/trip-service";
import { present } from "@/testing/present";
import { gmailSyncAction } from "./actions";

const world = vi.hoisted(() => {
  const holder: { ctx: ServiceContext | null } = { ctx: null };
  return { holder };
});

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("notFound");
  },
}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("@/server/web", () => ({
  loadTripPage: async () => {
    if (!world.holder.ctx) throw new Error("no test context");
    return { ctx: world.holder.ctx, user: { id: USERS.kenny.id }, requester: kenny, view: { permissions: { canEdit: true } } };
  },
}));

const booking = (id: string, summary: string, day: string): GmailBooking => ({
  id,
  status: "confirmed",
  updated: "2026-11-20T00:00:00Z",
  event: { eventType: GMAIL_EVENT_TYPE, summary, start: { dateTime: `2026-12-${day}T19:00:00+09:00`, timeZone: "Asia/Tokyo" }, end: { dateTime: `2026-12-${day}T21:00:00+09:00`, timeZone: "Asia/Tokyo" }, location: "Tokyo", description: "" },
});

function form(action: string) {
  const f = new FormData();
  f.set("tripId", TRIP_ID);
  f.set("action", action);
  return f;
}

const IDLE = { message: null, error: false };

beforeAll(() => {
  process.env.SESSION_SECRET = "test-secret-test-secret-test-secret-0123";
  process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
});

let gmail: FakeGmailBookings;

beforeEach(async () => {
  gmail = new FakeGmailBookings();
  gmail.bookings = [booking("dinner", "Reservation at Sushi Placeholder", "03"), booking("lunch", "Lunch at Placeholder", "04")];
  world.holder.ctx = (await testContext({ withItems: true, overrides: { gmail: { reader: () => gmail, revoke: async () => "revoked" } } })).ctx;
});

describe("turning on and checking", () => {
  it("turning on runs the first check and says what it found, so the page never says Not checked yet", async () => {
    const ctx = present(world.holder.ctx);
    const other = await createTrip(ctx, { id: USERS.kenny.id, name: USERS.kenny.name }, "Lisbon");
    await connectGmailSync(ctx, other, kenny, "refresh-token-actions");
    expect(await gmailSyncAction(IDLE, form("on"))).toEqual({ message: "Checked. 2 bookings from Gmail are in your review inbox.", error: false });
    expect((await gmailSyncStatus(ctx, TRIP_ID, kenny)).lastCheckedAt).not.toBeNull();
    expect(await countWaiting(ctx, TRIP_ID, jacob)).toBe(0);
  });

  it("Check now says what is waiting from Gmail, not only what this click found", async () => {
    const ctx = present(world.holder.ctx);
    await connectGmailSync(ctx, TRIP_ID, kenny, "refresh-token-actions");
    expect(await gmailSyncAction(IDLE, form("check"))).toEqual({ message: "Checked. 2 bookings from Gmail are in your review inbox.", error: false });
    expect(await gmailSyncAction(IDLE, form("check"))).toEqual({ message: "Checked. 2 bookings from Gmail are in your review inbox.", error: false });
    gmail.bookings = [];
    expect((await gmailSyncStatus(ctx, TRIP_ID, kenny)).waiting).toBe(2);
  });

  it("says Nothing new when nothing from Gmail is waiting", async () => {
    gmail.bookings = [];
    await connectGmailSync(present(world.holder.ctx), TRIP_ID, kenny, "refresh-token-actions");
    expect(await gmailSyncAction(IDLE, form("check"))).toEqual({ message: "Checked. Nothing new.", error: false });
  });
});
