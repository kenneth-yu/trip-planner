import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TRAVELERS, TRIP_ID, USERS } from "@/fixtures/december-trip";
import { present } from "@/testing/present";
import { kenny, testContext } from "@/server/testing";
import type { ServiceContext } from "@/server/services/context";
import { getTripView } from "@/server/services/trip-service";
import { visibleFindings } from "@/server/services/check-service";
import { personalView } from "@/domain/people/personal";
import type { Requester } from "@/domain/types";
import { prefillFromQuery } from "./add/prefill";
import { addItem } from "./add/actions";
import TripPage from "./page";

const world = vi.hoisted(() => {
  const state: { ctx: ServiceContext | null; requester: Requester; landed: string | null } = { ctx: null, requester: { kind: "link", homeZone: "UTC" }, landed: null };
  return state;
});

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ refresh: () => undefined, push: () => undefined }),
  usePathname: () => "/",
  notFound: () => {
    throw new Error("not found");
  },
  redirect: (to: string) => {
    world.landed = to;
  },
}));

vi.mock("@/server/web", async () => {
  const { getTripView: view } = await import("@/server/services/trip-service");
  return {
    loadTripPage: async (tripId: string) => {
      if (!world.ctx) throw new Error("no test context");
      return { ctx: world.ctx, user: { id: USERS.kenny.id, homeZone: "America/New_York" }, requester: world.requester, view: await view(world.ctx, tripId, world.requester) };
    },
  };
});

async function render() {
  return renderToStaticMarkup(await TripPage({ params: Promise.resolve({ tripId: TRIP_ID }), searchParams: Promise.resolve({ day: "all" }) }));
}

const count = (html: string, text: string) => html.split(text).length - 1;

async function addFromWarning(ctx: ServiceContext, departs: string, arrives: string) {
  const mine = personalView(await getTripView(ctx, TRIP_ID, kenny)).mine;
  const line = present((await visibleFindings(ctx, mine, kenny)).find((f) => f.kind === "city_change_no_transport" && f.leg?.to === "Hong Kong"));
  const fix = present(line.actions?.fixes.find((f) => f.label === "Add a train or bus"));
  const href = fix.kind === "link" ? fix.href : "";
  const prefill = present(prefillFromQuery(Object.fromEntries(new URL(href, "https://trips.test").searchParams)));
  const form = new FormData();
  form.set("tripId", TRIP_ID);
  form.set("type", prefill.type);
  for (const [key, value] of Object.entries(prefill.fields)) form.set(key, value);
  form.set("mode", "car");
  form.set("departs", departs);
  form.set("arrives", arrives);
  for (const id of [TRAVELERS.kenny, TRAVELERS.jacob]) form.append("who", id);
  const state = await addItem({ errors: {}, message: null, values: [] }, form);
  expect(state, "the add form refused the prefilled car").toBeUndefined();
}

describe("adding the car from the Dec 10 warning (WP-126)", () => {
  beforeEach(async () => {
    vi.stubEnv("SESSION_SECRET", "test-secret-test-secret-test-secret-0123");
    const built = await testContext();
    world.ctx = built.ctx;
    world.requester = kenny;
    world.landed = null;
  });

  for (const [departs, arrives] of [
    ["16:00", "17:30"],
    ["11:00", "12:30"],
  ]) {
    it(`a car ${departs} to ${arrives}, saved from the prefilled form, takes the grid bubble away and adds none back`, async () => {
      const before = await render();
      expect(before).toContain("No way to Hong Kong booked");
      const toShenzhen = count(before, "No way to Shenzhen booked");
      await addFromWarning(present(world.ctx), departs, arrives);
      expect(world.landed).toMatch(new RegExp(`^/trips/${TRIP_ID}\\?day=2026-12-10&added=`));
      const after = await render();
      expect(after).not.toContain("No way to Hong Kong booked");
      expect(after).not.toContain("Nothing booked to get from Shenzhen to Hong Kong");
      expect(count(after, "No way to Shenzhen booked")).toBe(toShenzhen);
    });
  }
});
