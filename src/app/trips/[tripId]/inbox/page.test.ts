import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TRIP_ID, USERS } from "@/fixtures/december-trip";
import { kenny, testContext } from "@/server/testing";
import { getTripView } from "@/server/services/trip-service";
import type { ServiceContext } from "@/server/services/context";
import { FakeGmailBookings, GMAIL_EVENT_TYPE } from "@/server/google/calendar-api";
import { pauseGmailSync, syncGmailTrip } from "@/server/services/gmail-sync";
import { connectGmailSync } from "@/server/services/gmail-sync-service";
import { approveEntry, listInbox } from "@/server/services/inbox-service";
import { present } from "@/testing/present";
import InboxPage from "./page";

const world = vi.hoisted(() => {
  const holder: { ctx: ServiceContext | null; canEdit: boolean } = { ctx: null, canEdit: true };
  return { holder };
});

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(), useRouter: () => ({ refresh: () => undefined }) }));
vi.mock("@/server/web", () => ({
  loadTripPage: async () => {
    if (!world.holder.ctx) throw new Error("no test context");
    const view = await getTripView(world.holder.ctx, TRIP_ID, kenny);
    return { ctx: world.holder.ctx, user: { id: USERS.kenny.id }, requester: kenny, view: { ...view, permissions: { ...view.permissions, canEdit: world.holder.canEdit } } };
  },
}));

beforeAll(() => {
  process.env.SESSION_SECRET = "test-secret-test-secret-test-secret-0123";
  process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
});

beforeEach(async () => {
  world.holder.ctx = (await testContext({ withItems: false })).ctx;
  world.holder.canEdit = true;
});

async function render(query: Record<string, string> = {}) {
  const element = await InboxPage({ params: Promise.resolve({ tripId: TRIP_ID }), searchParams: Promise.resolve(query) });
  return renderToStaticMarkup(element);
}

describe("the line after a Google import", () => {
  it("shows the count from the address as the first status line", async () => {
    const html = await render({ imported: "18", matched: "5" });
    expect(html).toContain("18 events are waiting in your inbox. 5 look like things already on the trip.</p>");
  });

  it.each([[""], [" 7 "], ["1e3"], ["0x10"], ["abc"]])("shows nothing for %j", async (imported) => {
    expect(await render({ imported })).not.toContain("waiting in your inbox");
  });
});

describe("Gmail bookings in the inbox", () => {
  async function gmailWorld() {
    const gmail = new FakeGmailBookings();
    const { ctx } = await testContext({ withItems: true, overrides: { gmail: { reader: () => gmail, revoke: async () => "revoked" } } });
    world.holder.ctx = ctx;
    await connectGmailSync(ctx, TRIP_ID, kenny, "refresh-token-inbox");
    const sync = () => syncGmailTrip(ctx, TRIP_ID, USERS.kenny.id, { since: null });
    return { ctx, gmail, sync };
  }

  const dinner = {
    eventType: GMAIL_EVENT_TYPE,
    summary: "Reservation at Sushi Placeholder",
    start: { dateTime: "2026-12-03T19:00:00+09:00", timeZone: "Asia/Tokyo" },
    end: { dateTime: "2026-12-03T21:00:00+09:00", timeZone: "Asia/Tokyo" },
    location: "Tokyo",
  };

  it("says From Gmail on an entry from Gmail", async () => {
    const { gmail, sync } = await gmailWorld();
    gmail.bookings = [{ id: "dinner", status: "confirmed", updated: "2026-11-20T00:00:00Z", event: dinner }];
    await sync();
    const html = await render();
    expect(html).toContain("From Gmail</div>");
    expect(html).not.toContain("Gmail says this booking was cancelled.");
  });

  it("shows a cancelled booking with Delete and Keep for that item, and no Add", async () => {
    const { ctx, gmail, sync } = await gmailWorld();
    gmail.bookings = [{ id: "dinner", status: "confirmed", updated: "2026-11-20T00:00:00Z", event: dinner }];
    await sync();
    await approveEntry(ctx, TRIP_ID, present((await listInbox(ctx, TRIP_ID, kenny))[0]).id, kenny);
    gmail.bookings = [{ id: "dinner", status: "cancelled", updated: "2026-11-21T00:00:00Z", event: null }];
    await sync();
    const html = await render();
    const title = present((await listInbox(ctx, TRIP_ID, kenny))[0]).proposed.title;
    expect(html).toContain("<p>Gmail says this booking was cancelled.</p>");
    expect(html).toMatch(new RegExp(`<button[^>]*value="delete"[^>]*class="quiet"[^>]*>Delete ${title}</button>`));
    expect(html).toMatch(new RegExp(`<button[^>]*value="keep"[^>]*class="quiet"[^>]*>Keep ${title}</button>`));
    expect(html).not.toMatch(/>Add<\/button>/);
  });

  it("says Gmail sync is paused, with a link to connect again", async () => {
    const { ctx } = await gmailWorld();
    await pauseGmailSync(ctx, USERS.kenny.id);
    const html = await render();
    expect(html).toContain("Gmail sync is paused.");
    expect(html).toMatch(new RegExp(`<a[^>]*href="/trips/${TRIP_ID}/import"[^>]*>Connect again</a>`));
  });

  it("says nothing about Gmail when sync is not on", async () => {
    expect(await render()).not.toContain("Gmail");
  });
});
