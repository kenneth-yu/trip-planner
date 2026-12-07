import { describe, expect, it } from "vitest";
import { TRIP_ID, USERS } from "@/fixtures/december-trip";
import { personalView } from "@/domain/people/personal";
import { AccessDenied } from "@/domain/visibility/project";
import type { Requester } from "@/domain/types";
import { present } from "@/testing/present";
import * as t from "../db/schema";
import { kenny, testContext } from "../testing";
import { aunt, AUNT, EDITORS_ONLY, firstBooking, hiddenFromMom, longFlights, mom, MOM, nextBooking, SAME_ROOM_LINE, sameRoomWorld, stayId, type SameRoomWorld } from "../same-room-testing";
import { dismissFlag, FlagGone, listHiddenFlags, restoreFlag } from "./flag-service";
import { loadTipPreferences } from "./preference-service";
import { hideTipKindAccountWide, loadTipsForPage } from "./smarts-service";
import { getTripView } from "./trip-service";

const visitor: Requester = { kind: "link", homeZone: "UTC" };
const NONE = { tips: [], showIntro: false };

async function pageTips(w: SameRoomWorld, who: Requester) {
  const view = await getTripView(w.ctx, TRIP_ID, who);
  return loadTipsForPage(w.ctx, personalView(view).mine, who);
}

describe("a viewer on both back-to-back bookings (WP-122)", () => {
  it("gets the same tip as the editors, with the same line and Why?", async () => {
    const w = await sameRoomWorld([firstBooking(), nextBooking()]);
    const theirs = (await pageTips(w, mom)).tips;
    expect(theirs.map((tip) => tip.line)).toEqual([SAME_ROOM_LINE]);
    expect(theirs.map((tip) => tip.kind)).toEqual(["same_room"]);
    const editors = (await pageTips(w, kenny)).tips.filter((tip) => tip.kind === "same_room");
    expect(theirs.map(({ line, why, itemId, row }) => ({ line, why, itemId, row }))).toEqual(editors.map(({ line, why, itemId, row }) => ({ line, why, itemId, row })));
  });

  it("dismisses it with Got it for themselves only, and Undo deletes only their own row", async () => {
    const w = await sameRoomWorld([firstBooking(), nextBooking()]);
    const tip = present((await pageTips(w, mom)).tips[0]);
    const view = await getTripView(w.ctx, TRIP_ID, mom);
    await dismissFlag(w.ctx, view, mom, tip.anchor);
    const rows = await w.db.select().from(t.flagDismissals);
    expect(rows.map((r) => ({ userId: r.userId, tripId: r.tripId, anchor: r.flagAnchor }))).toEqual([{ userId: MOM.id, tripId: TRIP_ID, anchor: tip.anchor }]);
    expect((await pageTips(w, mom)).tips).toEqual([]);
    expect((await pageTips(w, kenny)).tips.map((x) => x.line)).toContain(SAME_ROOM_LINE);
    expect((await listHiddenFlags(w.ctx, view, mom)).map((f) => f.line)).toEqual([SAME_ROOM_LINE]);
    await restoreFlag(w.ctx, view, mom, tip.anchor);
    expect(await w.db.select().from(t.flagDismissals)).toEqual([]);
  });

  it("turns the kind off with Hide tips like this, only in their own preferences", async () => {
    const w = await sameRoomWorld([firstBooking(), nextBooking()]);
    await hideTipKindAccountWide(w.ctx, await getTripView(w.ctx, TRIP_ID, mom), mom, "same_room");
    expect((await loadTipPreferences(w.ctx, MOM.id)).kindsOff).toEqual(["same_room"]);
    expect((await loadTipPreferences(w.ctx, USERS.kenny.id)).kindsOff).toEqual([]);
    expect((await loadTipPreferences(w.ctx, AUNT.id)).kindsOff).toEqual([]);
    expect((await pageTips(w, mom)).tips).toEqual([]);
    expect((await pageTips(w, kenny)).tips.map((x) => x.line)).toContain(SAME_ROOM_LINE);
  });
});

describe("a viewer on two long flights and both bookings", () => {
  it("gets only the same-room tip while the editors on the same items get airport, sleep and bag tips too", async () => {
    const w = await sameRoomWorld([firstBooking(), nextBooking(), ...longFlights()]);
    const editorKinds = new Set((await pageTips(w, kenny)).tips.map((tip) => tip.kind));
    expect(editorKinds).toEqual(new Set(["airport", "sleep", "bags", "same_room"]));
    expect((await pageTips(w, mom)).tips.map((tip) => tip.kind)).toEqual(["same_room"]);
  });
});

