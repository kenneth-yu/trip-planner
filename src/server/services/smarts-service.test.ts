import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { TRIP_ID, USERS } from "@/fixtures/december-trip";
import { smartTips } from "@/domain/smarts/tips";
import { fromLocal } from "@/domain/time/format";
import type { Requester } from "@/domain/types";
import { present } from "@/testing/present";
import { tick } from "@/testing/clock";
import * as t from "../db/schema";
import { jacob, kenny, testContext } from "../testing";
import { CheckGone, dismissCheck, loadChecks } from "./check-service";
import { saveTipPreferences } from "./preference-service";
import { acknowledgeTipsIntro, applyCheckFix, loadTipsForPage, tipAnchor } from "./smarts-service";
import { undoActivity } from "./activity-service";
import { getTripView, updateItem } from "./trip-service";

const VIEWER = { id: "00000000-0000-4000-8100-000000000c01", name: "Mom Feldman" };
const viewer: Requester = { kind: "member", userId: VIEWER.id, homeZone: "America/New_York" };
const linkVisitor: Requester = { kind: "link", homeZone: "UTC" };

async function setup() {
  const world = await testContext();
  await world.db.insert(t.users).values({ id: VIEWER.id, name: VIEWER.name, email: "mom@example.com" });
  await world.db.insert(t.memberships).values({ tripId: TRIP_ID, userId: VIEWER.id, role: "viewer" });
  return world;
}

async function slipDinner(world: Awaited<ReturnType<typeof setup>>) {
  const view = await getTripView(world.ctx, TRIP_ID, kenny);
  const plan = present(view.items.find((i) => i.title === "Jantzen Tailor"));
  const length = Date.parse(plan.end.at) - Date.parse(plan.start.at);
  const start = fromLocal("2026-12-09T06:30", "Asia/Hong_Kong");
  await updateItem(world.ctx, TRIP_ID, plan.id, kenny, {
    title: "Dinner at Jantzen",
    start,
    end: { at: new Date(Date.parse(start.at) + length).toISOString(), zone: "Asia/Hong_Kong" },
  });
  return plan.id;
}

describe("tips on the trip page", () => {
  it("are the domain tips for an editor, each with an anchor", async () => {
    const world = await setup();
    const view = await getTripView(world.ctx, TRIP_ID, kenny);
    const shown = await loadTipsForPage(world.ctx, view, kenny);
    expect(shown.tips.map((x) => x.key)).toEqual(smartTips(view).map((x) => x.key));
    for (const tip of shown.tips) expect(tip.anchor).toBe(tipAnchor(TRIP_ID, tip.key));
  });

  it("never reach viewers or link visitors", async () => {
    const world = await setup();
    const asViewer = await getTripView(world.ctx, TRIP_ID, viewer);
    expect(await loadTipsForPage(world.ctx, asViewer, viewer)).toEqual({ tips: [], showIntro: false });
    const asLink = await getTripView(world.ctx, TRIP_ID, linkVisitor);
    expect(await loadTipsForPage(world.ctx, asLink, linkVisitor)).toEqual({ tips: [], showIntro: false });
  });

  it("go away with the switch and by kind, but stay for the other editor", async () => {
    const world = await setup();
    const view = await getTripView(world.ctx, TRIP_ID, kenny);
    const all = smartTips(view);
    await saveTipPreferences(world.ctx, USERS.kenny.id, { tipsOn: true, kindsOff: ["bags"] });
    expect((await loadTipsForPage(world.ctx, view, kenny)).tips.map((x) => x.kind)).toEqual(all.filter((x) => x.kind !== "bags").map((x) => x.kind));
    await saveTipPreferences(world.ctx, USERS.kenny.id, { tipsOn: false, kindsOff: [] });
    expect((await loadTipsForPage(world.ctx, view, kenny)).tips).toEqual([]);
    const jacobView = await getTripView(world.ctx, TRIP_ID, jacob);
    expect((await loadTipsForPage(world.ctx, jacobView, jacob)).tips).toHaveLength(smartTips(jacobView).length);
  });

  it("show the intro until it is acknowledged", async () => {
    const world = await setup();
    const view = await getTripView(world.ctx, TRIP_ID, kenny);
    const before = await loadTipsForPage(world.ctx, view, kenny);
    expect(before.showIntro).toBe(before.tips.length > 0);
    await acknowledgeTipsIntro(world.ctx, kenny);
    expect((await loadTipsForPage(world.ctx, view, kenny)).showIntro).toBe(false);
  });

  it("turning tips off does not hide checks", async () => {
    const world = await setup();
    await slipDinner(world);
    await saveTipPreferences(world.ctx, USERS.kenny.id, { tipsOn: false, kindsOff: ["airport", "bags", "sleep", "arrival", "border"] });
    const view = await getTripView(world.ctx, TRIP_ID, kenny);
    expect((await loadChecks(world.ctx, view, kenny)).open.some((f) => f.kind === "wrong_time")).toBe(true);
  });
});

