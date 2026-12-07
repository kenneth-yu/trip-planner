import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { TRIP_ID } from "@/fixtures/december-trip";
import type { ServiceContext } from "@/server/services/context";
import type { Requester } from "@/domain/types";
import { aunt, EDITORS_ONLY, firstBooking, hiddenFromMom, mom, nextBooking, SAME_ROOM_LINE, sameRoomWorld, stayId } from "@/server/same-room-testing";
import TripPage from "./page";
import ItemPage from "./items/[itemId]/page";
import DeadlinesPage from "./deadlines/page";
import { personalView } from "@/domain/people/personal";
import { present } from "@/testing/present";
import { getTripView } from "@/server/services/trip-service";
import { loadTipsForPage } from "@/server/services/smarts-service";
import { dismissFlag, restoreFlag } from "@/server/services/flag-service";

const world = vi.hoisted(() => {
  const state: { ctx: ServiceContext | null; requester: Requester } = { ctx: null, requester: { kind: "link", homeZone: "UTC" } };
  return state;
});

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ refresh: () => undefined }),
  usePathname: () => "/",
  notFound: () => {
    throw new Error("not found");
  },
}));

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));

vi.mock("@/server/web", async () => {
  const { getTripView: view } = await import("@/server/services/trip-service");
  return {
    loadTripPage: async (tripId: string) => {
      if (!world.ctx) throw new Error("no test context");
      return { ctx: world.ctx, user: { id: "u", homeZone: "America/New_York" }, requester: world.requester, view: await view(world.ctx, tripId, world.requester) };
    },
  };
});

async function tripPage(ctx: ServiceContext, who: Requester) {
  world.ctx = ctx;
  world.requester = who;
  return renderToStaticMarkup(await TripPage({ params: Promise.resolve({ tripId: TRIP_ID }), searchParams: Promise.resolve({ day: "all" }) }));
}

async function itemPage(ctx: ServiceContext, who: Requester, itemId: string) {
  world.ctx = ctx;
  world.requester = who;
  return renderToStaticMarkup(await ItemPage({ params: Promise.resolve({ tripId: TRIP_ID, itemId }), searchParams: Promise.resolve({}) }));
}

describe("the same-room tip on a viewer's pages (WP-122)", () => {
  it("shows a viewer on both bookings the tip with Why?, Got it and Hide tips like this, on the trip page and the next booking's page", async () => {
    const { ctx } = await sameRoomWorld([firstBooking(), nextBooking()]);
    for (const html of [await tripPage(ctx, mom), await itemPage(ctx, mom, stayId(2))]) {
      expect(html).toContain(SAME_ROOM_LINE);
      expect(html).toContain("Got it");
      expect(html).toContain("Hide tips like this");
      expect(html).not.toContain("Change to ");
    }
  });

  it("shows nothing to a viewer on one booking only, or with no traveller of their own", async () => {
    const one = await sameRoomWorld([firstBooking(), nextBooking({ travelerIds: EDITORS_ONLY })]);
    expect(await tripPage(one.ctx, mom)).not.toContain("same room");
    const both = await sameRoomWorld([firstBooking(), nextBooking()]);
    expect(await tripPage(both.ctx, aunt)).not.toContain("same room");
    expect(await tripPage(both.ctx, aunt)).not.toContain("Hide tips like this");
  });

  it("renders the same trip page when the next booking is hidden from the viewer as when it does not exist", async () => {
    const hidden = await sameRoomWorld([firstBooking(), nextBooking(hiddenFromMom)]);
    const alone = await sameRoomWorld([firstBooking()]);
    const html = await tripPage(hidden.ctx, mom);
    expect(html).not.toContain("same room");
    expect(html).not.toContain(stayId(2));
    expect(html).toBe(await tripPage(alone.ctx, mom));
  });
});

describe("Show again for a viewer whose owner has not shared deadlines (WP-122)", () => {
  it("lists the dismissed tip on Deadlines with Show again, and Show again brings it back to the trip page", async () => {
    const { ctx } = await sameRoomWorld([firstBooking(), nextBooking()]);
    const view = await getTripView(ctx, TRIP_ID, mom);
    expect(view.permissions.canSeeDeadlines).toBe(false);
    const tip = present((await loadTipsForPage(ctx, personalView(view).mine, mom)).tips[0]);
    await dismissFlag(ctx, view, mom, tip.anchor);
    expect(await tripPage(ctx, mom)).not.toContain(SAME_ROOM_LINE);
    world.ctx = ctx;
    world.requester = mom;
    const deadlines = renderToStaticMarkup(await DeadlinesPage({ params: Promise.resolve({ tripId: TRIP_ID }), searchParams: Promise.resolve({}) }));
    expect(deadlines).toContain("The trip owner has not shared deadlines.");
    expect(deadlines).toContain(SAME_ROOM_LINE);
    expect(deadlines).toContain("Hidden for you.");
    expect(deadlines).toContain("Show again");
    await restoreFlag(ctx, view, mom, tip.anchor);
    expect(await tripPage(ctx, mom)).toContain(SAME_ROOM_LINE);
  });
});
