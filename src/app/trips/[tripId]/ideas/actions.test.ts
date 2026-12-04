import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TRIP_ID, USERS } from "@/fixtures/december-trip";
import * as t from "@/server/db/schema";
import { jacob, kenny, testContext } from "@/server/testing";
import type { ServiceContext } from "@/server/services/context";
import { listIdeas } from "@/server/services/idea-service";
import { getTripView } from "@/server/services/trip-service";
import type { Requester } from "@/domain/types";
import { localDateKey } from "@/domain/time/format";
import { ideaAction, type IdeaState } from "./actions";

const world = vi.hoisted(() => {
  const state: { ctx: ServiceContext | null; requester: Requester | null } = { ctx: null, requester: null };
  return state;
});

vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("@/server/web", () => ({
  loadTripPage: async () => {
    if (!world.ctx) throw new Error("no test context");
    const requester = world.requester ?? kenny;
    return { ctx: world.ctx, requester, view: await getTripView(world.ctx, TRIP_ID, requester) };
  },
}));

beforeAll(() => {
  process.env.SESSION_SECRET = "test-secret-test-secret-test-secret-0123";
});

beforeEach(async () => {
  world.requester = null;
  world.ctx = (await testContext({ withItems: false })).ctx;
});

const idle: IdeaState = { status: null, error: null, undo: null, day: null };
const form = (values: Record<string, string>) => {
  const data = new FormData();
  data.set("tripId", TRIP_ID);
  for (const [name, value] of Object.entries(values)) data.set(name, value);
  return data;
};
const ctx = () => {
  if (!world.ctx) throw new Error("no test context");
  return world.ctx;
};
const add = async (title: string, where = "Shenzhen") => {
  await ideaAction(idle, form({ intent: "add", title, where }));
  return present((await listIdeas(ctx(), TRIP_ID, kenny)).find((i) => i.title === title));
};
const present = <T>(value: T | undefined): T => {
  if (value === undefined) throw new Error("missing");
  return value;
};