describe("applying a suggested fix", () => {
  it("moves the plan to the evening, keeping its length, and the check goes away", async () => {
    const world = await setup();
    const id = await slipDinner(world);
    const view = await getTripView(world.ctx, TRIP_ID, kenny);
    const found = present((await loadChecks(world.ctx, view, kenny)).open.find((f) => f.kind === "wrong_time"));
    await applyCheckFix(world.ctx, view, kenny, found.anchor, 0);
    const after = await getTripView(world.ctx, TRIP_ID, kenny);
    expect(present(after.items.find((i) => i.id === id)).start.at).toBe(fromLocal("2026-12-09T18:30", "Asia/Hong_Kong").at);
    expect((await loadChecks(world.ctx, after, kenny)).open.some((f) => f.kind === "wrong_time")).toBe(false);
  });

  it("refuses an anchor that is not showing and a viewer", async () => {
    const world = await setup();
    await slipDinner(world);
    const view = await getTripView(world.ctx, TRIP_ID, kenny);
    await expect(applyCheckFix(world.ctx, view, kenny, "0000000000000000", 0)).rejects.toBeInstanceOf(CheckGone);
    const found = present((await loadChecks(world.ctx, view, kenny)).open.find((f) => f.kind === "wrong_time"));
    await expect(applyCheckFix(world.ctx, view, viewer, found.anchor, 0)).rejects.toThrow();
    await expect(applyCheckFix(world.ctx, view, linkVisitor, found.anchor, 0)).rejects.toThrow();
  });
});

describe("applying a one tap delete from a check", () => {
  async function overlapOf(world: Awaited<ReturnType<typeof setup>>) {
    const view = await getTripView(world.ctx, TRIP_ID, kenny);
    const found = present((await loadChecks(world.ctx, view, kenny)).open.find((f) => f.kind === "overlapping_stays"));
    const fix = present(found.actions.fixes[0]);
    if (fix.kind !== "apply" || fix.op.type !== "delete") throw new Error("expected a delete");
    return { view, found, fix, itemId: fix.op.itemId };
  }

  const stays = async (world: Awaited<ReturnType<typeof setup>>) => (await getTripView(world.ctx, TRIP_ID, kenny)).items.filter((i) => i.type === "stay").map((i) => i.id);

  it("deletes the stay it names through the normal delete path and says what it deleted", async () => {
    const world = await setup();
    const { view, found, fix, itemId } = await overlapOf(world);
    const applied = await applyCheckFix(world.ctx, view, kenny, found.anchor, 0);
    expect(applied.done).toBe(fix.done);
    expect(await stays(world)).not.toContain(itemId);
    const rows = await world.db.select().from(t.activity);
    expect(rows.filter((r) => r.action === "deleted" && r.itemId === itemId)).toHaveLength(1);
    expect(applied.undoActivityId).toBe(rows.find((r) => r.action === "deleted" && r.itemId === itemId)?.id);
  });

  it("Undo brings the stay back", async () => {
    const world = await setup();
    const { view, found, itemId } = await overlapOf(world);
    const applied = await applyCheckFix(world.ctx, view, kenny, found.anchor, 0);
    await undoActivity(world.ctx, TRIP_ID, kenny, present(applied.undoActivityId));
    expect(await stays(world)).toContain(itemId);
  });

  it("changes nothing and says the check is gone when an involved stay changed since", async () => {
    const world = await setup();
    const { found, itemId } = await overlapOf(world);
    await updateItem(world.ctx, TRIP_ID, found.itemIds.find((id) => id !== itemId) ?? itemId, jacob, { notes: "Changed since" });
    const before = await stays(world);
    const fresh = await getTripView(world.ctx, TRIP_ID, kenny);
    await expect(applyCheckFix(world.ctx, fresh, kenny, found.anchor, 0)).rejects.toBeInstanceOf(CheckGone);
    expect(await stays(world)).toEqual(before);
  });

  it("changes nothing for a fix number the check does not have or one that is only a link", async () => {
    const world = await setup();
    const { view, found } = await overlapOf(world);
    const before = await stays(world);
    await expect(applyCheckFix(world.ctx, view, kenny, found.anchor, 3)).rejects.toBeInstanceOf(CheckGone);
    const city = present((await loadChecks(world.ctx, view, kenny)).open.find((f) => f.kind === "city_change_no_transport"));
    await expect(applyCheckFix(world.ctx, view, kenny, city.anchor, 0)).rejects.toBeInstanceOf(CheckGone);
    expect(await stays(world)).toEqual(before);
  });

  it("never lets a viewer or a link visitor delete, even holding the anchor", async () => {
    const world = await setup();
    const { view, found } = await overlapOf(world);
    const before = await stays(world);
    await expect(applyCheckFix(world.ctx, view, viewer, found.anchor, 0)).rejects.toThrow();
    await expect(applyCheckFix(world.ctx, view, linkVisitor, found.anchor, 0)).rejects.toThrow();
    const viewerView = await getTripView(world.ctx, TRIP_ID, viewer);
    await expect(applyCheckFix(world.ctx, viewerView, viewer, found.anchor, 0)).rejects.toThrow();
    expect(await stays(world)).toEqual(before);
  });
});

