import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { TRIP_ID, USERS, fixtureUuid } from "@/fixtures/december-trip";
import { personalView } from "@/domain/people/personal";
import { smartTips } from "@/domain/smarts/tips";
import { fromLocal } from "@/domain/time/format";
import type { Requester } from "@/domain/types";
import { present } from "@/testing/present";
import { tick } from "@/testing/clock";
import * as t from "../db/schema";
import { jacob, kenny, testContext } from "../testing";
import { CheckGone, dismissCheck, loadChecks } from "./check-service";
import { saveTipPreferences } from "./preference-service";
import { acknowledgeTipsIntro, applyCheckFix, loadTipsForPage } from "./smarts-service";
import { flagAnchor } from "./flag-store";
import { undoActivity } from "./activity-service";
import { getTripView, quickAddItem, updateItem } from "./trip-service";

const VIEWER = { id: "00000000-0000-4000-8100-000000000c01", name: "Mom Fenwick" };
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
  const plan = present(view.items.find((i) => i.title === "Marlowe Tailor"));
  const length = Date.parse(plan.end.at) - Date.parse(plan.start.at);
  const start = fromLocal("2026-12-09T06:30", "Asia/Hong_Kong");
  await updateItem(world.ctx, TRIP_ID, plan.id, kenny, {
    title: "Dinner at Marlowe",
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
    for (const tip of shown.tips) expect(tip.anchor).toBe(flagAnchor(TRIP_ID, tip.key));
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
    await saveTipPreferences(world.ctx, USERS.kenny.id, { tipsOn: false, kindsOff: ["airport", "bags", "sleep", "arrival", "border", "same_room"] });
    const view = await getTripView(world.ctx, TRIP_ID, kenny);
    expect((await loadChecks(world.ctx, personalView(view).mine, kenny)).open.some((f) => f.kind === "wrong_time")).toBe(true);
  });
});

describe("applying a suggested fix", () => {
  it("moves the plan to the evening, keeping its length, and the check goes away", async () => {
    const world = await setup();
    const id = await slipDinner(world);
    const view = await getTripView(world.ctx, TRIP_ID, kenny);
    const found = present((await loadChecks(world.ctx, personalView(view).mine, kenny)).open.find((f) => f.kind === "wrong_time"));
    await applyCheckFix(world.ctx, view, kenny, found.anchor, 0);
    const after = await getTripView(world.ctx, TRIP_ID, kenny);
    expect(present(after.items.find((i) => i.id === id)).start.at).toBe(fromLocal("2026-12-09T18:30", "Asia/Hong_Kong").at);
    expect((await loadChecks(world.ctx, personalView(after).mine, kenny)).open.some((f) => f.kind === "wrong_time")).toBe(false);
  });

  it("refuses an anchor that is not showing and a viewer", async () => {
    const world = await setup();
    await slipDinner(world);
    const view = await getTripView(world.ctx, TRIP_ID, kenny);
    await expect(applyCheckFix(world.ctx, view, kenny, "0000000000000000", 0)).rejects.toBeInstanceOf(CheckGone);
    const found = present((await loadChecks(world.ctx, personalView(view).mine, kenny)).open.find((f) => f.kind === "wrong_time"));
    await expect(applyCheckFix(world.ctx, view, viewer, found.anchor, 0)).rejects.toThrow();
    await expect(applyCheckFix(world.ctx, view, linkVisitor, found.anchor, 0)).rejects.toThrow();
  });
});

describe("applying a one tap delete from a check", () => {
  async function overlapOf(world: Awaited<ReturnType<typeof setup>>) {
    const view = await getTripView(world.ctx, TRIP_ID, kenny);
    const found = present((await loadChecks(world.ctx, personalView(view).mine, kenny)).open.find((f) => f.kind === "overlapping_stays"));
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
    const city = present((await loadChecks(world.ctx, personalView(view).mine, kenny)).open.find((f) => f.kind === "city_change_no_transport"));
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
    const open = (await loadChecks(world.ctx, personalView(view).mine, viewer)).open;
    expect(open.length).toBeGreaterThan(0);
    for (const f of open) expect(f.actions).toEqual({ fixes: [], dismissLabel: null });
  });

  it("a stay hidden from the editor is not named in any label", async () => {
    const world = await setup();
    const view0 = await getTripView(world.ctx, TRIP_ID, jacob);
    const airbnb = present(view0.items.find((i) => i.title.startsWith("Cordis")));
    await world.db.update(t.items).set({ visibility: "only_me", createdBy: USERS.jacob.id }).where(eq(t.items.id, airbnb.id));
    const view = await getTripView(world.ctx, TRIP_ID, kenny);
    expect(JSON.stringify((await loadChecks(world.ctx, personalView(view).mine, kenny)).open)).not.toContain("Cordis");
  });
});

