import { present } from "@/testing/present";
import { describe, expect, it } from "vitest";
import { fixture, TRAVELERS, TRIP_ID, FIXTURE_TODAY_MS } from "@/fixtures/december-trip";
import { AccessDenied } from "@/domain/visibility/project";
import { runChecks } from "@/domain/checks/checks";
import type { CalendarEvent } from "@/domain/import/calendar-event";
import { toLocal } from "@/domain/time/format";
import { InvalidTransition } from "@/domain/state/machine";
import { eq } from "drizzle-orm";
import * as t from "../db/schema";
import { jacob, kenny, testContext } from "../testing";
import { getTripView, NotFound, quickAddItem, removeItem, updateItem } from "./trip-service";
import { approveAllClean, approveEntry, disagreementFindings, discardEntry, countWaiting, importCalendarEvents, listInbox, mergeEntry, NeedsDecision } from "./inbox-service";
import { dismissCheck, loadChecks, restoreCheck } from "./check-service";
import { personalOf } from "../personal";
import type { Requester } from "@/domain/types";

const calendars = {
  "kenny primary": [TRAVELERS.kenny],
  "kenny primary (from Gmail)": [TRAVELERS.kenny],
  "shared China": [TRAVELERS.kenny, TRAVELERS.jacob],
};
const events: CalendarEvent[] = fixture.calendarEvents;

describe("trip service on a real database", () => {
  it("round trips the fixture: stored instants and zones come back unchanged", async () => {
    const { ctx } = await testContext();
    const view = await getTripView(ctx, TRIP_ID, kenny);
    const nh148 = present(view.items.find((i) => i.flight?.flightNumber === "NH148"));
    expect(toLocal(nh148.end).toFormat("yyyy-MM-dd HH:mm")).toBe("2026-12-15 21:55");
    expect(nh148.end.zone).toBe("America/New_York");
  });

  it("quick add stores the item, logs activity and signals the change", async () => {
    const { ctx, db, changed } = await testContext({ withItems: false });
    const item = await quickAddItem(ctx, TRIP_ID, jacob, {
      type: "plan", title: "Marlowe Tailor", city: "Hong Kong", startLocal: "2026-12-05T17:00", endLocal: "2026-12-05T18:30",
    });
    expect((await getTripView(ctx, TRIP_ID, kenny)).items.map((i) => i.id)).toEqual([item.id]);
    expect((await db.select().from(t.activity)).map((a) => a.action)).toEqual(["created"]);
    expect(changed).toEqual([TRIP_ID]);
  });

  it("only the creator changes who can see an item, and hidden items cannot be edited by others", async () => {
    const { ctx } = await testContext({ withItems: false });
    const secret = await quickAddItem(ctx, TRIP_ID, jacob, { type: "plan", title: "Ring shopping", city: "Hong Kong", startLocal: "2026-12-05T20:00", endLocal: "2026-12-05T21:00" }, { visibility: "only_me" });
    await expect(updateItem(ctx, TRIP_ID, secret.id, kenny, { title: "Found it" })).rejects.toThrow(NotFound);
    await expect(removeItem(ctx, TRIP_ID, secret.id, kenny)).rejects.toThrow(NotFound);
    const shared = await quickAddItem(ctx, TRIP_ID, jacob, { type: "plan", title: "Dinner", city: "Hong Kong", startLocal: "2026-12-05T19:00", endLocal: "2026-12-05T20:00" });
    await expect(updateItem(ctx, TRIP_ID, shared.id, kenny, { visibility: "only_me" })).rejects.toThrow(/Only the person who added this/);
  });
});

