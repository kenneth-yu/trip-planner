import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TRIP_ID } from "@/fixtures/december-trip";
import { present } from "@/testing/present";
import type { Requester } from "@/domain/types";
import type { ServiceContext } from "@/server/services/context";
import type { TripView } from "@/domain/visibility/project";
import { personalView } from "@/domain/people/personal";
import { kenny, testContext } from "@/server/testing";
import { getTripView } from "@/server/services/trip-service";
import { loadChecks } from "@/server/services/check-service";
import { flagAction, applyFixAction, undoFixAction } from "./smart-actions";
import * as t from "@/server/db/schema";
import { loadTipPreferences } from "@/server/services/preference-service";
import { loadTipsForPage } from "@/server/services/smarts-service";
import { EDITORS_ONLY, firstBooking, mom, MOM, nextBooking, sameRoomWorld, type SameRoomWorld } from "@/server/same-room-testing";
import { USERS } from "@/fixtures/december-trip";

const page = vi.hoisted(() => {
  const state: { ctx: ServiceContext | null; requester: Requester | null; view: TripView | null; revalidated: string[] } = { ctx: null, requester: null, view: null, revalidated: [] };
  return state;
});

vi.mock("next/cache", () => ({ revalidatePath: (path: string, kind: string) => page.revalidated.push(`${path} ${kind}`) }));

vi.mock("@/server/web", () => ({
  loadTripPage: async () => {
    if (!page.ctx || !page.requester || !page.view) throw new Error("no test context");
    const user = { id: page.requester.kind === "member" ? page.requester.userId : "none" };
    return { ctx: page.ctx, user, requester: page.requester, view: page.view };
  },
}));

vi.mock("@/app/ui/item-form/set-flash", () => ({ setFlash: async () => undefined }));

beforeAll(() => {
  process.env.SESSION_SECRET = "test-secret-test-secret-test-secret-0123";
});

beforeEach(() => {
  page.revalidated = [];
});

describe("a one tap fix from Worth a look", () => {
  it("revalidates the whole trip page after the fix and after Undo, so every panel updates at once", async () => {
    const env = await testContext();
    page.ctx = env.ctx;
    page.requester = kenny;
    page.view = await getTripView(env.ctx, TRIP_ID, kenny);
    const overlap = present((await loadChecks(env.ctx, personalView(page.view).mine, kenny)).open.find((f) => f.kind === "overlapping_stays"));
    const result = await applyFixAction({ tripId: TRIP_ID, anchor: overlap.anchor, index: 0 });
    if (!result.ok || result.undoActivityId === null) throw new Error("expected a fix with Undo");
    expect(page.revalidated).toEqual([`/trips/${TRIP_ID} layout`]);
    page.view = await getTripView(env.ctx, TRIP_ID, kenny);
    expect((await undoFixAction({ tripId: TRIP_ID, activityId: result.undoActivityId })).ok).toBe(true);
    expect(page.revalidated).toEqual([`/trips/${TRIP_ID} layout`, `/trips/${TRIP_ID} layout`]);
  });
});

describe("Got it and Hide tips like this for a viewer on both bookings (WP-122)", () => {
  async function asMom(w: SameRoomWorld) {
    page.ctx = w.ctx;
    page.requester = mom;
    page.view = await getTripView(w.ctx, TRIP_ID, mom);
    return present((await loadTipsForPage(w.ctx, personalView(page.view).mine, mom)).tips[0]);
  }

  it("writes the viewer's own dismissal, and ignores a user id posted with it", async () => {
    const w = await sameRoomWorld([firstBooking(), nextBooking()]);
    const tip = await asMom(w);
    expect(await flagAction({ tripId: TRIP_ID, anchor: tip.anchor, hide: true, userId: USERS.kenny.id })).toBe("");
    const rows = await w.db.select().from(t.flagDismissals);
    expect(rows.map((r) => r.userId)).toEqual([MOM.id]);
  });

  it("turns off the same-room kind for the viewer only, and refuses every other kind", async () => {
    const w = await sameRoomWorld([firstBooking(), nextBooking()]);
    await asMom(w);
    expect(await flagAction({ tripId: TRIP_ID, kind: "same_room", userId: USERS.kenny.id })).toBe("");
    expect((await loadTipPreferences(w.ctx, MOM.id)).kindsOff).toEqual(["same_room"]);
    expect((await loadTipPreferences(w.ctx, USERS.kenny.id)).kindsOff).toEqual([]);
    expect(await flagAction({ tripId: TRIP_ID, kind: "airport" })).toBe("That did not save. Try again.");
    expect((await loadTipPreferences(w.ctx, MOM.id)).kindsOff).toEqual(["same_room"]);
  });

  it("refuses a dismissal of a tip that is not the viewer's own", async () => {
    const w = await sameRoomWorld([firstBooking({ travelerIds: EDITORS_ONLY }), nextBooking({ travelerIds: EDITORS_ONLY })]);
    const kennys = present((await loadTipsForPage(w.ctx, personalView(await getTripView(w.ctx, TRIP_ID, kenny)).mine, kenny)).tips[0]);
    page.ctx = w.ctx;
    page.requester = mom;
    page.view = await getTripView(w.ctx, TRIP_ID, mom);
    expect(await flagAction({ tripId: TRIP_ID, anchor: kennys.anchor, hide: true })).toBe("That did not save. Try again.");
    expect(await w.db.select().from(t.flagDismissals)).toEqual([]);
  });
});
