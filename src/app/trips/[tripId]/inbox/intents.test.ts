import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { present } from "@/testing/present";
import { fixture, TRIP_ID, USERS } from "@/fixtures/december-trip";
import type { CalendarEvent } from "@/domain/import/calendar-event";
import type { Requester } from "@/domain/types";
import { entriesOfValues } from "@/domain/import/item-form";
import * as t from "@/server/db/schema";
import { importPayloadSchema } from "@/server/crypto/schemas";
import { openJson } from "@/server/crypto/sealed";
import { jacob, kenny, testContext } from "@/server/testing";
import type { ServiceContext } from "@/server/services/context";
import { approveEntry, importCalendarEvents, listInbox, type InboxEntry } from "@/server/services/inbox-service";
import { listActivityLines, undoActivity } from "@/server/services/activity-service";
import { getTripView } from "@/server/services/trip-service";
import { decideEntry } from "../actions";
import { proposalToFormValues } from "./prefill";
import { caseOf, changeLines } from "./suggest";

const page = vi.hoisted(() => {
  const state: { ctx: ServiceContext | null; requester: Requester | null } = { ctx: null, requester: null };
  return state;
});

vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));

vi.mock("@/server/web", () => ({
  loadTripPage: async () => {
    if (!page.ctx || !page.requester) throw new Error("no test context");
    return { ctx: page.ctx, requester: page.requester, user: { id: page.requester.kind === "member" ? page.requester.userId : "" } };
  },
}));

beforeAll(() => {
  process.env.SESSION_SECRET = "test-secret-test-secret-test-secret-0123";
});

const events: CalendarEvent[] = fixture.calendarEvents;
const CX509_FROM_GMAIL = 4;
const HEAD_SPA = 3;

function form(entryId: string, action: string, extra: [string, string][] = []) {
  const f = new FormData();
  f.set("tripId", TRIP_ID);
  f.set("entryId", entryId);
  f.set("action", action);
  for (const [k, v] of extra) f.append(k, v);
  return f;
}

async function worldWith(index: number) {
  const env = await testContext();
  page.ctx = env.ctx;
  page.requester = kenny;
  await importCalendarEvents(env.ctx, TRIP_ID, kenny, [events[index]], { source: "google_calendar", label: "Jacob's calendar" });
  const [entry] = await listInbox(env.ctx, TRIP_ID, kenny);
  return { ...env, entry };
}

async function flightItem(ctx: ServiceContext) {
  return present((await getTripView(ctx, TRIP_ID, kenny)).items.find((i) => i.flight?.flightNumber === "CX509"));
}

function editFormFor(entry: InboxEntry, travelers: { id: string; name: string }[], changes: Record<string, string>): [string, string][] {
  const base = entriesOfValues(proposalToFormValues(entry.proposed, entry.id, TRIP_ID, travelers)).filter(([k]) => !(k in changes));
  return [...base, ...Object.entries(changes)];
}

