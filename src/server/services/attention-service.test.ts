import { and, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { present } from "@/testing/present";
import { buildDeadlineLines } from "@/domain/deadlines/deadlines";
import { openDeadlines } from "@/domain/attention/counts";
import { TRIP_ID, USERS } from "@/fixtures/december-trip";
import { AccessDenied } from "@/domain/visibility/project";
import type { Requester } from "@/domain/types";
import { personalView } from "@/domain/people/personal";
import * as t from "../db/schema";
import { jacob, kenny, testContext } from "../testing";
import { loadAttentionCounts, markAttentionSeen } from "./attention-service";
import { dismissCheck, loadChecks } from "./check-service";
import { DeadlineGone, listDeadlines, markDeadlineDone, restoreDeadline } from "./deadline-service";
import { enableViewLink, loadViewLinkTrip, setLinkShowsDeadlines } from "./view-link-service";
import { listActivityLines } from "./activity-service";
import { deleteAccount, deleteTrip } from "./deletion-service";
import { removeMember } from "./sharing-service";
import { getTripView, quickAddItem } from "./trip-service";

type Env = Awaited<ReturnType<typeof testContext>>;

const stranger: Requester = { kind: "member", userId: "00000000-0000-4000-8000-0000000000aa", homeZone: "America/New_York" };
const linkVisitor: Requester = { kind: "link", homeZone: "America/New_York" };

async function counts(env: Env, who: Requester) {
  return present(await loadAttentionCounts(env.ctx, await getTripView(env.ctx, TRIP_ID, who), who));
}

async function openDeadline(env: Env) {
  const view = await getTripView(env.ctx, TRIP_ID, kenny);
  return present(buildDeadlineLines(view, env.ctx.now().getTime()).find((l) => !l.passed && l.warning));
}

async function makeViewer(env: Env, withDeadlines: boolean) {
  await env.db.update(t.memberships).set({ role: "viewer" }).where(and(eq(t.memberships.userId, USERS.jacob.id), eq(t.memberships.tripId, TRIP_ID)));
  await env.db.update(t.trips).set({ viewersSeeDeadlines: withDeadlines }).where(eq(t.trips.id, TRIP_ID));
}

describe("what is new to a person", () => {
  it("starts with everything open as new, and clears once the person has seen the page", async () => {
    const env = await testContext();
    const before = await counts(env, kenny);
    expect(before.fresh).toBe(before.decideSoon + before.later + before.worthALook);
    expect(before.fresh).toBeGreaterThan(0);
    await markAttentionSeen(env.ctx, TRIP_ID, kenny);
    const after = await counts(env, kenny);
    expect(after.fresh).toBe(0);
    expect(after.freshIsUrgent).toBe(false);
    expect([after.decideSoon, after.later, after.worthALook]).toEqual([before.decideSoon, before.later, before.worthALook]);
  });

  it("marks only the requester's own keys, so a second member still has them as new", async () => {
    const env = await testContext();
    await markAttentionSeen(env.ctx, TRIP_ID, kenny);
    expect((await counts(env, kenny)).fresh).toBe(0);
    expect((await counts(env, jacob)).fresh).toBeGreaterThan(0);
    const rows = await env.db.select().from(t.attentionSeen);
    expect(new Set(rows.map((r) => r.userId))).toEqual(new Set([USERS.kenny.id]));
    await markAttentionSeen(env.ctx, TRIP_ID, jacob);
    expect(new Set((await env.db.select().from(t.attentionSeen)).map((r) => r.userId))).toEqual(new Set([USERS.kenny.id, USERS.jacob.id]));
  });

  it("marking twice leaves one row per key", async () => {
    const env = await testContext();
    await markAttentionSeen(env.ctx, TRIP_ID, kenny);
    const once = await env.db.select().from(t.attentionSeen);
    await markAttentionSeen(env.ctx, TRIP_ID, kenny);
    expect(await env.db.select().from(t.attentionSeen)).toHaveLength(once.length);
  });

  it("says how many keys it newly marked, and none on a second visit, so reopening Deadlines does not refresh the page and empty the router cache", async () => {
    const env = await testContext();
    const before = await counts(env, kenny);
    expect(await markAttentionSeen(env.ctx, TRIP_ID, kenny)).toBe(before.fresh);
    expect(await markAttentionSeen(env.ctx, TRIP_ID, kenny)).toBe(0);
  });

  it("stores only opaque keys: ids and anchors, never a title or a sentence", async () => {
    const env = await testContext();
    await markAttentionSeen(env.ctx, TRIP_ID, kenny);
    const rows = await env.db.select().from(t.attentionSeen);
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) expect(row.seenKey).toMatch(/^([0-9a-f]{16}|[0-9a-f-]{36})$/);
  });

  it("a new check brings the count back", async () => {
    const env = await testContext({ withItems: false });
    await quickAddItem(env.ctx, TRIP_ID, kenny, { type: "stay", name: "Hotel A", city: "Tokyo", checkInDate: "2026-12-02", checkOutDate: "2026-12-05" });
    await markAttentionSeen(env.ctx, TRIP_ID, kenny);
    expect((await counts(env, kenny)).fresh).toBe(0);
    await quickAddItem(env.ctx, TRIP_ID, kenny, { type: "stay", name: "Hotel B", city: "Tokyo", checkInDate: "2026-12-03", checkOutDate: "2026-12-06" });
    const after = await counts(env, kenny);
    expect(after.worthALook).toBeGreaterThan(0);
    expect(after.fresh).toBe(after.worthALook);
  });

  it("a dismissed check leaves every count, and never comes back as new", async () => {
    const env = await testContext();
    const view = await getTripView(env.ctx, TRIP_ID, kenny);
    const check = present((await loadChecks(env.ctx, personalView(view).mine, kenny)).open[0]);
    const before = await counts(env, kenny);
    await dismissCheck(env.ctx, TRIP_ID, kenny, check.anchor);
    const after = await counts(env, kenny);
    expect(after.worthALook).toBe(before.worthALook - 1);
    expect(after.fresh).toBe(before.fresh - 1);
    await markAttentionSeen(env.ctx, TRIP_ID, jacob);
    expect((await env.db.select().from(t.attentionSeen).where(eq(t.attentionSeen.seenKey, check.anchor)))).toHaveLength(0);
  });

  it("a deadline marked done leaves every count, and Undo puts it back as it was", async () => {
    const env = await testContext();
    const line = await openDeadline(env);
    const before = await counts(env, jacob);
    await markDeadlineDone(env.ctx, TRIP_ID, kenny, line.id);
    const after = await counts(env, jacob);
    expect(after.decideSoon).toBe(before.decideSoon - 1);
    expect(after.fresh).toBe(before.fresh - 1);
    await restoreDeadline(env.ctx, TRIP_ID, jacob, line.id);
    expect(await counts(env, jacob)).toEqual(before);
  });

  it("a deadline that passes stops counting", async () => {
    const env = await testContext();
    const before = await counts(env, kenny);
    const later = { ...env.ctx, now: () => new Date("2026-12-10T12:00:00-05:00") };
    const view = await getTripView(later, TRIP_ID, kenny);
    const after = present(await loadAttentionCounts(later, view, kenny));
    expect(after.decideSoon + after.later).toBe(0);
    expect(before.decideSoon + before.later).toBeGreaterThan(0);
  });
});

