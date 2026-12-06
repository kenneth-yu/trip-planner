import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import * as t from "../db/schema";
import { TRIP_ID, USERS, fixture, fixtureUuid, FIXTURE_TODAY_MS } from "@/fixtures/december-trip";
import { present } from "@/testing/present";
import type { Requester } from "@/domain/types";
import { personalView, perspectives, withNames } from "@/domain/people/personal";
import { allFindings, type Finding } from "@/domain/checks/checks";
import { kenny, testContext } from "../testing";
import { createTrip, getTripView, quickAddItem } from "./trip-service";
import { approveEntry, importCalendarEvents, importProposals, listInbox } from "./inbox-service";
import { applyCheckFix } from "./smarts-service";
import { loadChecks } from "./check-service";
import { undoActivity } from "./activity-service";
import { loadAttention } from "../attention";
import type { ServiceContext } from "./context";

const lwin: Requester = { kind: "member", userId: USERS.lwin.id, homeZone: USERS.lwin.homeZone };
const LWIN_TRAVELER = fixtureUuid(2, 31);

async function withLwin() {
  const world = await testContext({ withItems: false });
  await world.db.insert(t.users).values({ id: USERS.lwin.id, name: USERS.lwin.name, email: USERS.lwin.email }).onConflictDoNothing();
  await world.db.insert(t.memberships).values({ tripId: TRIP_ID, userId: USERS.lwin.id, role: "editor" });
  await world.db.insert(t.travelers).values({ id: LWIN_TRAVELER, tripId: TRIP_ID, name: USERS.lwin.name, userId: USERS.lwin.id });
  return world;
}

const flight = (n: string, from: string, to: string, depart: string, arrive: string, travelers?: string[]) => ({ type: "flight" as const, flightNumber: n, fromAirport: from, toAirport: to, departLocal: depart, arriveLocal: arrive, ...(travelers ? { travelers } : {}) });

async function asiaTrip(ctx: ServiceContext) {
  await quickAddItem(ctx, TRIP_ID, kenny, flight("CX 562", "HND", "HKG", "2026-12-10T08:50", "2026-12-10T13:25", ["Kenneth", "Jacob"]));
  await quickAddItem(ctx, TRIP_ID, kenny, flight("NH 860", "HKG", "HND", "2026-12-14T14:50", "2026-12-14T19:55", ["Kenneth", "Jacob"]));
  await quickAddItem(ctx, TRIP_ID, lwin, flight("CX 736", "BKK", "HKG", "2026-12-11T10:25", "2026-12-11T14:15"));
  await quickAddItem(ctx, TRIP_ID, lwin, flight("CX 737", "HKG", "BKK", "2026-12-13T09:40", "2026-12-13T11:35"));
}