describe("what a viewer and a hidden item see in the checks", () => {
  it("a viewer who may see deadlines gets the sentences with no actions", async () => {
    const world = await setup();
    await world.db.update(t.trips).set({ viewersSeeDeadlines: true });
    const view = await getTripView(world.ctx, TRIP_ID, viewer);
    const open = (await loadChecks(world.ctx, view, viewer)).open;
    expect(open.length).toBeGreaterThan(0);
    for (const f of open) expect(f.actions).toEqual({ fixes: [], dismissLabel: null });
  });

  it("a stay hidden from the editor is not named in any label", async () => {
    const world = await setup();
    const view0 = await getTripView(world.ctx, TRIP_ID, jacob);
    const airbnb = present(view0.items.find((i) => i.title.startsWith("Airbnb")));
    await world.db.update(t.items).set({ visibility: "only_me", createdBy: USERS.jacob.id }).where(eq(t.items.id, airbnb.id));
    const view = await getTripView(world.ctx, TRIP_ID, kenny);
    expect(JSON.stringify((await loadChecks(world.ctx, view, kenny)).open)).not.toContain("Airbnb");
  });
});

describe("ending a stay that outlasts its city", () => {
  async function phantomNight(world: Awaited<ReturnType<typeof setup>>) {
    const before = await getTripView(world.ctx, TRIP_ID, kenny);
    const airbnb = present(before.items.find((i) => i.title.startsWith("Airbnb")));
    await updateItem(world.ctx, TRIP_ID, airbnb.id, kenny, { end: fromLocal("2026-12-14T11:00", "Asia/Hong_Kong"), endIsEstimated: true });
    tick();
    const view = await getTripView(world.ctx, TRIP_ID, kenny);
    const found = present((await loadChecks(world.ctx, view, kenny)).open.find((f) => f.kind === "stay_after_leaving"));
    return { view, found, airbnbId: airbnb.id };
  }

  it("End it on Dec 13 sets the check-out to 11:00 that day, estimated, clears the check and can be undone", async () => {
    const world = await setup();
    const { view, found, airbnbId } = await phantomNight(world);
    expect(found.actions.fixes.map((f) => f.label)).toEqual(["End it on Dec 13"]);
    const applied = await applyCheckFix(world.ctx, view, kenny, found.anchor, 0);
    expect(applied.done).toBe("Airbnb, 528 Nathan Road now ends Dec 13.");
    const after = await getTripView(world.ctx, TRIP_ID, kenny);
    const stay = present(after.items.find((i) => i.id === airbnbId));
    expect(stay.end).toEqual(fromLocal("2026-12-13T11:00", "Asia/Hong_Kong"));
    expect(stay.endIsEstimated).toBe(true);
    expect((await loadChecks(world.ctx, after, kenny)).open.filter((f) => f.kind === "stay_after_leaving")).toEqual([]);
    const rows = await world.db.select().from(t.activity);
    expect(applied.undoActivityId).toBe(rows.find((r) => r.action === "updated" && r.itemId === airbnbId && r.id === applied.undoActivityId)?.id);
    await undoActivity(world.ctx, TRIP_ID, kenny, present(applied.undoActivityId));
    const undone = present((await getTripView(world.ctx, TRIP_ID, kenny)).items.find((i) => i.id === airbnbId));
    expect(undone.end).toEqual(fromLocal("2026-12-14T11:00", "Asia/Hong_Kong"));
  });

  it("hides the overlap with the Tokyo hotel while it shows, and brings it back when marked right", async () => {
    const world = await setup();
    const { found } = await phantomNight(world);
    const overlapsWithResol = async () =>
      (await loadChecks(world.ctx, await getTripView(world.ctx, TRIP_ID, kenny), kenny)).open.filter((f) => f.kind === "overlapping_stays" && f.sentence.includes("Hotel Resol"));
    expect(await overlapsWithResol()).toEqual([]);
    await dismissCheck(world.ctx, TRIP_ID, kenny, found.anchor);
    expect(await overlapsWithResol()).toHaveLength(1);
  });
});