describe("who gets counts, and hidden items never count", () => {
  it("a viewer who may see deadlines gets counts; one who may not gets none and cannot mark", async () => {
    const env = await testContext();
    await makeViewer(env, true);
    expect((await counts(env, jacob)).fresh).toBeGreaterThan(0);
    await markAttentionSeen(env.ctx, TRIP_ID, jacob);
    expect((await counts(env, jacob)).fresh).toBe(0);
    await makeViewer(env, false);
    expect(await loadAttentionCounts(env.ctx, await getTripView(env.ctx, TRIP_ID, jacob), jacob)).toBeNull();
    await expect(markAttentionSeen(env.ctx, TRIP_ID, jacob)).rejects.toThrow(AccessDenied);
  });

  it("link visitors and strangers get nothing and write nothing", async () => {
    const env = await testContext();
    await expect(markAttentionSeen(env.ctx, TRIP_ID, linkVisitor)).rejects.toThrow(AccessDenied);
    await expect(markAttentionSeen(env.ctx, TRIP_ID, stranger)).rejects.toThrow(AccessDenied);
    expect(await env.db.select().from(t.attentionSeen)).toEqual([]);
  });

  it("a hidden item's deadline counts for the person who can see it and nobody else, and is never stored for others", async () => {
    const env = await testContext({ withItems: false });
    await quickAddItem(
      env.ctx,
      TRIP_ID,
      jacob,
      { type: "plan", title: "Surprise dinner", city: "Tokyo", startLocal: "2026-12-04T19:00", endLocal: "2026-12-04T21:00", deadlines: [{ kind: "free_cancellation", local: "2026-11-27T12:00" }] },
      { visibility: "only_me", showAsBusy: false },
    );
    expect((await counts(env, jacob)).decideSoon).toBe(1);
    expect(await counts(env, kenny)).toMatchObject({ decideSoon: 0, later: 0, worthALook: 0, fresh: 0 });
    await markAttentionSeen(env.ctx, TRIP_ID, kenny);
    expect(await env.db.select().from(t.attentionSeen)).toEqual([]);
  });

  it("a hidden item's check counts only for the person who can see the item", async () => {
    const env = await testContext({ withItems: false });
    await quickAddItem(env.ctx, TRIP_ID, kenny, { type: "stay", name: "Hotel A", city: "Tokyo", checkInDate: "2026-12-02", checkOutDate: "2026-12-05" });
    await quickAddItem(env.ctx, TRIP_ID, jacob, { type: "stay", name: "Hotel B", city: "Tokyo", checkInDate: "2026-12-03", checkOutDate: "2026-12-06" }, { visibility: "only_me", showAsBusy: false });
    const mine = await counts(env, jacob);
    const theirs = await counts(env, kenny);
    expect(mine.worthALook).toBeGreaterThan(theirs.worthALook);
    expect(theirs.fresh).toBe(theirs.decideSoon + theirs.later + theirs.worthALook);
  });
});