describe("the Ideas page actions", () => {
  it("adds an idea and says where it went", async () => {
    expect(await ideaAction(idle, form({ intent: "add", title: "Buy gold", where: "Shenzhen" }))).toEqual({ status: "Added to ideas for Shenzhen.", error: null, undo: null, day: null });
    expect((await ideaAction(idle, form({ intent: "add", title: "Try the beer" }))).status).toBe("Added to ideas.");
  });

  it("says what was wrong instead of failing, when the idea is empty", async () => {
    expect((await ideaAction(idle, form({ intent: "add", title: "" }))).error).toBe("Say what the idea is, in 200 characters or fewer.");
  });

  it("marks done with an Undo that is Not done, and deletes with an Undo that brings it back", async () => {
    const idea = await add("Buy gold");
    const done = await ideaAction(idle, form({ intent: "done", ideaId: idea.id }));
    expect(done).toEqual({ status: "Marked Buy gold as done.", error: null, undo: { intent: "notdone", ideaId: idea.id }, day: null });
    expect((await ideaAction(idle, form({ intent: "notdone", ideaId: idea.id }))).status).toBe("Buy gold is back on the list.");
    const dropped = await ideaAction(idle, form({ intent: "drop", ideaId: idea.id }));
    expect(dropped).toEqual({ status: "Deleted Buy gold.", error: null, undo: { intent: "restore", ideaId: idea.id }, day: null });
    expect(await listIdeas(ctx(), TRIP_ID, kenny)).toEqual([]);
    await ideaAction(idle, form({ intent: "restore", ideaId: idea.id }));
    expect(await listIdeas(ctx(), TRIP_ID, kenny)).toHaveLength(1);
  });

  it("deletes a done idea, and its Undo puts it back in Done, not on the open list", async () => {
    const idea = await add("Buy gold");
    await ideaAction(idle, form({ intent: "done", ideaId: idea.id }));
    const deleted = await ideaAction(idle, form({ intent: "drop", ideaId: idea.id }));
    expect(deleted).toEqual({ status: "Deleted Buy gold.", error: null, undo: { intent: "restore", ideaId: idea.id }, day: null });
    expect(await listIdeas(ctx(), TRIP_ID, kenny)).toEqual([]);
    const back = await ideaAction(idle, form({ intent: "restore", ideaId: idea.id }));
    expect(back).toEqual({ status: "Buy gold is back in Done.", error: null, undo: null, day: null });
    expect((await listIdeas(ctx(), TRIP_ID, kenny)).map((i) => i.state)).toEqual(["done"]);
  });

  it("says the open idea is back on the list after the Undo of a delete", async () => {
    const idea = await add("Buy gold");
    await ideaAction(idle, form({ intent: "drop", ideaId: idea.id }));
    expect((await ideaAction(idle, form({ intent: "restore", ideaId: idea.id }))).status).toBe("Buy gold is back on the list.");
    expect((await listIdeas(ctx(), TRIP_ID, kenny)).map((i) => i.state)).toEqual(["open"]);
  });

  it("spends the idea change limit on a delete, so too many deletes are told to wait", async () => {
    const idea = await add("Buy gold");
    let last = idle;
    for (let i = 0; i < 70; i += 1) last = await ideaAction(idle, form({ intent: "drop", ideaId: idea.id }));
    expect(last.error).toBe("Too many changes just now. Wait a minute and try again.");
  });

  it("makes an only me idea through the form that nobody else is shown, and a specific one for the people picked", async () => {
    await ideaAction(idle, form({ intent: "add", title: "Ring shopping", where: "Shenzhen", visibility: "only_me" }));
    const picked = new FormData();
    picked.set("tripId", TRIP_ID);
    picked.set("intent", "add");
    picked.set("title", "Dinner for two");
    picked.set("visibility", "specific");
    picked.append("visibleTo", USERS.jacob.id);
    await ideaAction(idle, picked);
    expect((await listIdeas(ctx(), TRIP_ID, kenny)).map((i) => i.title).sort()).toEqual(["Dinner for two", "Ring shopping"]);
    expect((await listIdeas(ctx(), TRIP_ID, jacob)).map((i) => i.title)).toEqual(["Dinner for two"]);
    const rows = await ctx().db.select().from(t.ideas);
    expect(rows.find((r) => r.title === "Ring shopping")).toMatchObject({ visibility: "only_me", visibleToUserIds: [] });
    expect(rows.find((r) => r.title === "Dinner for two")).toMatchObject({ visibility: "specific", visibleToUserIds: [USERS.jacob.id] });
  });

  it("keeps an idea shared with everyone when the form says nothing about who sees it, and refuses a visibility it does not know", async () => {
    await ideaAction(idle, form({ intent: "add", title: "Buy gold" }));
    expect(present((await ctx().db.select().from(t.ideas))[0]).visibility).toBe("everyone");
    await expect(ideaAction(idle, form({ intent: "add", title: "x", visibility: "world" }))).rejects.toThrow();
  });

  it("says to add a date for a time with no date, and keeps nothing", async () => {
    expect((await ideaAction(idle, form({ intent: "add", title: "Massage", time: "14:00" }))).error).toBe("Add a date for that time.");
    expect(await listIdeas(ctx(), TRIP_ID, kenny)).toEqual([]);
  });

  it("lets an edit clear the place and the note", async () => {
    await ideaAction(idle, form({ intent: "add", title: "Massage", where: "Tianyuan Foot Spa, Luohu, Shenzhen", note: "Ask for Ms Lin" }));
    const idea = present((await listIdeas(ctx(), TRIP_ID, kenny))[0]);
    await ideaAction(idle, form({ intent: "edit", ideaId: idea.id, title: "Massage", where: "", note: "" }));
    expect(present((await listIdeas(ctx(), TRIP_ID, kenny))[0])).toMatchObject({ title: "Massage", city: null, location: null, note: "" });
  });

  it("saves an edit", async () => {
    const idea = await add("Buy gold");
    expect((await ideaAction(idle, form({ intent: "edit", ideaId: idea.id, title: "Buy gold bars", where: "Shenzhen" }))).status).toBe("Saved.");
    expect(present((await listIdeas(ctx(), TRIP_ID, kenny))[0]).title).toBe("Buy gold bars");
  });

  it("schedules an idea into a plan and says which one", async () => {
    const idea = await add("Buy gold");
    const result = await ideaAction(idle, form({ intent: "schedule", ideaId: idea.id, title: "Buy gold", city: "Shenzhen", date: "2026-12-08", startTime: "14:00", endTime: "15:00" }));
    expect(result).toEqual({ status: "Added Buy gold to Tue Dec 8, 2:00pm.", error: null, undo: null, day: "2026-12-08" });
    expect(await listIdeas(ctx(), TRIP_ID, kenny)).toEqual([]);
    expect((await getTripView(ctx(), TRIP_ID, kenny)).items.map((i) => i.title)).toEqual(["Buy gold"]);
  });

  it("says what is wrong with a schedule that ends before it starts, and keeps the idea open and unscheduled", async () => {
    const idea = await add("Buy gold");
    const result = await ideaAction(idle, form({ intent: "schedule", ideaId: idea.id, title: "Buy gold", city: "Shenzhen", date: "2026-12-08", startTime: "15:00", endTime: "14:00" }));
    expect(result.status).toBeNull();
    expect(result.error).toBeTruthy();
    expect((await listIdeas(ctx(), TRIP_ID, kenny)).map((i) => i.state)).toEqual(["open"]);
    expect((await getTripView(ctx(), TRIP_ID, kenny)).items).toEqual([]);
  });

  it("says it already changed, not an error page, when the idea was acted on elsewhere", async () => {
    const idea = await add("Buy gold");
    await ideaAction(idle, form({ intent: "done", ideaId: idea.id }));
    expect((await ideaAction(idle, form({ intent: "done", ideaId: idea.id }))).error).toBe("That idea already changed. Reload the page.");
  });

  it("adds an idea to the day it was offered under, with the date from the form body only", async () => {
    const idea = await add("Buy gold");
    const result = await ideaAction(idle, form({ intent: "schedule", ideaId: idea.id, title: "Buy gold", city: "Shenzhen", date: "2026-12-09", startTime: "09:00" }));
    expect(result).toEqual({ status: "Added Buy gold to Wed Dec 9, 9:00am.", error: null, undo: null, day: "2026-12-09" });
    const plan = present((await getTripView(ctx(), TRIP_ID, kenny)).items.find((i) => i.title === "Buy gold"));
    expect(localDateKey(plan.start)).toBe("2026-12-09");
  });

  it("makes the plan from the stored idea, not from title, note, city or place fields posted with the form", async () => {
    await ideaAction(idle, form({ intent: "add", title: "Massage", where: "Tianyuan Foot Spa, Luohu, Shenzhen", note: "Ask for Ms Lin" }));
    const idea = present((await listIdeas(ctx(), TRIP_ID, kenny))[0]);
    const result = await ideaAction(idle, form({ intent: "schedule", ideaId: idea.id, title: "Changed", note: "Changed note", city: "Tokyo", place: "Elsewhere", date: "2026-12-09", startTime: "10:00" }));
    expect(result.status).toBe("Added Massage to Wed Dec 9, 10:00am.");
    const plan = present((await getTripView(ctx(), TRIP_ID, kenny)).items[0]);
    expect(plan).toMatchObject({ title: "Massage", location: { name: "Tianyuan Foot Spa, Luohu, Shenzhen", city: "Shenzhen" } });
    expect(plan.notes).toContain("Ask for Ms Lin");
  });

  it("asks for a day and a start time, and writes nothing, when either is missing or not a date and time", async () => {
    const idea = await add("Buy gold");
    const bad: Record<string, string>[] = [{ startTime: "09:00" }, { date: "2026-12-09" }, { date: "next week", startTime: "09:00" }, { date: "2026-12-09", startTime: "9am" }, { date: "2026-12-09", startTime: "09:00", endTime: "late" }];
    for (const fields of bad) {
      const result = await ideaAction(idle, form({ intent: "schedule", ideaId: idea.id, title: "Buy gold", city: "Shenzhen", ...fields }));
      expect(result.error).toBe("Pick a day and a start time.");
    }
    expect((await listIdeas(ctx(), TRIP_ID, kenny)).map((i) => i.state)).toEqual(["open"]);
    expect((await getTripView(ctx(), TRIP_ID, kenny)).items).toEqual([]);
  });

  it("answers that it changed since, and writes nothing, for an idea that is done or deleted by now", async () => {
    const done = await add("Buy gold");
    await ideaAction(idle, form({ intent: "done", ideaId: done.id }));
    const gone = await add("Massage");
    await ideaAction(idle, form({ intent: "drop", ideaId: gone.id }));
    for (const idea of [done, gone]) {
      const result = await ideaAction(idle, form({ intent: "schedule", ideaId: idea.id, title: idea.title, city: "Shenzhen", date: "2026-12-09", startTime: "09:00" }));
      expect(result).toEqual({ status: null, error: "That changed since. Nothing was done.", undo: null, day: null });
    }
    expect((await getTripView(ctx(), TRIP_ID, kenny)).items).toEqual([]);
  });

  it("refuses a viewer and writes nothing", async () => {
    const idea = await add("Buy gold");
    const viewerId = "00000000-0000-4000-8000-0000000000c3";
    await ctx().db.insert(t.users).values({ id: viewerId, email: "mom@example.test", name: "Mom", homeZone: "America/New_York" });
    await ctx().db.insert(t.memberships).values({ tripId: TRIP_ID, userId: viewerId, role: "viewer" });
    world.requester = { kind: "member", userId: viewerId, homeZone: "America/New_York" };
    const result = await ideaAction(idle, form({ intent: "schedule", ideaId: idea.id, title: "Buy gold", city: "Shenzhen", date: "2026-12-09", startTime: "09:00" }));
    expect(result.status).toBeNull();
    expect(result.error).toBeTruthy();
    world.requester = null;
    expect((await listIdeas(ctx(), TRIP_ID, kenny)).map((i) => i.state)).toEqual(["open"]);
    expect((await getTripView(ctx(), TRIP_ID, kenny)).items).toEqual([]);
  });

  it("refuses an intent it does not know and a trip id that is not an id", async () => {
    await expect(ideaAction(idle, form({ intent: "explode" }))).rejects.toThrow();
    await expect(ideaAction(idle, form({ intent: "add", title: "x", tripId: "../x" }))).rejects.toThrow();
  });
});