describe("I'm staying here inside the item lock", () => {
  const LWIN_TRAVELER = fixtureUuid(2, 31);
  const MAYA_TRAVELER = fixtureUuid(2, 33);
  const lwin: Requester = { kind: "member", userId: USERS.lwin.id, homeZone: USERS.lwin.homeZone };
  const flight = (n: string, from: string, to: string, depart: string, arrive: string, travelers?: string[]) => ({ type: "flight" as const, flightNumber: n, fromAirport: from, toAirport: to, departLocal: depart, arriveLocal: arrive, ...(travelers ? { travelers } : {}) });

  async function lwinsNights() {
    const world = await testContext({ withItems: false });
    await world.db.insert(t.users).values({ id: USERS.lwin.id, name: USERS.lwin.name, email: USERS.lwin.email }).onConflictDoNothing();
    await world.db.insert(t.memberships).values({ tripId: TRIP_ID, userId: USERS.lwin.id, role: "editor" });
    await world.db.insert(t.travelers).values([
      { id: LWIN_TRAVELER, tripId: TRIP_ID, name: USERS.lwin.name, userId: USERS.lwin.id },
      { id: MAYA_TRAVELER, tripId: TRIP_ID, name: "Maya Young", userId: null },
    ]);
    const { ctx } = world;
    await quickAddItem(ctx, TRIP_ID, kenny, flight("CX 562", "HND", "HKG", "2026-12-10T08:50", "2026-12-10T13:25", ["Kenneth", "Jacob"]));
    await quickAddItem(ctx, TRIP_ID, kenny, flight("NH 860", "HKG", "HND", "2026-12-14T14:50", "2026-12-14T19:55", ["Kenneth", "Jacob"]));
    await quickAddItem(ctx, TRIP_ID, lwin, flight("CX 736", "BKK", "HKG", "2026-12-11T10:25", "2026-12-11T14:15"));
    await quickAddItem(ctx, TRIP_ID, lwin, flight("CX 737", "HKG", "BKK", "2026-12-13T09:40", "2026-12-13T11:35"));
    const stay = await quickAddItem(ctx, TRIP_ID, kenny, { type: "stay", name: "Cordis, 555 Shanghai Street", address: "Hong Kong", checkInDate: "2026-12-11", checkOutDate: "2026-12-14", travelers: ["Kenneth"] });
    const stale = await getTripView(ctx, TRIP_ID, lwin);
    const found = present((await loadChecks(ctx, personalView(stale).mine, lwin)).open.find((f) => f.kind === "nowhere_to_sleep"));
    expect(found.actions.fixes[0]).toMatchObject({ kind: "apply", op: { type: "joinStay", itemId: stay.id, travelerId: LWIN_TRAVELER } });
    const kennyTraveler = present(stale.travelers.find((x) => x.name === USERS.kenny.name)).id;
    const jacobTraveler = present(stale.travelers.find((x) => x.name === USERS.jacob.name)).id;
    return { world, ctx, stay, stale, found, kennyTraveler, jacobTraveler };
  }

  const storedStay = async (world: Awaited<ReturnType<typeof testContext>>, id: string) => present((await world.db.select().from(t.items).where(eq(t.items.id, id)))[0]);
  const activityCount = async (world: Awaited<ReturnType<typeof testContext>>) => (await world.db.select().from(t.activity)).length;

  it("keeps a traveler someone added between the page render and the tap", async () => {
    const { world, ctx, stay, stale, found, kennyTraveler, jacobTraveler } = await lwinsNights();
    await updateItem(ctx, TRIP_ID, stay.id, kenny, { travelerIds: [kennyTraveler, jacobTraveler] });
    tick();
    const applied = await applyCheckFix(ctx, stale, lwin, found.anchor, 0);
    expect(applied.done).toBe("You're staying at Cordis, 555 Shanghai Street now.");
    const after = await storedStay(world, stay.id);
    expect([...after.travelerIds].sort()).toEqual([kennyTraveler, jacobTraveler, LWIN_TRAVELER].sort());
    await undoActivity(ctx, TRIP_ID, lwin, present(applied.undoActivityId));
    expect([...(await storedStay(world, stay.id)).travelerIds].sort()).toEqual([kennyTraveler, jacobTraveler].sort());
  });

  it("writes nothing when the stay became the group's since", async () => {
    const { world, ctx, stay, stale, found } = await lwinsNights();
    await updateItem(ctx, TRIP_ID, stay.id, kenny, { travelerIds: [] });
    const writes = await activityCount(world);
    await expect(applyCheckFix(ctx, stale, lwin, found.anchor, 0)).rejects.toBeInstanceOf(CheckGone);
    expect((await storedStay(world, stay.id)).travelerIds).toEqual([]);
    expect(await activityCount(world)).toBe(writes);
  });

  it("writes nothing when you are already on the stay", async () => {
    const { world, ctx, stay, stale, found, kennyTraveler } = await lwinsNights();
    await updateItem(ctx, TRIP_ID, stay.id, kenny, { travelerIds: [kennyTraveler, LWIN_TRAVELER] });
    const writes = await activityCount(world);
    await expect(applyCheckFix(ctx, stale, lwin, found.anchor, 0)).rejects.toBeInstanceOf(CheckGone);
    expect([...(await storedStay(world, stay.id)).travelerIds].sort()).toEqual([kennyTraveler, LWIN_TRAVELER].sort());
    expect(await activityCount(world)).toBe(writes);
  });

  it("refuses an op that would add another member's traveler", async () => {
    const { world, ctx, stay, kennyTraveler } = await lwinsNights();
    const jacobsView = await getTripView(ctx, TRIP_ID, jacob);
    const forged = { ...jacobsView, viewerTravelerId: LWIN_TRAVELER };
    const offered = present((await loadChecks(ctx, personalView(forged).mine, jacob)).open.find((f) => f.kind === "nowhere_to_sleep"));
    expect(offered.actions.fixes[0]).toMatchObject({ kind: "apply", op: { type: "joinStay", travelerId: LWIN_TRAVELER } });
    const writes = await activityCount(world);
    await expect(applyCheckFix(ctx, forged, jacob, offered.anchor, 0)).rejects.toBeInstanceOf(CheckGone);
    expect((await storedStay(world, stay.id)).travelerIds).toEqual([kennyTraveler]);
    expect(await activityCount(world)).toBe(writes);
  });
});

