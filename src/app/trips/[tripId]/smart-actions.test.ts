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
import { applyFixAction, undoFixAction } from "./smart-actions";

const page = vi.hoisted(() => {
  const state: { ctx: ServiceContext | null; requester: Requester | null; view: TripView | null; revalidated: string[] } = { ctx: null, requester: null, view: null, revalidated: [] };
  return state;
});

vi.mock("next/cache", () => ({ revalidatePath: (path: string, kind: string) => page.revalidated.push(`${path} ${kind}`) }));

vi.mock("@/server/web", () => ({
  loadTripPage: async () => {
    if (!page.ctx || !page.requester || !page.view) throw new Error("no test context");
    return { ctx: page.ctx, requester: page.requester, view: page.view };
  },
}));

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
