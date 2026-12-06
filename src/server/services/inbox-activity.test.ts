import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { tick } from "@/testing/clock";
import { present } from "@/testing/present";
import { fixture, TRIP_ID, USERS } from "@/fixtures/december-trip";
import type { CalendarEvent } from "@/domain/import/calendar-event";
import * as t from "../db/schema";
import { jacob, kenny, testContext } from "../testing";
import { listActivityLines, undoActivity } from "./activity-service";
import { discardEntry, importCalendarEvents, keepEntry, listInbox, updateEntry } from "./inbox-service";
import { getTripView, removeItem } from "./trip-service";
import type { Requester } from "@/domain/types";
import { sealJson } from "../crypto/sealed";

const VIEWER = "00000000-0000-4000-8100-0000000000aa";

beforeAll(() => {
  process.env.SESSION_SECRET = "test-secret-test-secret-test-secret-0123";
});

const events: CalendarEvent[] = fixture.calendarEvents;
const CX562_FROM_GMAIL = 4;

async function hiddenFlightWorld() {
  const env = await testContext();
  const view = await getTripView(env.ctx, TRIP_ID, kenny);
  const flight = present(view.items.find((i) => i.flight?.flightNumber === "CX562"));
  await env.db.update(t.items).set({ visibility: "only_me", createdBy: USERS.jacob.id }).where(eq(t.items.id, flight.id));
  await importCalendarEvents(env.ctx, TRIP_ID, jacob, [events[CX562_FROM_GMAIL]], { source: "google_calendar", label: "Jacob's calendar" });
  return { ...env, flight };
}

describe("inbox decisions on an item hidden from someone", () => {
  it("Jacob keeps a change to his only-me flight: Kenny never sees the line or the title", async () => {
    const { ctx, flight } = await hiddenFlightWorld();
    const [entry] = await listInbox(ctx, TRIP_ID, jacob);
    await keepEntry(ctx, TRIP_ID, entry.id, jacob);
    const mine = await listActivityLines(ctx, TRIP_ID, jacob);
    expect(mine.lines.find((l) => l.kind === "kept")).toMatchObject({ kind: "kept", by: "You", title: flight.title });
    const theirs = JSON.stringify(await listActivityLines(ctx, TRIP_ID, kenny));
    expect(theirs).not.toContain(flight.title);
    expect(theirs).not.toContain("kept");
  });

  it("Kenny discards an entry that matches Jacob's only-me flight: Kenny sees no line, Jacob sees who discarded", async () => {
    const { ctx, flight } = await hiddenFlightWorld();
    const [entry] = await listInbox(ctx, TRIP_ID, kenny);
    expect(entry.match).toBeNull();
    await discardEntry(ctx, TRIP_ID, entry.id, kenny);
    const kennys = await listActivityLines(ctx, TRIP_ID, kenny);
    expect(kennys.lines.some((l) => l.kind === "discarded")).toBe(false);
    expect(JSON.stringify(kennys)).not.toContain(entry.proposed.title);
    const jacobs = await listActivityLines(ctx, TRIP_ID, jacob);
    expect(jacobs.lines.find((l) => l.kind === "discarded")).toMatchObject({ kind: "discarded", by: "Kenneth", itemId: flight.id });
  });

  it("a line about a hidden item stays hidden after the item is deleted", async () => {
    const { ctx, flight } = await hiddenFlightWorld();
    const [entry] = await listInbox(ctx, TRIP_ID, jacob);
    await keepEntry(ctx, TRIP_ID, entry.id, jacob);
    await removeItem(ctx, TRIP_ID, flight.id, jacob);
    expect(JSON.stringify(await listActivityLines(ctx, TRIP_ID, kenny))).not.toContain(flight.title);
  });

  it("a title that was private when it was kept stays out of the feed after the item is renamed and shared", async () => {
    const { ctx, db, flight } = await hiddenFlightWorld();
    const [entry] = await listInbox(ctx, TRIP_ID, jacob);
    await keepEntry(ctx, TRIP_ID, entry.id, jacob);
    await db.update(t.items).set({ visibility: "everyone", title: "Airport run" }).where(eq(t.items.id, flight.id));
    const theirs = await listActivityLines(ctx, TRIP_ID, kenny);
    expect(theirs.lines.some((l) => l.kind === "kept")).toBe(false);
    expect(JSON.stringify(theirs)).not.toContain(flight.title);
    expect((await listActivityLines(ctx, TRIP_ID, jacob)).lines.some((l) => l.kind === "kept")).toBe(true);
  });

  it("a viewer sees no decision lines", async () => {
    const env = await testContext();
    await env.db.insert(t.users).values({ id: VIEWER, name: "Casey Park", email: "casey@example.test" });
    await env.db.insert(t.memberships).values({ tripId: TRIP_ID, userId: VIEWER, role: "viewer" });
    await importCalendarEvents(env.ctx, TRIP_ID, kenny, [events[CX562_FROM_GMAIL]], { source: "google_calendar", label: "x" });
    const [entry] = await listInbox(env.ctx, TRIP_ID, kenny);
    await keepEntry(env.ctx, TRIP_ID, entry.id, kenny);
    expect((await listActivityLines(env.ctx, TRIP_ID, kenny)).lines.some((l) => l.kind === "kept")).toBe(true);
    const viewer: Requester = { kind: "member", userId: VIEWER, homeZone: "America/New_York" };
    expect((await listActivityLines(env.ctx, TRIP_ID, viewer)).lines.some((l) => l.kind === "kept")).toBe(false);
  });
});