describe("adding defaults: flights to you, stays and plans to the group, always visible to everyone", () => {
  it("tags a flight to the member who adds it and stores a stay for everyone with no travelers", async () => {
    const { ctx } = await withLwin();
    const own = await quickAddItem(ctx, TRIP_ID, lwin, flight("CX 736", "BKK", "HKG", "2026-12-11T10:25", "2026-12-11T14:15"));
    expect(own.travelerIds).toEqual([LWIN_TRAVELER]);
    expect(own.visibility).toBe("everyone");
    const stay = await quickAddItem(ctx, TRIP_ID, lwin, { type: "stay", name: "Cordis, 555 Shanghai Street", address: "555 Shanghai Street, Hong Kong", checkInDate: "2026-12-10", checkOutDate: "2026-12-13" });
    expect(stay.travelerIds).toEqual([]);
    expect(stay.visibility).toBe("everyone");
    const named = await quickAddItem(ctx, TRIP_ID, kenny, { type: "plan", title: "Hiking, Dragon's Back", city: "Hong Kong", startLocal: "2026-12-12T10:00", travelers: ["Kenneth", "Jacob"] });
    expect(named.travelerIds).toHaveLength(2);
  });

  it("a stay added on a solo trip stays the group's when someone joins later", async () => {
    const { ctx, db } = await withLwin();
    const solo = await createTrip(ctx, { id: USERS.lwin.id, name: USERS.lwin.name }, "Bangkok first");
    const stay = await quickAddItem(ctx, solo, lwin, { type: "stay", name: "Sample Rooms Silom", address: "Bangkok", checkInDate: "2026-12-08", checkOutDate: "2026-12-11" });
    const own = await quickAddItem(ctx, solo, lwin, flight("TG 628", "BKK", "HKG", "2026-12-11T10:25", "2026-12-11T14:15"));
    expect(stay.travelerIds).toEqual([]);
    expect(own.travelerIds).toHaveLength(1);
    await db.insert(t.memberships).values({ tripId: solo, userId: USERS.kenny.id, role: "editor" });
    await db.insert(t.travelers).values({ id: fixtureUuid(2, 32), tripId: solo, name: USERS.kenny.name, userId: USERS.kenny.id });
    const mine = personalView(await getTripView(ctx, solo, kenny)).mine;
    expect(mine.items.map((i) => i.id)).toEqual([stay.id]);
  });

  it("an approved import defaults the same way, from the member who imported it", async () => {
    const { ctx } = await withLwin();
    const all = (await getTripView(ctx, TRIP_ID, lwin)).travelers.map((x) => x.id);
    const base = { startIsEstimated: false, endIsEstimated: false, location: null, notes: "", status: "confirmed" as const, problems: [], private: [], deadlines: [], travelerIds: all };
    await importProposals(ctx, TRIP_ID, lwin, [
      { ...base, type: "flight", title: "CX 736", start: { at: "2026-12-11T03:25:00.000Z", zone: "Asia/Bangkok" }, end: { at: "2026-12-11T06:15:00.000Z", zone: "Asia/Hong_Kong" }, flight: { flightNumber: "CX 736", fromAirport: "BKK", toAirport: "HKG" } },
      { ...base, type: "plan", title: "Temple Street", start: { at: "2026-12-12T12:00:00.000Z", zone: "Asia/Hong_Kong" }, end: { at: "2026-12-12T13:00:00.000Z", zone: "Asia/Hong_Kong" } },
    ], { source: "email", label: "Pasted email" });
    for (const entry of await listInbox(ctx, TRIP_ID, lwin)) await approveEntry(ctx, TRIP_ID, entry.id, lwin);
    const items = (await getTripView(ctx, TRIP_ID, lwin)).items;
    expect(present(items.find((i) => i.type === "flight")).travelerIds).toEqual([LWIN_TRAVELER]);
    expect(present(items.find((i) => i.type === "plan")).travelerIds).toEqual([]);
    expect(items.every((i) => i.visibility === "everyone")).toBe(true);
  });
});

