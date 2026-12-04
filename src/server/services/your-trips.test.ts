import { describe, expect, it } from "vitest";
import { TRIP_ID, USERS } from "@/fixtures/december-trip";
import { jacob, kenny, testContext } from "../testing";
import { tripOutlinesForUser } from "../repo/trip-repo";
import { createTrip, listYourTrips, quickAddItem } from "./trip-service";

const kennyHome = { kind: "member" as const, userId: USERS.kenny.id, homeZone: USERS.kenny.homeZone };
const jacobHome = { kind: "member" as const, userId: USERS.jacob.id, homeZone: USERS.jacob.homeZone };

describe("Your trips", () => {
  it("lists the December trip with its dates, then a later trip, then one with no dates", async () => {
    const { ctx } = await testContext();
    const chicago = await createTrip(ctx, { id: USERS.kenny.id, name: USERS.kenny.name }, "Chicago weekend");
    await quickAddItem(ctx, chicago, kenny, { type: "stay", name: "Thompson Chicago", address: "21 E Bellevue Pl, Chicago, IL 60611", city: "Chicago", checkInDate: "2027-04-16", checkInTime: "16:00", checkOutDate: "2027-04-18", checkOutTime: "12:00" });
    await createTrip(ctx, { id: USERS.kenny.id, name: USERS.kenny.name }, "Lisbon, someday");
    const { trips, past } = await listYourTrips(ctx, kennyHome);
    expect(trips.map((t) => [t.name, t.detail])).toEqual([
      ["Asia, December 2026", "Dec 1 to 15 · In 5 days"],
      ["Chicago weekend", "Apr 16 to 18 · In 141 days"],
      ["Lisbon, someday", "No dates yet"],
    ]);
    expect(past).toEqual([]);
  });

  it("never lets an item only Jacob can see change Kenneth's dates", async () => {
    const { ctx } = await testContext();
    await quickAddItem(ctx, TRIP_ID, jacob, { type: "plan", title: "Ring shopping", city: "New York", startLocal: "2026-11-27T12:00", endLocal: "2026-11-27T13:00" }, { visibility: "only_me", showAsBusy: true });
    expect((await listYourTrips(ctx, kennyHome)).trips.map((t) => t.detail)).toEqual(["Dec 1 to 15 · In 5 days"]);
    expect((await listYourTrips(ctx, jacobHome)).trips.map((t) => t.detail)).toEqual(["Nov 27 to Dec 15 · Tomorrow"]);
  });

  it("lists only trips the person is a member of", async () => {
    const { ctx } = await testContext();
    await createTrip(ctx, { id: USERS.jacob.id, name: USERS.jacob.name }, "Jacob's weekend away");
    expect((await listYourTrips(ctx, kennyHome)).trips.map((t) => t.name)).toEqual(["Asia, December 2026"]);
  });

  it("never loads item titles, places, notes or details for the list", async () => {
    const { ctx } = await testContext();
    await quickAddItem(ctx, TRIP_ID, jacob, { type: "plan", title: "Ring shopping", city: "New York", startLocal: "2026-11-27T12:00", endLocal: "2026-11-27T13:00" }, { visibility: "only_me", showAsBusy: true });
    const items = (await tripOutlinesForUser(ctx.db, USERS.kenny.id)).flatMap(({ outline }) => outline.items);
    expect(items.length).toBeGreaterThan(0);
    for (const item of items) {
      expect(item).toMatchObject({ title: "", location: null, notes: "", travelerIds: [], flags: [], private: [], deadlines: [] });
      expect(item.flight ?? item.stay ?? item.transfer).toBeUndefined();
    }
  });
});