describe("Undo with a Keep in between", () => {
  it("the undone line says it undid the update, not the keep", async () => {
    const env = await testContext();
    await importCalendarEvents(env.ctx, TRIP_ID, kenny, [events[CX562_FROM_GMAIL]], { source: "google_calendar", label: "first" });
    const [first] = await listInbox(env.ctx, TRIP_ID, kenny);
    const update = await updateEntry(env.ctx, TRIP_ID, first.id, kenny, { keep: { start: 1 } });
    tick();
    await importCalendarEvents(env.ctx, TRIP_ID, kenny, [events[CX562_FROM_GMAIL]], { source: "google_calendar", label: "second" });
    const [second] = await listInbox(env.ctx, TRIP_ID, kenny);
    await keepEntry(env.ctx, TRIP_ID, second.id, kenny);
    tick();
    await undoActivity(env.ctx, TRIP_ID, kenny, present(update.activityId));
    const { lines } = await listActivityLines(env.ctx, TRIP_ID, kenny);
    expect(lines.find((l) => l.kind === "undone")?.undid).toMatchObject({ kind: "updated", by: "You" });
  });
});

describe("Undo after two updates from one batch", () => {
  it("uses the row of its own update", async () => {
    const env = await testContext();
    const view = await getTripView(env.ctx, TRIP_ID, kenny);
    const flight = present(view.items.find((i) => i.flight?.flightNumber === "CX562"));
    await importCalendarEvents(env.ctx, TRIP_ID, kenny, [events[CX562_FROM_GMAIL]], { source: "google_calendar", label: "one batch" });
    const [original] = await listInbox(env.ctx, TRIP_ID, kenny);
    const [stored] = await env.db.select().from(t.importedItems).where(eq(t.importedItems.id, original.id));
    const sibling = "00000000-0000-4000-8000-0000000000b2";
    await env.db.insert(t.importedItems).values({ ...stored, id: sibling, sealed: sealJson({ raw: [], proposed: original.proposed, unparsed: [] }, "import", sibling) });
    const [first, second] = await listInbox(env.ctx, TRIP_ID, kenny);
    expect(first.batchId).toBe(second.batchId);
    const one = await updateEntry(env.ctx, TRIP_ID, first.id, kenny, { keep: { start: 1 } });
    tick();
    const two = await updateEntry(env.ctx, TRIP_ID, second.id, kenny, { keep: { start: 0 } });
    expect(one.activityId).not.toBeNull();
    expect(two.activityId).not.toBeNull();
    expect(one.activityId).not.toBe(two.activityId);
    const rows = await env.db.select().from(t.activity).where(eq(t.activity.itemId, flight.id));
    expect(rows.filter((r) => r.action === "updated").map((r) => r.id).sort()).toEqual([one.activityId, two.activityId].sort());
    await expect(undoActivity(env.ctx, TRIP_ID, kenny, present(one.activityId))).rejects.toMatchObject({ reason: "changed" });
    await undoActivity(env.ctx, TRIP_ID, kenny, present(two.activityId));
  });
});