describe("marking a deadline done", () => {
  it("is for editors only and refuses ids that are not a showing deadline, storing nothing", async () => {
    const env = await testContext();
    const line = await openDeadline(env);
    await makeViewer(env, true);
    for (const who of [jacob, linkVisitor, stranger]) {
      await expect(markDeadlineDone(env.ctx, TRIP_ID, who, line.id)).rejects.toThrow(AccessDenied);
      await expect(restoreDeadline(env.ctx, TRIP_ID, who, line.id)).rejects.toThrow(AccessDenied);
    }
    for (const forged of ["nope", "", "00000000-0000-4000-8000-000000000001"]) {
      await expect(markDeadlineDone(env.ctx, TRIP_ID, kenny, forged)).rejects.toThrow(DeadlineGone);
    }
    expect(await env.db.select().from(t.checkDismissals)).toEqual([]);
  });

  it("refuses a deadline that has passed, and a hidden item's deadline for someone who cannot see it", async () => {
    const env = await testContext({ withItems: false });
    const hidden = await quickAddItem(
      env.ctx,
      TRIP_ID,
      jacob,
      { type: "plan", title: "Surprise dinner", city: "Tokyo", startLocal: "2026-12-04T19:00", endLocal: "2026-12-04T21:00", deadlines: [{ kind: "change", local: "2026-11-27T12:00" }] },
      { visibility: "only_me", showAsBusy: false },
    );
    const id = present(hidden.deadlines[0]).id;
    await expect(markDeadlineDone(env.ctx, TRIP_ID, kenny, id)).rejects.toThrow(DeadlineGone);
    await markDeadlineDone(env.ctx, TRIP_ID, jacob, id);
    const later = { ...env.ctx, now: () => new Date("2026-12-10T12:00:00-05:00") };
    await expect(markDeadlineDone(later, TRIP_ID, jacob, id)).rejects.toThrow(DeadlineGone);
  });

  it("twice is one row and one activity line; Undo twice is harmless", async () => {
    const env = await testContext();
    const line = await openDeadline(env);
    await Promise.all([markDeadlineDone(env.ctx, TRIP_ID, kenny, line.id), markDeadlineDone(env.ctx, TRIP_ID, jacob, line.id)]);
    expect(await env.db.select().from(t.checkDismissals)).toHaveLength(1);
    expect((await env.db.select().from(t.activity)).filter((a) => a.action === "deadline_done")).toHaveLength(1);
    await restoreDeadline(env.ctx, TRIP_ID, kenny, line.id);
    await restoreDeadline(env.ctx, TRIP_ID, kenny, line.id);
    expect(await env.db.select().from(t.checkDismissals)).toEqual([]);
    expect((await env.db.select().from(t.activity)).filter((a) => a.action === "deadline_reopened")).toHaveLength(1);
  });

  it("writes an activity line that does not make the item's last change undoable", async () => {
    const env = await testContext();
    const line = await openDeadline(env);
    const before = (await listActivityLines(env.ctx, TRIP_ID, kenny)).lines;
    await markDeadlineDone(env.ctx, TRIP_ID, kenny, line.id);
    const lines = (await listActivityLines(env.ctx, TRIP_ID, jacob)).lines;
    expect(lines[0]).toMatchObject({ kind: "deadline_done", by: "Kenneth", itemId: line.itemId, canUndo: false });
    expect(lines.filter((l) => l.canUndo).map((l) => l.id)).toEqual(before.filter((l) => l.canUndo).map((l) => l.id));
  });

  it("keeps the activity line from anyone who may not see deadlines", async () => {
    const env = await testContext();
    const line = await openDeadline(env);
    await markDeadlineDone(env.ctx, TRIP_ID, kenny, line.id);
    await makeViewer(env, false);
    expect((await listActivityLines(env.ctx, TRIP_ID, jacob)).lines.map((l) => l.kind)).not.toContain("deadline_done");
  });
});