describe("ending a stay that outlasts its city", () => {
  async function phantomNight(world: Awaited<ReturnType<typeof setup>>) {
    const before = await getTripView(world.ctx, TRIP_ID, kenny);
    const airbnb = present(before.items.find((i) => i.title.startsWith("Cordis")));
    await updateItem(world.ctx, TRIP_ID, airbnb.id, kenny, { end: fromLocal("2026-12-14T11:00", "Asia/Hong_Kong"), endIsEstimated: true });
    tick();
    const view = await getTripView(world.ctx, TRIP_ID, kenny);
    const found = present((await loadChecks(world.ctx, personalView(view).mine, kenny)).open.find((f) => f.kind === "stay_after_leaving"));
    return { view, found, airbnbId: airbnb.id };
  }

  it("End it on Dec 13 sets the check-out to 11:00 that day, estimated, clears the check and can be undone", async () => {
    const world = await setup();
    const { view, found, airbnbId } = await phantomNight(world);
    expect(found.actions.fixes.map((f) => f.label)).toEqual(["End it on Dec 13"]);
    const applied = await applyCheckFix(world.ctx, view, kenny, found.anchor, 0);
    expect(applied.done).toBe("Cordis, 555 Shanghai Street now ends Dec 13.");
    const after = await getTripView(world.ctx, TRIP_ID, kenny);
    const stay = present(after.items.find((i) => i.id === airbnbId));
    expect(stay.end).toEqual(fromLocal("2026-12-13T11:00", "Asia/Hong_Kong"));
    expect(stay.endIsEstimated).toBe(true);
    expect((await loadChecks(world.ctx, personalView(after).mine, kenny)).open.filter((f) => f.kind === "stay_after_leaving")).toEqual([]);
    const rows = await world.db.select().from(t.activity);
    expect(applied.undoActivityId).toBe(rows.find((r) => r.action === "updated" && r.itemId === airbnbId && r.id === applied.undoActivityId)?.id);
    await undoActivity(world.ctx, TRIP_ID, kenny, present(applied.undoActivityId));
    const undone = present((await getTripView(world.ctx, TRIP_ID, kenny)).items.find((i) => i.id === airbnbId));
    expect(undone.end).toEqual(fromLocal("2026-12-14T11:00", "Asia/Hong_Kong"));
  });

  it("hides the overlap with the Tokyo hotel while it shows, and brings it back when marked right", async () => {
    const world = await setup();
    const { found } = await phantomNight(world);
    const overlapsWithKikyo = async () =>
      (await loadChecks(world.ctx, personalView(await getTripView(world.ctx, TRIP_ID, kenny)).mine, kenny)).open.filter((f) => f.kind === "overlapping_stays" && f.sentence.includes("Hotel Kikyo"));
    expect(await overlapsWithKikyo()).toEqual([]);
    await dismissCheck(world.ctx, TRIP_ID, kenny, found.anchor);
    expect(await overlapsWithKikyo()).toHaveLength(1);
  });
});