describe("who does not get it", () => {
  it("a viewer on one booking only", async () => {
    const w = await sameRoomWorld([firstBooking(), nextBooking({ travelerIds: EDITORS_ONLY })]);
    expect(await pageTips(w, mom)).toEqual(NONE);
    expect((await pageTips(w, kenny)).tips.map((x) => x.line)).toEqual([SAME_ROOM_LINE]);
  });

  it("a viewer with no traveller of their own, even when both bookings are for the same people", async () => {
    const w = await sameRoomWorld([firstBooking(), nextBooking()]);
    expect(await pageTips(w, aunt)).toEqual(NONE);
  });

  it("a view link visitor", async () => {
    const w = await sameRoomWorld([firstBooking(), nextBooking()]);
    expect(await loadTipsForPage(w.ctx, await getTripView(w.ctx, TRIP_ID, visitor), visitor)).toEqual(NONE);
  });

  it("a viewer with the next booking hidden from them gets exactly what they get when it does not exist", async () => {
    const hidden = await sameRoomWorld([firstBooking(), nextBooking(hiddenFromMom)]);
    const alone = await sameRoomWorld([firstBooking()]);
    const hiddenView = await getTripView(hidden.ctx, TRIP_ID, mom);
    const aloneView = await getTripView(alone.ctx, TRIP_ID, mom);
    expect(await pageTips(hidden, mom)).toEqual(NONE);
    expect(await pageTips(alone, mom)).toEqual(NONE);
    expect(JSON.stringify(hiddenView)).not.toContain(stayId(2));
    expect(personalView(hiddenView).mine.items).toEqual(personalView(aloneView).mine.items);
    expect(await listHiddenFlags(hidden.ctx, hiddenView, mom)).toEqual(await listHiddenFlags(alone.ctx, aloneView, mom));
  });

  it("a viewer with the first booking hidden from them", async () => {
    const w = await sameRoomWorld([firstBooking(hiddenFromMom), nextBooking()]);
    expect(await pageTips(w, mom)).toEqual(NONE);
  });
});

describe("what a viewer may write", () => {
  it("cannot turn off any other tip kind", async () => {
    const w = await sameRoomWorld([firstBooking(), nextBooking()]);
    const view = await getTripView(w.ctx, TRIP_ID, mom);
    for (const kind of ["airport", "bags", "sleep", "arrival", "border"] as const) {
      await expect(hideTipKindAccountWide(w.ctx, view, mom, kind)).rejects.toBeInstanceOf(AccessDenied);
    }
    expect((await loadTipPreferences(w.ctx, MOM.id)).kindsOff).toEqual([]);
  });

  it("a link visitor cannot turn off anything", async () => {
    const w = await sameRoomWorld([firstBooking(), nextBooking()]);
    await expect(hideTipKindAccountWide(w.ctx, await getTripView(w.ctx, TRIP_ID, visitor), visitor, "same_room")).rejects.toBeInstanceOf(AccessDenied);
  });

  it("cannot dismiss another kind of tip, even holding its anchor", async () => {
    const w = await testContext();
    await w.db.insert(t.users).values({ id: MOM.id, name: MOM.name, email: "mom@example.com" });
    await w.db.insert(t.memberships).values({ tripId: TRIP_ID, userId: MOM.id, role: "viewer" });
    const editorTips = (await loadTipsForPage(w.ctx, await getTripView(w.ctx, TRIP_ID, kenny), kenny)).tips;
    expect(new Set(editorTips.map((tip) => tip.kind)).size).toBeGreaterThan(1);
    const view = await getTripView(w.ctx, TRIP_ID, mom);
    for (const tip of editorTips) await expect(dismissFlag(w.ctx, view, mom, tip.anchor)).rejects.toBeInstanceOf(FlagGone);
    expect(await w.db.select().from(t.flagDismissals)).toEqual([]);
  });

  it("cannot dismiss the same-room tip of bookings they are not on, even holding its anchor", async () => {
    const w = await sameRoomWorld([firstBooking({ travelerIds: EDITORS_ONLY }), nextBooking({ travelerIds: EDITORS_ONLY })]);
    const kennys = present((await pageTips(w, kenny)).tips.find((x) => x.kind === "same_room"));
    await expect(dismissFlag(w.ctx, await getTripView(w.ctx, TRIP_ID, mom), mom, kennys.anchor)).rejects.toBeInstanceOf(FlagGone);
    expect(await w.db.select().from(t.flagDismissals)).toEqual([]);
  });
});