describe("an import approved by someone else stays the importer's", () => {
  const cx736 = { type: "flight" as const, title: "CX 736", startIsEstimated: false, endIsEstimated: false, location: null, notes: "", status: "confirmed" as const, problems: [], deadlines: [], start: { at: "2026-12-11T03:25:00.000Z", zone: "Asia/Bangkok" }, end: { at: "2026-12-11T06:15:00.000Z", zone: "Asia/Hong_Kong" }, flight: { flightNumber: "CX 736", fromAirport: "BKK", toAirport: "HKG" } };

  it("Lwin's assistant proposes CX 736 with a shared code, Kenny approves, and the flight and code stay Lwin's", async () => {
    const { ctx } = await withLwin();
    await importProposals(ctx, TRIP_ID, lwin, [{ ...cx736, travelerIds: [], private: [{ travelerId: null, confirmationCode: "PLACEHOLDER_LWIN_CODE" }] }], { source: "assistant", label: "Lwin's assistant" });
    for (const entry of await listInbox(ctx, TRIP_ID, kenny)) await approveEntry(ctx, TRIP_ID, entry.id, kenny);
    const forKenny = present((await getTripView(ctx, TRIP_ID, kenny)).items.find((i) => i.title === "CX 736"));
    expect(forKenny.travelerIds).toEqual([LWIN_TRAVELER]);
    expect(JSON.stringify(forKenny)).not.toContain("PLACEHOLDER_LWIN_CODE");
    const forLwin = present((await getTripView(ctx, TRIP_ID, lwin)).items.find((i) => i.title === "CX 736"));
    expect(JSON.stringify(forLwin.private)).toContain("PLACEHOLDER_LWIN_CODE");
  });

  it("a calendar import that names every traveler goes to the importer, not the approver", async () => {
    const { ctx } = await withLwin();
    const all = (await getTripView(ctx, TRIP_ID, lwin)).travelers.map((x) => x.id);
    await importCalendarEvents(ctx, TRIP_ID, lwin, [fixture.calendarEvents[0]], { source: "google_calendar", label: "Lwin", travelerIds: all });
    for (const entry of await listInbox(ctx, TRIP_ID, kenny)) await approveEntry(ctx, TRIP_ID, entry.id, kenny);
    const flights = (await getTripView(ctx, TRIP_ID, kenny)).items.filter((i) => i.type === "flight");
    expect(flights.length).toBeGreaterThan(0);
    for (const f of flights) expect(f.travelerIds).toEqual([LWIN_TRAVELER]);
  });

  it("an importer with no traveler of their own gets a flight stored for everyone, never the approver", async () => {
    const { ctx, db } = await withLwin();
    await db.delete(t.travelers).where(eq(t.travelers.id, LWIN_TRAVELER));
    await importProposals(ctx, TRIP_ID, lwin, [{ ...cx736, travelerIds: [], private: [] }], { source: "assistant", label: "Lwin's assistant" });
    for (const entry of await listInbox(ctx, TRIP_ID, kenny)) await approveEntry(ctx, TRIP_ID, entry.id, kenny);
    expect(present((await getTripView(ctx, TRIP_ID, kenny)).items.find((i) => i.title === "CX 736")).travelerIds).toEqual([]);
  });
});

describe("view link visitors see only group items", () => {
  it("never shows a first name or a one-line summary for someone's own flight", async () => {
    const { ctx } = await withLwin();
    await asiaTrip(ctx);
    const visitor = await getTripView(ctx, TRIP_ID, { kind: "link", homeZone: "Europe/London" });
    const personal = personalView(withNames(visitor));
    expect(personal.others).toEqual([]);
    const titles = JSON.stringify(personal.mine.items.map((i) => [i.title, i.flight?.flightNumber]));
    expect(titles).toContain("CX736");
    for (const name of ["Lwin", "Kenneth", "Jacob"]) expect(titles).not.toContain(name);
  });
});

describe("checks run in your own view", () => {
  it("a check on items only Lwin is on goes to Lwin, and shows on that item's page for anyone", async () => {
    const { ctx } = await withLwin();
    await asiaTrip(ctx);
    await quickAddItem(ctx, TRIP_ID, lwin, { type: "plan", title: "Lunch, Kam's Roast Goose", city: "Hong Kong", startLocal: "2026-12-11T14:30", travelers: ["Lwin"] });
    const kennyView = await getTripView(ctx, TRIP_ID, kenny);
    const lwinView = await getTripView(ctx, TRIP_ID, lwin);
    const tight = (findings: { kind: string }[]) => findings.filter((f) => f.kind === "tight_connection").length;
    expect(tight((await loadAttention(ctx, lwinView, lwin)).findings)).toBe(1);
    expect(tight((await loadAttention(ctx, kennyView, kenny)).findings)).toBe(0);
    const cx736 = present(kennyView.items.find((i) => i.flight?.flightNumber === "CX736"));
    expect(tight((await loadAttention(ctx, kennyView, kenny, cx736)).findings)).toBe(1);
  });

  it("gives no gap warnings before someone arrives", async () => {
    const { ctx } = await withLwin();
    await asiaTrip(ctx);
    const lwinView = await getTripView(ctx, TRIP_ID, lwin);
    const nights = allFindings(personalView(lwinView).mine, { nowMs: FIXTURE_TODAY_MS }).filter((f) => f.kind === "nowhere_to_sleep").map((f) => f.sentence);
    expect(nights).toEqual(["Nowhere booked for the night of Dec 11 in Hong Kong.", "Nowhere booked for the night of Dec 12 in Hong Kong."]);
  });
});