describe("a changed booking", () => {
  beforeEach(() => {
    page.ctx = null;
    page.requester = null;
  });

  it("is a change that lists what moved, and the change is chosen to start with", async () => {
    const { entry } = await worldWith(CX509_FROM_GMAIL);
    expect(caseOf(entry)).toBe("change");
    const [line] = changeLines(entry.proposed.type, present(entry.match).differences);
    expect(line).toMatchObject({ field: "start", label: "Departure", was: "8:50am", now: "9:00am", aria: "Departure, 8:50am to 9:00am" });
  });

  it("Update applies the checked change, logs it with Undo, and Undo puts it back", async () => {
    const { ctx, entry } = await worldWith(CX509_FROM_GMAIL);
    const before = await flightItem(ctx);
    const result = await decideEntry(form(entry.id, "update", [["use:start", "1"]]));
    expect(result.kind).toBe("done");
    const after = await flightItem(ctx);
    expect(after.start.at).not.toBe(before.start.at);
    expect(after.title).toBe(before.title);
    const lines = await listActivityLines(ctx, TRIP_ID, kenny);
    const updated = present(lines.lines.find((l) => l.kind === "updated" && l.itemId === before.id));
    expect(updated.canUndo).toBe(true);
    expect(result.kind === "done" ? result.outcome.undo?.activityId : null).toBe(updated.id);
    expect(result.kind === "done" ? result.outcome.text : "").toBe(`Updated ${before.title}.`);
    await undoActivity(ctx, TRIP_ID, kenny, updated.id);
    expect((await flightItem(ctx)).start.at).toBe(before.start.at);
  });

  it("Keep it as it is changes nothing on the item and logs who kept it, without Undo", async () => {
    const { ctx, db, entry } = await worldWith(CX509_FROM_GMAIL);
    const before = await flightItem(ctx);
    const result = await decideEntry(form(entry.id, "keep"));
    expect(result).toEqual({ kind: "done", outcome: { text: `Kept ${before.title} as it is.`, role: "status" } });
    expect(await flightItem(ctx)).toEqual(before);
    const [row] = await db.select().from(t.importedItems).where(eq(t.importedItems.id, entry.id));
    expect(row.state).toBe("discarded");
    expect(row.resultItemId).toBeNull();
    const { lines } = await listActivityLines(ctx, TRIP_ID, jacob);
    expect(lines.find((l) => l.kind === "kept")).toMatchObject({ kind: "kept", by: "Kenneth", title: before.title, itemId: before.id, canUndo: false });
  });

  it("Discard logs who discarded it, with the imported title", async () => {
    const { ctx, entry } = await worldWith(HEAD_SPA);
    await decideEntry(form(entry.id, "discard"));
    const { lines } = await listActivityLines(ctx, TRIP_ID, jacob);
    expect(lines.find((l) => l.kind === "discarded")).toMatchObject({ kind: "discarded", by: "Kenneth", title: entry.proposed.title, canUndo: false });
  });

  it("a Keep after an Update leaves that Update undoable", async () => {
    const { ctx, entry } = await worldWith(CX509_FROM_GMAIL);
    await decideEntry(form(entry.id, "update", [["use:start", "1"]]));
    await importCalendarEvents(ctx, TRIP_ID, kenny, [events[CX509_FROM_GMAIL]], { source: "google_calendar", label: "again" });
    const [again] = await listInbox(ctx, TRIP_ID, kenny);
    await decideEntry(form(again.id, "keep"));
    const { lines } = await listActivityLines(ctx, TRIP_ID, kenny);
    const updated = present(lines.find((l) => l.kind === "updated"));
    expect(updated.canUndo).toBe(true);
    await undoActivity(ctx, TRIP_ID, kenny, updated.id);
  });

  it("an unchecked change is not applied even when Update is sent", async () => {
    const { ctx, entry } = await worldWith(CX509_FROM_GMAIL);
    const before = await flightItem(ctx);
    await decideEntry(form(entry.id, "update"));
    expect((await flightItem(ctx)).start.at).toBe(before.start.at);
  });

  it("Add as a new item still adds a separate flight", async () => {
    const { ctx, entry } = await worldWith(CX509_FROM_GMAIL);
    await decideEntry(form(entry.id, "add"));
    const flights = (await getTripView(ctx, TRIP_ID, kenny)).items.filter((i) => i.flight?.flightNumber === "CX509");
    expect(flights).toHaveLength(2);
  });
});