describe("a deadline marked done is not shown as open anywhere else", () => {
  async function linkView(env: Env) {
    await env.db.delete(t.shareLinks).where(eq(t.shareLinks.tripId, TRIP_ID));
    const { url } = await enableViewLink(env.ctx, TRIP_ID, kenny);
    await setLinkShowsDeadlines(env.ctx, TRIP_ID, kenny, true);
    const token = present(url.split("/v/")[1]);
    return async () => present(await loadViewLinkTrip(env.ctx, token, "UTC"));
  }

  it("drops from the share link's Decisions once marked, and comes back on Undo", async () => {
    const env = await testContext();
    const line = await openDeadline(env);
    const view = await linkView(env);
    const decisionIds = async () => openDeadlines(await listDeadlines(env.ctx, await view())).map((d) => d.id);
    expect(await decisionIds()).toContain(line.id);
    await markDeadlineDone(env.ctx, TRIP_ID, kenny, line.id);
    expect(await decisionIds()).not.toContain(line.id);
    expect((await decisionIds()).length).toBeGreaterThan(0);
    await restoreDeadline(env.ctx, TRIP_ID, kenny, line.id);
    expect(await decisionIds()).toContain(line.id);
  });

  it("lists every deadline the person may see with its done state, and none for someone who may not see deadlines", async () => {
    const env = await testContext();
    const line = await openDeadline(env);
    await markDeadlineDone(env.ctx, TRIP_ID, kenny, line.id);
    const listed = await listDeadlines(env.ctx, await getTripView(env.ctx, TRIP_ID, jacob));
    expect(listed.filter((d) => d.done).map((d) => d.id)).toEqual([line.id]);
    expect(listed.length).toBe(buildDeadlineLines(await getTripView(env.ctx, TRIP_ID, jacob), env.ctx.now().getTime()).length);
    await makeViewer(env, false);
    expect(await listDeadlines(env.ctx, await getTripView(env.ctx, TRIP_ID, jacob))).toEqual([]);
  });
});

describe("deleting what is seen", () => {
  it("removes a removed member's rows, and every row with the trip", async () => {
    const env = await testContext();
    await markAttentionSeen(env.ctx, TRIP_ID, kenny);
    await markAttentionSeen(env.ctx, TRIP_ID, jacob);
    await removeMember(env.ctx, TRIP_ID, kenny, USERS.jacob.id);
    expect(new Set((await env.db.select().from(t.attentionSeen)).map((r) => r.userId))).toEqual(new Set([USERS.kenny.id]));
    await deleteTrip(env.ctx, TRIP_ID, kenny);
    expect(await env.db.select().from(t.attentionSeen)).toEqual([]);
  });

  it("removes the rows of a deleted account and keeps the other member's", async () => {
    const env = await testContext();
    await markAttentionSeen(env.ctx, TRIP_ID, kenny);
    await markAttentionSeen(env.ctx, TRIP_ID, jacob);
    await deleteAccount(env.ctx, USERS.jacob.id, { removeHiddenItemsInSharedTrips: false });
    expect(new Set((await env.db.select().from(t.attentionSeen)).map((r) => r.userId))).toEqual(new Set([USERS.kenny.id]));
  });
});