describe("I'm staying here", () => {
  it("adds you to a stay you can see, with Undo", async () => {
    const { ctx, db } = await withLwin();
    await asiaTrip(ctx);
    const stay = await quickAddItem(ctx, TRIP_ID, kenny, { type: "stay", name: "Cordis, 555 Shanghai Street", address: "Hong Kong", checkInDate: "2026-12-11", checkOutDate: "2026-12-14", travelers: ["Kenneth", "Jacob"] });
    await db.update(t.activity).set({ at: new Date("2026-11-30T00:00:00Z") }).where(eq(t.activity.itemId, stay.id));
    const view = await getTripView(ctx, TRIP_ID, lwin);
    const mine = personalView(view).mine;
    const found = present((await loadChecks(ctx, mine, lwin)).open.find((f) => f.kind === "nowhere_to_sleep"));
    expect(found.actions.fixes[0]).toMatchObject({ kind: "apply", label: "I'm staying here: Cordis, 555 Shanghai Street" });
    const applied = await applyCheckFix(ctx, view, lwin, found.anchor, 0);
    expect(applied.done).toBe("You're staying at Cordis, 555 Shanghai Street now.");
    const after = present((await getTripView(ctx, TRIP_ID, lwin)).items.find((i) => i.id === stay.id));
    expect(after.travelerIds).toEqual([]);
    expect(personalView(await getTripView(ctx, TRIP_ID, lwin)).mine.items.some((i) => i.id === stay.id)).toBe(true);
    await undoActivity(ctx, TRIP_ID, lwin, present(applied.undoActivityId));
    const undone = present((await getTripView(ctx, TRIP_ID, lwin)).items.find((i) => i.id === stay.id));
    expect(undone.travelerIds).toHaveLength(2);
    expect(undone.travelerIds).not.toContain(LWIN_TRAVELER);
  });

  it("is offered only in your own view, never on someone else's nights or item page", async () => {
    const { ctx } = await withLwin();
    await asiaTrip(ctx);
    const stay = await quickAddItem(ctx, TRIP_ID, kenny, { type: "stay", name: "Cordis, 555 Shanghai Street", address: "Hong Kong", checkInDate: "2026-12-11", checkOutDate: "2026-12-14", travelers: ["Kenneth", "Jacob"] });
    const kennyView = await getTripView(ctx, TRIP_ID, kenny);
    const labels = (findings: Finding[]) => findings.filter((f) => f.kind === "nowhere_to_sleep").map((f) => f.actions.fixes.map((x) => x.label));
    const lwinsPerspective = present([...perspectives(kennyView)].find((p) => p.perspective.travelerIds.includes(LWIN_TRAVELER)));
    expect(labels(allFindings(lwinsPerspective, { nowMs: FIXTURE_TODAY_MS }))).toEqual([["Add a stay"], ["Add a stay"]]);
    const cx736 = present(kennyView.items.find((i) => i.flight?.flightNumber === "CX736"));
    const onLwinsPage = labels((await loadAttention(ctx, kennyView, kenny, cx736)).findings);
    expect(onLwinsPage).toEqual([["Add a stay"], ["Add a stay"]]);
    const lwinView = await getTripView(ctx, TRIP_ID, lwin);
    const own = present((await loadChecks(ctx, personalView(lwinView).mine, lwin)).open.find((f) => f.kind === "nowhere_to_sleep"));
    expect(own.actions.fixes[0]).toMatchObject({ kind: "apply", op: { type: "joinStay", itemId: stay.id, travelerId: LWIN_TRAVELER } });
  });

  it("never offers a stay hidden from you", async () => {
    const { ctx } = await withLwin();
    await asiaTrip(ctx);
    await quickAddItem(ctx, TRIP_ID, kenny, { type: "stay", name: "Secret hotel", address: "Hong Kong", checkInDate: "2026-12-11", checkOutDate: "2026-12-14", travelers: ["Kenneth", "Jacob"] }, { visibility: "only_me" });
    const mine = personalView(await getTripView(ctx, TRIP_ID, lwin)).mine;
    const found = present((await loadChecks(ctx, mine, lwin)).open.find((f) => f.kind === "nowhere_to_sleep"));
    expect(found.actions.fixes.map((f) => f.label)).toEqual(["Add a stay"]);
    expect(JSON.stringify(found)).not.toContain("Secret hotel");
  });
});