describe("edit first", () => {
  it("adds from the edited form, with the type changed, through the activity log, and keeps the import record sealed, without its raw text", async () => {
    const { ctx, db, entry } = await worldWith(HEAD_SPA);
    const travelers = (await getTripView(ctx, TRIP_ID, kenny)).travelers;
    const entries = editFormFor(entry, travelers, { type: "transfer", from: "Shenzhen", to: "Hong Kong", mode: "train", date: "2026-12-06", departs: "10:00", arrives: "11:30" });
    const result = await decideEntry(form(entry.id, "addEdited", entries));
    expect(result.kind).toBe("done");
    const items = (await getTripView(ctx, TRIP_ID, kenny)).items;
    const added = present(items.find((i) => i.type === "transfer" && i.transfer?.fromPlace?.city === "Shenzhen"));
    expect(added.start.zone).toBe("Asia/Shanghai");
    const log = await db.select().from(t.activity).where(eq(t.activity.itemId, added.id));
    expect(log.map((a) => [a.action, a.via])).toEqual([["created", expect.stringMatching(/^import:/)]]);
    const [row] = await db.select().from(t.importedItems).where(eq(t.importedItems.id, entry.id));
    expect(row.state).toBe("approved");
    const settled = openJson(present(row.sealed), importPayloadSchema, "import", entry.id);
    expect(settled.raw).toEqual([]);
    expect(settled.proposed.title).toBe(entry.proposed.title);
    expect(JSON.stringify(settled)).not.toContain("Shenzhen");
    expect(JSON.stringify(row)).not.toContain("Belle Cheveu");
  });

  it("shows the form's own errors and leaves the entry waiting", async () => {
    const { ctx, entry } = await worldWith(HEAD_SPA);
    const travelers = (await getTripView(ctx, TRIP_ID, kenny)).travelers;
    const result = await decideEntry(form(entry.id, "addEdited", editFormFor(entry, travelers, { starts: "soon" })));
    expect(result).toMatchObject({ kind: "edit_failed", errors: { starts: expect.any(String) } });
    expect(await listInbox(ctx, TRIP_ID, kenny)).toHaveLength(1);
  });

  it("updates the matched item from the edited form through the same log", async () => {
    const { ctx, db, entry } = await worldWith(CX509_FROM_GMAIL);
    const before = await flightItem(ctx);
    const travelers = (await getTripView(ctx, TRIP_ID, kenny)).travelers;
    const result = await decideEntry(form(entry.id, "updateEdited", editFormFor(entry, travelers, { departs: "09:05" })));
    expect(result.kind).toBe("done");
    const after = await flightItem(ctx);
    expect(after.start.at).not.toBe(before.start.at);
    expect(after.start.zone).toBe(before.start.zone);
    const log = await db.select().from(t.activity).where(eq(t.activity.itemId, before.id));
    expect(log.map((a) => [a.action, a.via])).toEqual([["updated", expect.stringMatching(/^import:/)]]);
  });

  it("refuses to update an item of another kind and leaves everything alone", async () => {
    const { ctx, entry } = await worldWith(CX509_FROM_GMAIL);
    const before = await flightItem(ctx);
    const travelers = (await getTripView(ctx, TRIP_ID, kenny)).travelers;
    const result = await decideEntry(form(entry.id, "updateEdited", editFormFor(entry, travelers, { type: "plan", title: "Lounge", date: "2026-12-05", starts: "07:00", ends: "08:00", place: "Narita" })));
    expect(result).toMatchObject({ kind: "edit_failed", message: "This is a different kind of item. Add it as a new item instead." });
    expect(await flightItem(ctx)).toEqual(before);
    expect(await listInbox(ctx, TRIP_ID, kenny)).toHaveLength(1);
  });
});