describe("review inbox (phase 2 acceptance on a real database)", () => {
  it("importing changes nothing on the trip until someone approves", async () => {
    const { ctx, changed } = await testContext();
    const before = await getTripView(ctx, TRIP_ID, kenny);
    await importCalendarEvents(ctx, TRIP_ID, kenny, events, { source: "google_calendar", label: "Two calendars", calendarTravelers: calendars });
    expect(await getTripView(ctx, TRIP_ID, kenny)).toEqual(before);
    expect(changed).toEqual([]);
  });

  it("into an empty trip: NH147 merged, CX562 waits for a choice, clean items go in with one action", async () => {
    const { ctx } = await testContext({ withItems: false });
    await importCalendarEvents(ctx, TRIP_ID, kenny, events, { source: "google_calendar", label: "Two calendars", calendarTravelers: calendars });
    const inbox = await listInbox(ctx, TRIP_ID, kenny);
    const nh147 = present(inbox.find((e) => e.proposed.title === "NH147"));
    expect(nh147.proposed.private.map((p) => p.seat)).toEqual(["41F", "41D"]);
    const cx562 = present(inbox.find((e) => e.proposed.title === "CX562"));
    await expect(approveEntry(ctx, TRIP_ID, cx562.id, kenny)).rejects.toThrow(NeedsDecision);
    expect((await disagreementFindings(ctx, TRIP_ID, kenny)).map((f) => f.sentence)).toEqual(["Two records for CX562 disagree on departure: 9:00am and 8:50am."]);

    const added = await approveAllClean(ctx, TRIP_ID, kenny);
    expect(added.added).toBeGreaterThan(5);
    await approveEntry(ctx, TRIP_ID, cx562.id, kenny, { choices: { start: 1 } });
    const view = await getTripView(ctx, TRIP_ID, kenny);
    const flight = present(view.items.find((i) => i.flight?.flightNumber === "CX562"));
    expect(toLocal(flight.start).toFormat("HH:mm")).toBe("08:50");
    expect(await disagreementFindings(ctx, TRIP_ID, kenny)).toEqual([]);
  });

  it("the $1,276.45 stay is only a possible match for the Airbnb and is never added in bulk", async () => {
    const { ctx } = await testContext();
    const existing = present((await getTripView(ctx, TRIP_ID, kenny)).items.find((i) => i.title.startsWith("Stay at Total")));
    await removeItem(ctx, TRIP_ID, existing.id, kenny);
    await importCalendarEvents(ctx, TRIP_ID, kenny, events, { source: "google_calendar", label: "Two calendars", calendarTravelers: calendars });
    const total = present((await listInbox(ctx, TRIP_ID, kenny)).find((e) => e.proposed.title.startsWith("Stay at Total")));
    expect(total.match?.strength).toBe("possible");
    expect(total.clean).toBe(false);
    await expect(approveAllClean(ctx, TRIP_ID, kenny)).resolves.toEqual({ added: 0, repeatsRemoved: 1, alreadyDecided: 0, alreadyByYou: 0, needYou: 0, withoutRemovedTraveler: 0 });
  });

  it("merging a re-imported NH147 adds Jacob's seat without touching Kenny's", async () => {
    const { ctx } = await testContext();
    const view = await getTripView(ctx, TRIP_ID, kenny);
    const nh147 = present(view.items.find((i) => i.flight?.flightNumber === "NH147"));
    await updateItem(ctx, TRIP_ID, nh147.id, kenny, { travelerIds: [TRAVELERS.kenny] });
    await importCalendarEvents(ctx, TRIP_ID, jacob, [events[1]], { source: "google_calendar", label: "Jacob", travelerIds: [TRAVELERS.jacob] });
    const entry = (await listInbox(ctx, TRIP_ID, kenny))[0];
    expect(entry.match).toMatchObject({ itemId: nh147.id, strength: "strong", differences: [] });
    await mergeEntry(ctx, TRIP_ID, entry.id, kenny);
    const after = present((await getTripView(ctx, TRIP_ID, kenny)).items.find((i) => i.id === nh147.id));
    expect(after.travelerIds).toEqual([TRAVELERS.kenny, TRAVELERS.jacob]);
    expect(after.private.map((p) => [p.travelerId, p.seat])).toEqual([
      [TRAVELERS.kenny, "41F"],
      [TRAVELERS.jacob, "41D"],
    ]);
  });

  it("a re-import that adds a traveler and seat is not a repeat, so Add all leaves it for a decision", async () => {
    const { ctx } = await testContext();
    const view = await getTripView(ctx, TRIP_ID, kenny);
    const nh147 = present(view.items.find((i) => i.flight?.flightNumber === "NH147"));
    await updateItem(ctx, TRIP_ID, nh147.id, kenny, { travelerIds: [TRAVELERS.kenny] });
    await importCalendarEvents(ctx, TRIP_ID, jacob, [events[1]], { source: "google_calendar", label: "Jacob", travelerIds: [TRAVELERS.jacob] });
    const [entry] = await listInbox(ctx, TRIP_ID, kenny);
    expect(entry.repeat).toBe(false);
    expect(entry.clean).toBe(false);
    await expect(approveAllClean(ctx, TRIP_ID, kenny)).resolves.toMatchObject({ added: 0, repeatsRemoved: 0 });
    expect((await listInbox(ctx, TRIP_ID, kenny)).map((e) => e.id)).toEqual([entry.id]);
  });

  it("merging a conflicting time needs an explicit keep, then applies it", async () => {
    const { ctx } = await testContext();
    await importCalendarEvents(ctx, TRIP_ID, kenny, [events[4]], { source: "google_calendar", label: "Gmail", travelerIds: [TRAVELERS.kenny] });
    const entry = (await listInbox(ctx, TRIP_ID, kenny))[0];
    expect(entry.match?.differences.map((d) => d.values)).toEqual([["8:50am", "9:00am"]]);
    await expect(mergeEntry(ctx, TRIP_ID, entry.id, kenny)).rejects.toThrow(NeedsDecision);
    await mergeEntry(ctx, TRIP_ID, entry.id, kenny, { keep: { start: 0 } });
    const flight = present((await getTripView(ctx, TRIP_ID, kenny)).items.find((i) => i.flight?.flightNumber === "CX562"));
    expect(toLocal(flight.start).toFormat("HH:mm")).toBe("08:50");
  });

  it("discarded entries leave the inbox and viewers cannot see the inbox at all", async () => {
    const { ctx, db } = await testContext();
    await importCalendarEvents(ctx, TRIP_ID, kenny, [events[0]], { source: "ics", label: "file" });
    const [entry] = await listInbox(ctx, TRIP_ID, kenny);
    await discardEntry(ctx, TRIP_ID, entry.id, kenny);
    expect(await listInbox(ctx, TRIP_ID, kenny)).toEqual([]);
    await db.update(t.memberships).set({ role: "viewer" }).where((await import("drizzle-orm")).eq(t.memberships.userId, jacob.kind === "member" ? jacob.userId : ""));
    await expect(listInbox(ctx, TRIP_ID, jacob)).rejects.toThrow(AccessDenied);
    expect(await disagreementFindings(ctx, TRIP_ID, jacob)).toEqual([]);
  });
});

