import { and, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { TRIP_ID, USERS } from "@/fixtures/december-trip";
import { fromLocal } from "@/domain/time/format";
import { AccessDenied } from "@/domain/visibility/project";
import type { Requester } from "@/domain/types";
import { present } from "@/testing/present";
import * as t from "../db/schema";
import { jacob, kenny, testContext } from "../testing";
import { personalOf } from "../personal";
import { dismissCheck, loadChecks, restoreCheck } from "./check-service";
import { deleteAccount, deleteTrip } from "./deletion-service";
import { buildTripGrid } from "@/domain/timeline/trip-grid";
import { dismissFlag, FlagGone, listHiddenFlags, loadSleepPlan, loadVisitorSleepPlan, restoreFlag } from "./flag-service";
import { flagAnchor } from "./flag-store";
import { saveTipPreferences } from "./preference-service";
import { removeMember } from "./sharing-service";
import { loadTipsForPage } from "./smarts-service";
import { getTripView, quickAddItem, removeItem, updateItem } from "./trip-service";

const VIEWER = { id: "00000000-0000-4000-8100-000000000c02", name: "Mom Fenwick" };
const viewer: Requester = { kind: "member", userId: VIEWER.id, homeZone: "America/New_York" };
const linkVisitor: Requester = { kind: "link", homeZone: "UTC" };
const KIKYO_ASAKUSA_FIRST = "00000000-0000-4000-8400-000000000002";
const KIKYO_ASAKUSA_LAST = "00000000-0000-4000-8400-000000000012";
const BAGS = "2 hours between check-out and leaving. Store your bags?";

type World = Awaited<ReturnType<typeof setup>>;

async function setup() {
  const world = await testContext();
  await world.db.insert(t.users).values({ id: VIEWER.id, name: VIEWER.name, email: "mom@example.com" });
  await world.db.insert(t.memberships).values({ tripId: TRIP_ID, userId: VIEWER.id, role: "viewer" });
  await world.db.update(t.items).set({ endAt: new Date(fromLocal("2026-12-15T17:00", "Asia/Tokyo").at) }).where(eq(t.items.id, KIKYO_ASAKUSA_LAST));
  return world;
}

const viewOf = (world: World, who: Requester) => getTripView(world.ctx, TRIP_ID, who);

async function tipsOf(world: World, who: Requester) {
  return (await loadTipsForPage(world.ctx, await viewOf(world, who), who)).tips;
}

async function bagsTip(world: World, who: Requester) {
  return present((await tipsOf(world, who)).find((tip) => tip.line === BAGS));
}

async function sleepWarnings(world: World, who: Requester) {
  const plan = await loadSleepPlan(world.ctx, await viewOf(world, who), who);
  return [...plan.stretches.flatMap((s) => s.warnings), ...(plan.summary?.hints ?? [])];
}

async function rows(world: World) {
  return world.db.select().from(t.flagDismissals);
}

describe("dismissing a tip", () => {
  it("hides the Dec 15 Store your bags? tip for Jacob only, and Kenny still has it", async () => {
    const world = await setup();
    const tip = await bagsTip(world, jacob);
    await dismissFlag(world.ctx, await viewOf(world, jacob), jacob, tip.anchor);
    expect((await tipsOf(world, jacob)).map((x) => x.line)).not.toContain(BAGS);
    expect((await tipsOf(world, kenny)).map((x) => x.line)).toContain(BAGS);
    expect(await rows(world)).toEqual([{ tripId: TRIP_ID, userId: USERS.jacob.id, flagAnchor: tip.anchor, dismissedAt: expect.any(Date) }]);
  });

  it("Undo shows it again, and dismissing or undoing twice is harmless", async () => {
    const world = await setup();
    const tip = await bagsTip(world, kenny);
    const view = await viewOf(world, kenny);
    await dismissFlag(world.ctx, view, kenny, tip.anchor);
    await dismissFlag(world.ctx, view, kenny, tip.anchor);
    expect(await rows(world)).toHaveLength(1);
    await restoreFlag(world.ctx, view, kenny, tip.anchor);
    await restoreFlag(world.ctx, view, kenny, tip.anchor);
    expect((await tipsOf(world, kenny)).map((x) => x.line)).toContain(BAGS);
    expect(await rows(world)).toEqual([]);
  });

  it("comes back when the stay's check-out time changes, because its key holds the stay's version", async () => {
    const world = await setup();
    const tip = await bagsTip(world, kenny);
    await dismissFlag(world.ctx, await viewOf(world, kenny), kenny, tip.anchor);
    expect((await tipsOf(world, kenny)).map((x) => x.line)).not.toContain(BAGS);
    const stay = present((await viewOf(world, kenny)).items.find((i) => i.id === tip.itemId));
    await updateItem(world.ctx, TRIP_ID, stay.id, kenny, { end: fromLocal(`${stay.end.at.slice(0, 10)}T17:30`, stay.end.zone) });
    const back = present((await tipsOf(world, kenny)).find((x) => x.kind === "bags" && x.row === "check_out" && x.itemId === stay.id));
    expect(back.anchor).not.toBe(tip.anchor);
    expect(back.line).toBe("2 hours between check-out and leaving. Store your bags?");
  });

  it("stores only an opaque anchor: no ids, times or words", async () => {
    const world = await setup();
    const tip = await bagsTip(world, kenny);
    await dismissFlag(world.ctx, await viewOf(world, kenny), kenny, tip.anchor);
    const [row] = await rows(world);
    expect(row.flagAnchor).toMatch(/^[0-9a-f]{16}$/);
    for (const part of tip.key.split("|")) expect(row.flagAnchor).not.toContain(part);
  });
});

describe("who may dismiss what", () => {
  it("refuses an anchor that is not one of the person's own flags, and stores nothing", async () => {
    const world = await setup();
    const tip = await bagsTip(world, kenny);
    await saveTipPreferences(world.ctx, USERS.jacob.id, { tipsOn: false, kindsOff: [] });
    const jacobView = await viewOf(world, jacob);
    await expect(dismissFlag(world.ctx, jacobView, jacob, tip.anchor)).rejects.toBeInstanceOf(FlagGone);
    await expect(dismissFlag(world.ctx, jacobView, jacob, "0000000000000000")).rejects.toBeInstanceOf(FlagGone);
    await expect(dismissFlag(world.ctx, jacobView, jacob, flagAnchor("00000000-0000-4000-8300-000000000002", tip.key))).rejects.toBeInstanceOf(FlagGone);
    await expect(dismissFlag(world.ctx, jacobView, jacob, "not an anchor")).rejects.toBeInstanceOf(FlagGone);
    await expect(dismissFlag(world.ctx, await viewOf(world, viewer), viewer, tip.anchor)).rejects.toBeInstanceOf(FlagGone);
    await expect(dismissFlag(world.ctx, await viewOf(world, linkVisitor), linkVisitor, tip.anchor)).rejects.toBeInstanceOf(AccessDenied);
    expect(await rows(world)).toEqual([]);
  });

  it("Undo only ever removes the person's own row, so nobody can bring back someone else's tip", async () => {
    const world = await setup();
    const tip = await bagsTip(world, kenny);
    await dismissFlag(world.ctx, await viewOf(world, kenny), kenny, tip.anchor);
    await restoreFlag(world.ctx, await viewOf(world, jacob), jacob, tip.anchor);
    await expect(restoreFlag(world.ctx, await viewOf(world, linkVisitor), linkVisitor, tip.anchor)).rejects.toBeInstanceOf(AccessDenied);
    expect(await rows(world)).toHaveLength(1);
    expect((await tipsOf(world, kenny)).map((x) => x.line)).not.toContain(BAGS);
  });
});

describe("I have somewhere on a Nowhere booked night", () => {
  async function nowhere(world: World) {
    const view = await viewOf(world, kenny);
    return (await loadChecks(world.ctx, personalOf(view).mine, kenny)).everyFinding.filter((f) => f.kind === "nowhere_to_sleep");
  }

  async function planOf(world: World) {
    return loadSleepPlan(world.ctx, await viewOf(world, kenny), kenny);
  }

  it("takes each dismissed night out of the panel, and with every night dismissed the panel goes; Show again brings it back", async () => {
    const world = await setup();
    await removeItem(world.ctx, TRIP_ID, KIKYO_ASAKUSA_FIRST, kenny);
    const before = await planOf(world);
    const open = await nowhere(world);
    expect(open.length).toBeGreaterThan(1);
    expect(present(before.summary).nights).toBe(open.length);

    await dismissCheck(world.ctx, TRIP_ID, kenny, open[0].anchor);
    const one = await planOf(world);
    expect(present(one.summary).nights).toBe(open.length - 1);
    expect(one.stretches.flatMap((s) => s.nights)).toHaveLength(open.length - 1);

    for (const f of open.slice(1)) await dismissCheck(world.ctx, TRIP_ID, kenny, f.anchor);
    const none = await planOf(world);
    expect(none.summary).toBeNull();
    expect(none.stretches).toEqual([]);
    expect(none.planeNights).toEqual(before.planeNights);

    for (const f of open) await restoreCheck(world.ctx, TRIP_ID, kenny, f.anchor);
    expect(await planOf(world)).toEqual(before);
  });

  it("reaches the view link grid too: with every night answered a visitor's grid has no bed to find", async () => {
    const world = await setup();
    await removeItem(world.ctx, TRIP_ID, KIKYO_ASAKUSA_FIRST, kenny);
    const visitorView = await viewOf(world, linkVisitor);
    const beds = async () => present(buildTripGrid(visitorView, world.ctx.now().getTime(), await loadVisitorSleepPlan(world.ctx, visitorView))).nights.filter((n) => n === "bed");
    expect((await beds()).length).toBeGreaterThan(0);
    for (const f of await nowhere(world)) await dismissCheck(world.ctx, TRIP_ID, kenny, f.anchor);
    expect(await beds()).toEqual([]);
  });

  it("keys each night on the visitor's own view, so an answer that depends on a stay hidden from them changes nothing they see", async () => {
    const world = await setup();
    await removeItem(world.ctx, TRIP_ID, KIKYO_ASAKUSA_FIRST, kenny);
    const visitorView = await viewOf(world, linkVisitor);
    const before = await loadVisitorSleepPlan(world.ctx, visitorView);
    const kennyBefore = await planOf(world);
    await quickAddItem(world.ctx, TRIP_ID, jacob, { type: "stay", name: "Quiet room", city: "Tokyo", checkInDate: "2026-12-03", checkOutDate: "2026-12-04" }, { visibility: "only_me" });
    const jacobView = await viewOf(world, jacob);
    const jacobs = (await loadChecks(world.ctx, personalOf(jacobView).mine, jacob)).everyFinding.filter((f) => f.kind === "nowhere_to_sleep");
    expect(jacobs.length).toBeGreaterThan(0);
    for (const f of jacobs) await dismissCheck(world.ctx, TRIP_ID, jacob, f.anchor);
    expect(await loadVisitorSleepPlan(world.ctx, await viewOf(world, linkVisitor))).toEqual(before);
    expect(await planOf(world)).toEqual(kennyBefore);
  });

  it("is the trip's answer, so a viewer's panel follows it too", async () => {
    const world = await setup();
    await removeItem(world.ctx, TRIP_ID, KIKYO_ASAKUSA_FIRST, kenny);
    expect((await loadSleepPlan(world.ctx, await viewOf(world, viewer), viewer)).summary).not.toBeNull();
    for (const f of await nowhere(world)) await dismissCheck(world.ctx, TRIP_ID, kenny, f.anchor);
    expect((await loadSleepPlan(world.ctx, await viewOf(world, viewer), viewer)).summary).toBeNull();
  });
});

describe("dismissing a sleep warning", () => {
  it("a viewer hides their own warning; the editors keep theirs", async () => {
    const world = await setup();
    await removeItem(world.ctx, TRIP_ID, KIKYO_ASAKUSA_FIRST, kenny);
    const mine = await sleepWarnings(world, viewer);
    const early = present(mine.find((w) => w.kind === "arrive_early"));
    await dismissFlag(world.ctx, await viewOf(world, viewer), viewer, flagAnchor(TRIP_ID, early.key));
    expect((await sleepWarnings(world, viewer)).map((w) => w.kind)).not.toContain("arrive_early");
    expect((await sleepWarnings(world, kenny)).map((w) => w.kind)).toContain("arrive_early");
    const hidden = await listHiddenFlags(world.ctx, await viewOf(world, viewer), viewer);
    expect(hidden).toEqual([{ anchor: flagAnchor(TRIP_ID, early.key), line: early.text, hidden: "Hidden for you." }]);
  });

  it("the hint about a night on the plane dismisses the same way", async () => {
    const world = await setup();
    await removeItem(world.ctx, TRIP_ID, KIKYO_ASAKUSA_FIRST, kenny);
    const plane = present((await sleepWarnings(world, kenny)).find((w) => w.kind === "on_plane"));
    await dismissFlag(world.ctx, await viewOf(world, kenny), kenny, flagAnchor(TRIP_ID, plane.key));
    expect((await sleepWarnings(world, kenny)).map((w) => w.kind)).not.toContain("on_plane");
    await restoreFlag(world.ctx, await viewOf(world, kenny), kenny, flagAnchor(TRIP_ID, plane.key));
    expect((await sleepWarnings(world, kenny)).map((w) => w.kind)).toContain("on_plane");
  });
});

describe("the Hidden group", () => {
  it("lists the person's own hidden tips with their line, and nobody else's", async () => {
    const world = await setup();
    const tip = await bagsTip(world, kenny);
    await dismissFlag(world.ctx, await viewOf(world, kenny), kenny, tip.anchor);
    expect(await listHiddenFlags(world.ctx, await viewOf(world, kenny), kenny)).toEqual([{ anchor: tip.anchor, line: BAGS, hidden: "Hidden for you." }]);
    expect(await listHiddenFlags(world.ctx, await viewOf(world, jacob), jacob)).toEqual([]);
    expect(await listHiddenFlags(world.ctx, await viewOf(world, linkVisitor), linkVisitor)).toEqual([]);
  });

  it("never lists a flag about an item the person can no longer see", async () => {
    const world = await setup();
    const tip = await bagsTip(world, jacob);
    await dismissFlag(world.ctx, await viewOf(world, jacob), jacob, tip.anchor);
    expect(await listHiddenFlags(world.ctx, await viewOf(world, jacob), jacob)).toHaveLength(1);
    await updateItem(world.ctx, TRIP_ID, tip.itemId, kenny, { visibility: "only_me" });
    const listed = await listHiddenFlags(world.ctx, await viewOf(world, jacob), jacob);
    expect(listed).toEqual([]);
    expect(JSON.stringify(listed)).not.toContain("Store your bags");
  });

  it("drops a dismissal once its facts change, because the old anchor no longer matches anything", async () => {
    const world = await setup();
    const tip = await bagsTip(world, kenny);
    await dismissFlag(world.ctx, await viewOf(world, kenny), kenny, tip.anchor);
    const stay = present((await viewOf(world, kenny)).items.find((i) => i.id === tip.itemId));
    await updateItem(world.ctx, TRIP_ID, stay.id, kenny, { end: fromLocal(`${stay.end.at.slice(0, 10)}T17:30`, stay.end.zone) });
    expect(await listHiddenFlags(world.ctx, await viewOf(world, kenny), kenny)).toEqual([]);
  });
});

describe("deleting what was dismissed", () => {
  async function dismissedByBoth(world: World) {
    await dismissFlag(world.ctx, await viewOf(world, kenny), kenny, (await bagsTip(world, kenny)).anchor);
    await dismissFlag(world.ctx, await viewOf(world, jacob), jacob, (await bagsTip(world, jacob)).anchor);
  }

  it("deleting the trip removes every row", async () => {
    const world = await setup();
    await dismissedByBoth(world);
    await deleteTrip(world.ctx, TRIP_ID, kenny);
    expect(await rows(world)).toEqual([]);
  });

  it("removing a member removes their rows and keeps the others'", async () => {
    const world = await setup();
    await dismissedByBoth(world);
    await removeMember(world.ctx, TRIP_ID, kenny, USERS.jacob.id);
    expect((await rows(world)).map((r) => r.userId)).toEqual([USERS.kenny.id]);
  });

  it("deleting an account removes that person's rows on trips that stay, and keeps the others'", async () => {
    const world = await setup();
    await dismissedByBoth(world);
    const outcome = await deleteAccount(world.ctx, USERS.jacob.id, { removeHiddenItemsInSharedTrips: false });
    expect(outcome.blockedBy).toEqual([]);
    expect((await rows(world)).map((r) => r.userId)).toEqual([USERS.kenny.id]);
    expect(await world.db.select().from(t.flagDismissals).where(and(eq(t.flagDismissals.tripId, TRIP_ID), eq(t.flagDismissals.userId, USERS.jacob.id)))).toEqual([]);
  });
});