describe("a viewer and a removed member cannot decide entries", () => {
  const intents = ["add", "update", "keep", "discard", "addEdited", "updateEdited"];

  async function jacobAs(role: "viewer" | "removed") {
    const world = await worldWith(CX509_FROM_GMAIL);
    const where = eq(t.memberships.userId, USERS.jacob.id);
    if (role === "viewer") await world.db.update(t.memberships).set({ role: "viewer" }).where(where);
    else await world.db.delete(t.memberships).where(where);
    page.requester = jacob;
    return world;
  }

  it.each(["viewer", "removed"] as const)("a %s is refused every intent and nothing changes", async (role) => {
    const { ctx, db, entry } = await jacobAs(role);
    page.requester = kenny;
    const before = await flightItem(ctx);
    const activityBefore = await db.select().from(t.activity).where(eq(t.activity.tripId, TRIP_ID));
    page.requester = jacob;
    for (const action of intents) {
      await expect(decideEntry(form(entry.id, action, [["use:start", "1"], ["type", "flight"]]))).rejects.toThrow();
    }
    page.requester = kenny;
    expect(await flightItem(ctx)).toEqual(before);
    expect(await db.select().from(t.activity).where(eq(t.activity.tripId, TRIP_ID))).toHaveLength(activityBefore.length);
    const [row] = await db.select().from(t.importedItems).where(eq(t.importedItems.id, entry.id));
    expect(row.state).toBe("pending");
  });
});

describe("a repeat", () => {
  it("is removed by Add all without conflicts and the line says so", async () => {
    const env = await testContext({ withItems: false });
    page.ctx = env.ctx;
    page.requester = kenny;
    await importCalendarEvents(env.ctx, TRIP_ID, kenny, [events[6]], { source: "google_calendar", label: "Jacob's calendar" });
    const [first] = await listInbox(env.ctx, TRIP_ID, kenny);
    await approveEntry(env.ctx, TRIP_ID, first.id, kenny);
    await importCalendarEvents(env.ctx, TRIP_ID, kenny, [events[6]], { source: "google_calendar", label: "Jacob's calendar" });
    const [entry] = await listInbox(env.ctx, TRIP_ID, kenny);
    expect(caseOf(entry)).toBe("repeat");
    expect(entry.clean).toBe(true);
    const items = (await getTripView(env.ctx, TRIP_ID, kenny)).items.length;
    const { addAllClean } = await import("../actions");
    const f = new FormData();
    f.set("tripId", TRIP_ID);
    f.append("entryId", entry.id);
    expect(await addAllClean(f)).toEqual({ text: "1 repeat removed." });
    expect((await getTripView(env.ctx, TRIP_ID, kenny)).items).toHaveLength(items);
    expect(await listInbox(env.ctx, TRIP_ID, kenny)).toEqual([]);
  });
});

describe("the same stay booking from another calendar", () => {
  beforeEach(() => {
    page.ctx = null;
    page.requester = null;
  });

  const copy: CalendarEvent = { calendar: "kenny primary", summary: "Cordis, 555 Shanghai Street (Hong Kong)", eventType: "default", start: { date: "2026-12-10" }, end: { date: "2026-12-14" }, location: "", description: "" };

  it("reads as the same booking, offers to keep the fuller one already on the trip, and leaves the check-out unticked", async () => {
    const env = await testContext();
    page.ctx = env.ctx;
    page.requester = kenny;
    await importCalendarEvents(env.ctx, TRIP_ID, kenny, [copy], { source: "google_calendar", label: "Kenneth's calendar" });
    const [entry] = await listInbox(env.ctx, TRIP_ID, kenny);
    expect(caseOf(present(entry))).toBe("same_booking");
    expect(present(entry).match?.keepIsFuller).toBe(true);
    const lines = changeLines("stay", present(present(entry).match).differences);
    expect(lines.map((l) => [l.label, l.was, l.now, l.used])).toEqual([["Check out", "Dec 13 11:00am", "Dec 14 11:00am", false]]);
    const before = present((await getTripView(env.ctx, TRIP_ID, kenny)).items.find((i) => i.title.startsWith("Cordis")));
    const result = await decideEntry(form(present(entry).id, "keep"));
    expect(result).toEqual({ kind: "done", outcome: { text: `Kept ${before.title} as it is.`, role: "status" } });
    expect(present((await getTripView(env.ctx, TRIP_ID, kenny)).items.find((i) => i.id === before.id))).toEqual(before);
    expect(await listInbox(env.ctx, TRIP_ID, kenny)).toEqual([]);
  });
});