describe("the waiting count", () => {
  it("counts pending entries without opening them, and only for editors", async () => {
    const { ctx, db } = await testContext();
    expect(await countWaiting(ctx, TRIP_ID, kenny)).toBe(0);
    await importCalendarEvents(ctx, TRIP_ID, kenny, [events[0], events[1]], { source: "ics", label: "file" });
    const waiting = (await listInbox(ctx, TRIP_ID, kenny)).length;
    expect(waiting).toBeGreaterThan(0);
    await db.update(t.importedItems).set({ sealed: "not sealed data" });
    await expect(listInbox(ctx, TRIP_ID, kenny)).rejects.toThrow();
    expect(await countWaiting(ctx, TRIP_ID, kenny)).toBe(waiting);
    await db.update(t.memberships).set({ role: "viewer" }).where(eq(t.memberships.userId, jacob.kind === "member" ? jacob.userId : ""));
    await expect(countWaiting(ctx, TRIP_ID, jacob)).rejects.toThrow(AccessDenied);
  });
});

describe("inbox entry transitions come from the state table", () => {
  type Decide = (ctx: Awaited<ReturnType<typeof testContext>>["ctx"], entryId: string) => Promise<unknown>;
  const decisions: Record<"add" | "merge" | "discard", Decide> = {
    add: (ctx, id) => approveEntry(ctx, TRIP_ID, id, kenny),
    merge: (ctx, id) => mergeEntry(ctx, TRIP_ID, id, kenny),
    discard: (ctx, id) => discardEntry(ctx, TRIP_ID, id, kenny),
  };

  async function entryDecided(final: "approved" | "merged" | "discarded") {
    const env = await testContext({ withItems: false });
    const { ctx } = env;
    await importCalendarEvents(ctx, TRIP_ID, kenny, [events[2]], { source: "ics", label: "file" });
    const [first] = await listInbox(ctx, TRIP_ID, kenny);
    if (final === "discarded") {
      await discardEntry(ctx, TRIP_ID, first.id, kenny);
      return { ...env, entryId: first.id };
    }
    await approveEntry(ctx, TRIP_ID, first.id, kenny);
    if (final === "approved") return { ...env, entryId: first.id };
    await importCalendarEvents(ctx, TRIP_ID, kenny, [events[2]], { source: "ics", label: "again" });
    const [again] = await listInbox(ctx, TRIP_ID, kenny);
    await mergeEntry(ctx, TRIP_ID, again.id, kenny);
    return { ...env, entryId: again.id };
  }

  it.each(["approved", "merged", "discarded"] as const)("a %s entry rejects add, merge and discard, and nothing is written", async (final) => {
    const { ctx, db, entryId } = await entryDecided(final);
    const itemsBefore = (await getTripView(ctx, TRIP_ID, kenny)).items;
    const activityBefore = await db.select().from(t.activity);
    const [stored] = await db.select().from(t.importedItems).where(eq(t.importedItems.id, entryId));
    expect(stored.state).toBe(final);
    for (const decide of Object.values(decisions)) {
      await expect(decide(ctx, entryId)).rejects.toThrow(InvalidTransition);
    }
    expect((await getTripView(ctx, TRIP_ID, kenny)).items).toEqual(itemsBefore);
    expect(await db.select().from(t.activity)).toEqual(activityBefore);
    expect(await db.select().from(t.importedItems).where(eq(t.importedItems.id, entryId))).toEqual([stored]);
  });

  it("a viewer deciding an already decided entry is denied, and never learns its state", async () => {
    const { ctx, db, entryId } = await entryDecided("approved");
    await db.update(t.memberships).set({ role: "viewer" }).where(eq(t.memberships.userId, jacob.kind === "member" ? jacob.userId : ""));
    for (const decide of [approveEntry, mergeEntry, discardEntry]) {
      await expect(decide(ctx, TRIP_ID, entryId, jacob)).rejects.toThrow(AccessDenied);
    }
  });

  it("the rejection names the state and the event", async () => {
    const { ctx, entryId } = await entryDecided("approved");
    await expect(approveEntry(ctx, TRIP_ID, entryId, jacob)).rejects.toThrow("inbox-entry: no transition from Approved on add.");
    await expect(discardEntry(ctx, TRIP_ID, entryId, kenny)).rejects.toThrow("inbox-entry: no transition from Approved on discard.");
  });

  it("deciding at the same moment lets one decision win and rejects the other", async () => {
    const { ctx } = await testContext({ withItems: false });
    await importCalendarEvents(ctx, TRIP_ID, kenny, [events[2]], { source: "ics", label: "file" });
    const [entry] = await listInbox(ctx, TRIP_ID, kenny);
    const results = await Promise.allSettled([approveEntry(ctx, TRIP_ID, entry.id, kenny), discardEntry(ctx, TRIP_ID, entry.id, kenny)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const lost = results.find((r) => r.status === "rejected");
    expect(lost?.status === "rejected" && lost.reason).toBeInstanceOf(InvalidTransition);
  });

  it("an entry that does not exist, or belongs to another trip, is not found rather than a transition error", async () => {
    const { ctx } = await testContext({ withItems: false });
    await expect(approveEntry(ctx, TRIP_ID, "00000000-0000-4000-8000-000000000000", kenny)).rejects.toThrow(NotFound);
    await expect(discardEntry(ctx, TRIP_ID, "00000000-0000-4000-8000-000000000000", kenny)).rejects.toThrow(NotFound);
  });

  it("a pending entry that needs a choice stays pending after a refused add", async () => {
    const { ctx, db } = await testContext();
    await importCalendarEvents(ctx, TRIP_ID, kenny, [events[4]], { source: "google_calendar", label: "Gmail", travelerIds: [TRAVELERS.kenny] });
    const [entry] = await listInbox(ctx, TRIP_ID, kenny);
    await expect(mergeEntry(ctx, TRIP_ID, entry.id, kenny)).rejects.toThrow(NeedsDecision);
    const [stored] = await db.select().from(t.importedItems).where(eq(t.importedItems.id, entry.id));
    expect(stored.state).toBe("pending");
    expect(stored.decidedBy).toBeNull();
  });

  it("approve all skips an entry someone else decided while it ran and counts only what it added", async () => {
    const { ctx } = await testContext({ withItems: false });
    await importCalendarEvents(ctx, TRIP_ID, kenny, [events[2], events[6], events[8]], { source: "ics", label: "file" });
    const clean = (await listInbox(ctx, TRIP_ID, kenny)).filter((e) => e.clean);
    expect(clean).toHaveLength(3);
    let raced = false;
    const racing = {
      ...ctx,
      onTripChanged: async () => {
        if (raced) return;
        raced = true;
        await discardEntry(ctx, TRIP_ID, clean[1].id, jacob);
      },
    };
    await expect(approveAllClean(racing, TRIP_ID, kenny)).resolves.toEqual({ added: 2, repeatsRemoved: 0, alreadyDecided: 1, alreadyByYou: 0, needYou: 0, withoutRemovedTraveler: 0 });
    expect(await listInbox(ctx, TRIP_ID, kenny)).toEqual([]);
  });
});

describe("checks with the inbox", () => {
  it("records that disagree show up in checks until resolved", async () => {
    const { ctx } = await testContext();
    await importCalendarEvents(ctx, TRIP_ID, kenny, [events[4]], { source: "google_calendar", label: "Gmail", travelerIds: [TRAVELERS.kenny] });
    const view = await getTripView(ctx, TRIP_ID, kenny);
    const sentences = runChecks(view, { nowMs: FIXTURE_TODAY_MS, extra: await disagreementFindings(ctx, TRIP_ID, kenny) }).map((f) => f.sentence);
    expect(sentences).toContain("Two records for CX562 disagree on departure: 8:50am and 9:00am.");
  });

  it("Decide later hides a records disagree check for the trip while the entry still waits, and Show again brings it back (WP-60)", async () => {
    const { ctx } = await testContext();
    await importCalendarEvents(ctx, TRIP_ID, kenny, [events[4]], { source: "google_calendar", label: "Gmail", travelerIds: [TRAVELERS.kenny] });
    const checksOf = async (who: Requester) => loadChecks(ctx, personalOf(await getTripView(ctx, TRIP_ID, who)).mine, who);
    const disagree = present((await checksOf(kenny)).open.find((f) => f.kind === "records_disagree"));
    expect(disagree.actions.dismissLabel).toBe("Decide later");

    await dismissCheck(ctx, TRIP_ID, kenny, disagree.anchor);
    const after = await checksOf(kenny);
    expect(after.open.map((f) => f.anchor)).not.toContain(disagree.anchor);
    expect(after.dismissed).toEqual([expect.objectContaining({ anchor: disagree.anchor, sentence: disagree.sentence, by: "You", mine: true })]);
    expect(await listInbox(ctx, TRIP_ID, kenny)).toHaveLength(1);

    await restoreCheck(ctx, TRIP_ID, kenny, disagree.anchor);
    const back = await checksOf(kenny);
    expect(back.open.map((f) => f.anchor)).toContain(disagree.anchor);
    expect(back.dismissed).toEqual([]);
  });
});

describe("seeding", () => {
  it("adds every demo trip once and skips them on a second run", async () => {
    const { createPgliteDb } = await import("../db/client");
    const { seedEverything } = await import("../seed");
    const db = await createPgliteDb();
    const first = await seedEverything(db);
    expect(first.created).toEqual(["Asia, December 2026", "Lisbon, someday", "Chicago weekend", "Tokyo and Kyoto with friends", "London and Edinburgh"]);
    const second = await seedEverything(db);
    expect(second.created).toEqual([]);
    expect(second.skipped).toHaveLength(5);
  });
});
