import { describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { present } from "@/testing/present";
import { TRAVELERS, TRIP_ID, USERS } from "@/fixtures/december-trip";
import { editPatch, entriesOfValues, itemToFormValues, parseEditForm, type FormEntries } from "@/domain/import/item-form";
import { inputToProposal, InputProblem } from "@/domain/import/quick-add";
import { AccessDenied } from "@/domain/visibility/project";
import type { VisibleItem } from "@/domain/visibility/project";
import * as t from "../db/schema";
import type { Db } from "../db/client";
import { FakeGoogleCalendar } from "../google/calendar-api";
import { jacob, kenny, testContext } from "../testing";
import { enableMirror, syncTripMirrors } from "./mirror-service";
import { getTripView, keptCodesOn, NotFound, quickAddItem, removeItem, requireAggregate, updateItem } from "./trip-service";
import { savePrivateRows } from "../repo/trip-repo";
import type { ServiceContext } from "./context";
import type { Requester } from "@/domain/types";

const CODE = "PLACEHOLDER_NH147";
const NOTE = "Gate code 0000";

async function flightOf(ctx: ServiceContext, who: Requester, number: string): Promise<VisibleItem> {
  const view = await getTripView(ctx, TRIP_ID, who);
  return present(view.items.find((i) => i.flight?.flightNumber === number));
}

async function titled(ctx: ServiceContext, who: Requester, title: string): Promise<VisibleItem> {
  const view = await getTripView(ctx, TRIP_ID, who);
  return present(view.items.find((i) => i.title === title));
}

async function submit(ctx: ServiceContext, who: Requester, item: VisibleItem, change: (entries: FormEntries) => FormEntries) {
  const view = await getTripView(ctx, TRIP_ID, who);
  const travelers = view.travelers.filter((x) => item.travelerIds.includes(x.id));
  const kept = await keptCodesOn(ctx, TRIP_ID, who, item.id);
  const entries = change(entriesOfValues(itemToFormValues(item, travelers, kept)));
  const parsed = parseEditForm(entries, { travelerIds: item.travelerIds, previous: item.private, codesKept: kept.shared || kept.travelers.length > 0 });
  if (!parsed.ok) return { ok: false as const, errors: parsed.errors };
  const proposal = inputToProposal({ ...parsed.input, travelers: item.travelerIds }, view.travelers, { homeZone: "America/New_York" });
  const patch = editPatch(item, proposal, parsed.private);
  if (Object.keys(patch).length) await updateItem(ctx, TRIP_ID, item.id, who, patch);
  return { ok: true as const, patch };
}

const codesIn = (item: VisibleItem) => item.private.flatMap((p) => (p.confirmationCode ? [p.confirmationCode] : []));

const set = (entries: FormEntries, key: string, value: string): FormEntries => [...entries.filter(([k]) => k !== key), [key, value]];

async function outcome(work: Promise<unknown>): Promise<unknown> {
  try {
    await work;
    return null;
  } catch (error) {
    return error;
  }
}

async function storedText(db: Db): Promise<string> {
  const [items, privates, activity, events] = await Promise.all([
    db.select().from(t.items),
    db.select().from(t.itemPrivate),
    db.select().from(t.activity),
    db.select().from(t.mirrorEvents),
  ]);
  return JSON.stringify({ items, privates, activity, events }, (key, value) => (key === "sealed" ? "ciphertext" : value));
}

describe("editing codes and seats", () => {
  it("lets an editor set their own code and seat, and Kenny then sees both seats but only his own code", async () => {
    const { ctx } = await testContext();
    const nh147 = await flightOf(ctx, jacob, "NH147");
    const result = await submit(ctx, jacob, nh147, (e) => set(set(e, `seat:${TRAVELERS.jacob}`, "14B"), `code:${TRAVELERS.jacob}`, CODE));
    expect(result.ok).toBe(true);
    const seen = await flightOf(ctx, kenny, "NH147");
    const seats = Object.fromEntries(seen.private.flatMap((p) => (p.seat ? [[p.travelerId, p.seat]] : [])));
    expect(seats).toEqual({ [TRAVELERS.kenny]: "41F", [TRAVELERS.jacob]: "14B" });
    expect(codesIn(seen)).toEqual(["PLACEHOLDER_A"]);
    expect(codesIn(await flightOf(ctx, jacob, "NH147"))).toEqual([CODE]);
  });

  it("stores one shared code once when every traveler gives the same", async () => {
    const { ctx } = await testContext();
    const hotel = await titled(ctx, kenny, "Hotel Kikyo Asakusa");
    await submit(ctx, kenny, hotel, (e) => set(set(set(e, "booked", "yes"), `code:${TRAVELERS.kenny}`, CODE), `code:${TRAVELERS.jacob}`, CODE));
    const seen = await titled(ctx, kenny, "Hotel Kikyo Asakusa");
    expect(seen.private.filter((p) => p.confirmationCode === CODE)).toEqual([expect.objectContaining({ travelerId: null })]);
    expect((await titled(ctx, jacob, "Hotel Kikyo Asakusa")).private.map((p) => p.confirmationCode)).toEqual([CODE]);
  });

  it("clears a seat that was emptied instead of storing a blank", async () => {
    const { ctx } = await testContext();
    const nh147 = await flightOf(ctx, kenny, "NH147");
    await submit(ctx, kenny, nh147, (e) => set(e, `seat:${TRAVELERS.jacob}`, ""));
    const seen = await flightOf(ctx, kenny, "NH147");
    expect(seen.private.find((p) => p.travelerId === TRAVELERS.jacob)?.seat).toBeUndefined();
    expect(seen.private.find((p) => p.travelerId === TRAVELERS.kenny)?.seat).toBe("41F");
  });

  it("changes nothing for an untouched save", async () => {
    const { ctx, db } = await testContext();
    const nh147 = await flightOf(ctx, kenny, "NH147");
    const before = (await db.select().from(t.activity)).length;
    const result = await submit(ctx, kenny, nh147, (e) => e);
    expect(result).toEqual({ ok: true, patch: {} });
    expect((await db.select().from(t.activity)).length).toBe(before);
  });

  it("keeps the flags on a save that changes no time or place and clears them when the time changes", async () => {
    const { ctx } = await testContext({ withItems: false });
    const stay = await quickAddItem(ctx, TRIP_ID, kenny, { type: "stay", name: "Hotel Test", city: "Tokyo", checkInDate: "2026-12-02", checkOutDate: "2026-12-04" });
    const flagged = (await getTripView(ctx, TRIP_ID, kenny)).items.find((i) => i.id === stay.id);
    expect(present(flagged).startIsEstimated).toBe(true);
    const view = await getTripView(ctx, TRIP_ID, kenny);
    const item = present(view.items.find((i) => i.id === stay.id));
    await submit(ctx, kenny, item, (e) => set(e, "phone", "+81 0000"));
    const afterPhone = present((await getTripView(ctx, TRIP_ID, kenny)).items.find((i) => i.id === stay.id));
    expect(afterPhone.startIsEstimated).toBe(true);
    expect(afterPhone.private[0].phone).toBe("+81 0000");
    await submit(ctx, kenny, afterPhone, (e) => set(set(e, "checkInTime", "16:30"), "checkInEdited", "1"));
    const afterTime = present((await getTripView(ctx, TRIP_ID, kenny)).items.find((i) => i.id === stay.id));
    expect(afterTime.startIsEstimated).toBe(false);
  });

  it("moves free text notes out of the plaintext column into the sealed row", async () => {
    const { ctx, db } = await testContext({ withItems: false });
    const plan = await quickAddItem(ctx, TRIP_ID, kenny, { type: "plan", title: "Dinner", city: "Tokyo", startLocal: "2026-12-02T19:00", notes: NOTE });
    expect(JSON.stringify(await db.select().from(t.items))).toContain(NOTE);
    const item = await titled(ctx, kenny, "Dinner");
    await submit(ctx, kenny, item, (e) => set(e, "phone", "+81 1111"));
    expect(JSON.stringify(await db.select().from(t.items))).not.toContain(NOTE);
    expect(present((await getTripView(ctx, TRIP_ID, kenny)).items.find((i) => i.id === plan.id)).private[0].notes).toBe(NOTE);
  });

  it("never leaves the code or notes in plaintext in items, activity, private rows or mirror events", async () => {
    const { ctx, db } = await testContext();
    const nh147 = await flightOf(ctx, kenny, "NH147");
    await submit(ctx, kenny, nh147, (e) => set(set(set(e, `code:${TRAVELERS.kenny}`, CODE), `code:${TRAVELERS.jacob}`, CODE), "notes", NOTE));
    const text = await storedText(db);
    expect(text).not.toContain(CODE);
    expect(text).not.toContain(NOTE);
    expect(text).not.toContain("14B");
  });

  it("rejects an edit that names a traveler who is not on the item", async () => {
    const { ctx } = await testContext();
    const nh147 = await flightOf(ctx, kenny, "NH147");
    const foreign = "00000000-0000-4000-8000-00000000dead";
    const result = await submit(ctx, kenny, nh147, (e) => [...e, [`seat:${foreign}`, "1A"]]);
    expect(result.ok).toBe(false);
    await expect(updateItem(ctx, TRIP_ID, nh147.id, kenny, { private: [{ travelerId: foreign, seat: "1A" }] })).rejects.toThrow(InputProblem);
    await expect(updateItem(ctx, TRIP_ID, nh147.id, kenny, { travelerIds: [foreign] })).rejects.toThrow(InputProblem);
  });

  it("drops keys outside the patch and refuses over long or negative values", async () => {
    const { ctx } = await testContext();
    const nh147 = await flightOf(ctx, kenny, "NH147");
    const smuggled = { title: "NH147 renamed", createdBy: USERS.jacob.id, tripId: "x", id: "y", private: [] };
    const updated = await updateItem(ctx, TRIP_ID, nh147.id, kenny, smuggled);
    expect([updated.id, updated.tripId, updated.createdBy]).toEqual([nh147.id, TRIP_ID, (await flightOf(ctx, kenny, "NH147")).createdBy ?? ""]);
    const row = { travelerId: null };
    await expect(updateItem(ctx, TRIP_ID, nh147.id, kenny, { private: [{ ...row, confirmationCode: "x".repeat(61) }] })).rejects.toThrow(InputProblem);
    await expect(updateItem(ctx, TRIP_ID, nh147.id, kenny, { private: [{ ...row, notes: "x".repeat(4001) }] })).rejects.toThrow(InputProblem);
    await expect(updateItem(ctx, TRIP_ID, nh147.id, kenny, { private: [{ ...row, price: { amount: "-5", currency: "USD" } }] })).rejects.toThrow(InputProblem);
  });

  it("refuses a viewer, a link visitor and a stranger", async () => {
    const { ctx, db } = await testContext();
    const nh147 = await flightOf(ctx, kenny, "NH147");
    const viewerId = "00000000-0000-4000-8000-0000000000aa";
    await db.insert(t.users).values({ id: viewerId, name: "Viewer Person", email: "viewer@example.test" });
    await db.insert(t.memberships).values({ tripId: TRIP_ID, userId: viewerId, role: "viewer" });
    const strangerId = "00000000-0000-4000-8000-0000000000bb";
    await db.insert(t.users).values({ id: strangerId, name: "Stranger", email: "stranger@example.test" });
    const patch = { private: [{ travelerId: null, confirmationCode: CODE }] };
    for (const who of [
      { kind: "member" as const, userId: viewerId, homeZone: "America/New_York" },
      { kind: "link" as const, homeZone: "America/New_York" },
      { kind: "member" as const, userId: strangerId, homeZone: "America/New_York" },
    ]) {
      await expect(updateItem(ctx, TRIP_ID, nh147.id, who, patch)).rejects.toThrow(AccessDenied);
      await expect(removeItem(ctx, TRIP_ID, nh147.id, who)).rejects.toThrow(AccessDenied);
    }
  });

  it("answers Kenny on Jacob's only me item exactly as it answers an unknown id", async () => {
    const { ctx } = await testContext({ withItems: false });
    const secret = await quickAddItem(ctx, TRIP_ID, jacob, { type: "plan", title: "Ring shopping", city: "Hong Kong", startLocal: "2026-12-05T20:00", endLocal: "2026-12-05T21:00" }, { visibility: "only_me" });
    const unknown = "00000000-0000-4000-8000-0000000000cc";
    const ofHidden = await outcome(updateItem(ctx, TRIP_ID, secret.id, kenny, { title: "Found" }));
    const ofMissing = await outcome(updateItem(ctx, TRIP_ID, unknown, kenny, { title: "Found" }));
    expect(ofHidden).toBeInstanceOf(NotFound);
    expect(ofHidden).toEqual(ofMissing);
    const removedHidden = await outcome(removeItem(ctx, TRIP_ID, secret.id, kenny));
    const removedMissing = await outcome(removeItem(ctx, TRIP_ID, unknown, kenny));
    expect(removedHidden).toEqual(removedMissing);
  });
});

describe("deleting an item", () => {
  it("removes the item, its private rows and its deadlines and logs one sealed deleted row", async () => {
    const { ctx, db } = await testContext();
    const stay = await titled(ctx, kenny, "Hotel Kikyo Asakusa");
    const flight = await flightOf(ctx, kenny, "NH147");
    await removeItem(ctx, TRIP_ID, stay.id, kenny);
    await removeItem(ctx, TRIP_ID, flight.id, kenny);
    for (const id of [stay.id, flight.id]) {
      expect(await db.select().from(t.items).where(eq(t.items.id, id))).toHaveLength(0);
      expect(await db.select().from(t.itemPrivate).where(eq(t.itemPrivate.itemId, id))).toHaveLength(0);
      expect(await db.select().from(t.deadlines).where(eq(t.deadlines.itemId, id))).toHaveLength(0);
    }
    const deleted = (await db.select().from(t.activity)).filter((a) => a.action === "deleted");
    expect(deleted).toHaveLength(2);
    for (const row of deleted) {
      expect(row.sealed).not.toBeNull();
      expect(row.before).toBeNull();
    }
    const remaining = (await getTripView(ctx, TRIP_ID, kenny)).items.map((i) => i.id);
    expect(remaining).not.toContain(stay.id);
    expect(remaining).not.toContain(flight.id);
  });

  it("leaves no item and no private rows whichever of a delete and an update wins the lock", async () => {
    const { ctx, db } = await testContext();
    const flight = await flightOf(ctx, kenny, "NH147");
    const [removed, updated] = await Promise.allSettled([removeItem(ctx, TRIP_ID, flight.id, kenny), updateItem(ctx, TRIP_ID, flight.id, jacob, { title: "Late edit" })]);
    expect(removed.status).toBe("fulfilled");
    if (updated.status === "rejected") expect(updated.reason).toBeInstanceOf(NotFound);
    expect(await db.select().from(t.items).where(eq(t.items.id, flight.id))).toHaveLength(0);
    expect(await db.select().from(t.itemPrivate).where(eq(t.itemPrivate.itemId, flight.id))).toHaveLength(0);
    expect(await db.select().from(t.deadlines).where(eq(t.deadlines.itemId, flight.id))).toHaveLength(0);
    await expect(removeItem(ctx, TRIP_ID, flight.id, kenny)).rejects.toThrow(NotFound);
  });

  it("answers NotFound to an update that arrives after the delete and never re-creates the item", async () => {
    const { ctx, db } = await testContext();
    const flight = await flightOf(ctx, kenny, "NH147");
    await removeItem(ctx, TRIP_ID, flight.id, kenny);
    await expect(updateItem(ctx, TRIP_ID, flight.id, jacob, { title: "Late edit" })).rejects.toThrow(NotFound);
    expect(await db.select().from(t.items).where(eq(t.items.id, flight.id))).toHaveLength(0);
  });

  it("clears an inbox match instead of failing when the item is deleted", async () => {
    const { ctx, db } = await testContext();
    const flight = await flightOf(ctx, kenny, "NH147");
    await removeItem(ctx, TRIP_ID, flight.id, kenny);
    expect((await db.select().from(t.importedItems)).every((i) => i.matchItemId !== flight.id)).toBe(true);
  });
});

describe("the calendar mirror after edits and deletes", () => {
  it("keeps codes, seats and phone out of Google, and drops the event on delete", async () => {
    const google = new FakeGoogleCalendar();
    const env = await testContext({ overrides: { googleFor: async () => google } });
    env.ctx.onTripChanged = async (tripId) => {
      await syncTripMirrors(env.ctx, tripId);
    };
    await enableMirror(env.ctx, TRIP_ID, USERS.kenny.id);
    const nh147 = await flightOf(env.ctx, kenny, "NH147");
    await submit(env.ctx, kenny, nh147, (e) => set(set(set(e, `code:${TRAVELERS.kenny}`, CODE), `code:${TRAVELERS.jacob}`, CODE), "phone", "+81 5550000"));
    const body = JSON.stringify(google.allEvents());
    for (const secret of [CODE, "+81 5550000", "14B", "41F"]) expect(body).not.toContain(secret);
    expect(google.allEvents().some((e) => e.summary?.includes("NH147"))).toBe(true);
    await removeItem(env.ctx, TRIP_ID, nh147.id, kenny);
    expect(google.allEvents().some((e) => e.summary?.includes("NH147"))).toBe(false);
    expect((await env.db.select().from(t.mirrorEvents)).filter((row) => row.key.includes(nh147.id))).toHaveLength(0);
  });
});


describe("WP-69: saving never wipes a code the editor cannot see", () => {
  const storedRow = async (ctx: ServiceContext, itemId: string, travelerId: string) => {
    const rows = (await requireAggregate(ctx.db, TRIP_ID)).items.find((i) => i.id === itemId)?.private.filter((p) => p.travelerId === travelerId) ?? [];
    return rows.length ? Object.assign({}, ...rows.map((row) => Object.fromEntries(Object.entries(row).filter(([, v]) => v !== undefined)))) : undefined;
  };

  it("Jacob saves NH147 without seeing Kenny's code, and Kenny's code is unchanged", async () => {
    const { ctx } = await testContext();
    const nh147 = await flightOf(ctx, jacob, "NH147");
    expect(nh147.private.map((p) => [p.travelerId, p.confirmationCode])).toEqual([
      [TRAVELERS.kenny, undefined],
      [TRAVELERS.jacob, "PLACEHOLDER_B"],
    ]);
    const result = await submit(ctx, jacob, nh147, (e) => set(e, `seat:${TRAVELERS.kenny}`, "31A"));
    expect(result.ok).toBe(true);
    expect(await storedRow(ctx, nh147.id, TRAVELERS.kenny)).toMatchObject({ seat: "31A", confirmationCode: "PLACEHOLDER_A", addedBy: USERS.kenny.id });
    expect(codesIn(await flightOf(ctx, kenny, "NH147"))).toEqual(["PLACEHOLDER_A"]);
  });

  it("a code sent for someone else's hidden code never overwrites it, from the form or straight to the service", async () => {
    const { ctx } = await testContext();
    const nh147 = await flightOf(ctx, jacob, "NH147");
    await submit(ctx, jacob, nh147, (e) => set(e, `code:${TRAVELERS.kenny}`, "OVERWRITE1"));
    expect((await storedRow(ctx, nh147.id, TRAVELERS.kenny))?.confirmationCode).toBe("PLACEHOLDER_A");
    await updateItem(ctx, TRIP_ID, nh147.id, jacob, { private: [{ travelerId: TRAVELERS.kenny, confirmationCode: "OVERWRITE2", bookingReference: "REF2" }] });
    expect(await storedRow(ctx, nh147.id, TRAVELERS.kenny)).toMatchObject({ confirmationCode: "PLACEHOLDER_A" });
    expect((await storedRow(ctx, nh147.id, TRAVELERS.kenny))?.bookingReference).toBeUndefined();
    await updateItem(ctx, TRIP_ID, nh147.id, jacob, { private: [] });
    expect(await storedRow(ctx, nh147.id, TRAVELERS.kenny)).toMatchObject({ confirmationCode: "PLACEHOLDER_A" });
    expect(await storedRow(ctx, nh147.id, TRAVELERS.jacob)).toBeUndefined();
  });

  it("editing your own code still works and leaves the other code alone", async () => {
    const { ctx } = await testContext();
    const nh147 = await flightOf(ctx, kenny, "NH147");
    await submit(ctx, kenny, nh147, (e) => set(e, `code:${TRAVELERS.kenny}`, "NEWCODE1"));
    expect((await storedRow(ctx, nh147.id, TRAVELERS.kenny))?.confirmationCode).toBe("NEWCODE1");
    expect((await storedRow(ctx, nh147.id, TRAVELERS.jacob))?.confirmationCode).toBe("PLACEHOLDER_B");
    expect(codesIn(await flightOf(ctx, jacob, "NH147"))).toEqual(["PLACEHOLDER_B"]);
  });

  it("your own code stays yours when the other traveler's field is not on your form", async () => {
    const { ctx } = await testContext();
    const nh147 = await flightOf(ctx, kenny, "NH147");
    await submit(ctx, kenny, nh147, (e) => set(e, `code:${TRAVELERS.kenny}`, "ONLYMINE1"));
    expect((await flightOf(ctx, jacob, "NH147")).private.some((p) => p.confirmationCode === "ONLYMINE1")).toBe(false);
  });

  it("the edit form names whose code is kept instead of showing a field", async () => {
    const { ctx } = await testContext();
    const nh147 = await flightOf(ctx, jacob, "NH147");
    const view = await getTripView(ctx, TRIP_ID, jacob);
    const values = itemToFormValues(nh147, view.travelers, await keptCodesOn(ctx, TRIP_ID, jacob, nh147.id));
    expect(values.kept).toEqual({ travelerIds: [TRAVELERS.kenny], shared: false, lines: ["Kenneth's code is kept. Only Kenneth can see it."] });
    expect(Object.keys(values.fields).filter((k) => k.startsWith("code:"))).toEqual([`code:${TRAVELERS.jacob}`]);
  });

  const rawRows = async (ctx: ServiceContext, itemId: string, travelerId: string) => (await ctx.db.select().from(t.itemPrivate).where(and(eq(t.itemPrivate.itemId, itemId), eq(t.itemPrivate.travelerId, travelerId)))).length;

  it("Kenny sets Jacob's seat, Jacob's form still shows his code, and saving keeps it in one row", async () => {
    const { ctx } = await testContext();
    const asKenny = await flightOf(ctx, kenny, "NH147");
    expect((await submit(ctx, kenny, asKenny, (e) => set(e, `seat:${TRAVELERS.jacob}`, "33K"))).ok).toBe(true);
    expect(await rawRows(ctx, asKenny.id, TRAVELERS.jacob)).toBe(1);
    expect(await storedRow(ctx, asKenny.id, TRAVELERS.jacob)).toMatchObject({ seat: "33K", confirmationCode: "PLACEHOLDER_B" });
    const asJacob = await flightOf(ctx, jacob, "NH147");
    const view = await getTripView(ctx, TRIP_ID, jacob);
    expect(itemToFormValues(asJacob, view.travelers, await keptCodesOn(ctx, TRIP_ID, jacob, asJacob.id)).fields[`code:${TRAVELERS.jacob}`]).toBe("PLACEHOLDER_B");
    expect((await submit(ctx, jacob, asJacob, (e) => set(e, "phone", "+1 555 0100"))).ok).toBe(true);
    expect(await storedRow(ctx, asKenny.id, TRAVELERS.jacob)).toMatchObject({ seat: "33K", confirmationCode: "PLACEHOLDER_B" });
  });

  it("a traveler's code already split across two rows is read as one row and saved back as one", async () => {
    const { ctx } = await testContext();
    const stored = present((await requireAggregate(ctx.db, TRIP_ID)).items.find((i) => i.flight?.flightNumber === "NH147"));
    const others = stored.private.filter((p) => p.travelerId !== TRAVELERS.jacob);
    await savePrivateRows(ctx.db, { ...stored, private: [...others, { travelerId: TRAVELERS.jacob, seat: "33K", addedBy: USERS.kenny.id }, { travelerId: TRAVELERS.jacob, confirmationCode: "PLACEHOLDER_B", addedBy: USERS.jacob.id }] });
    expect(await rawRows(ctx, stored.id, TRAVELERS.jacob)).toBe(2);
    const asJacob = await flightOf(ctx, jacob, "NH147");
    const view = await getTripView(ctx, TRIP_ID, jacob);
    expect(itemToFormValues(asJacob, view.travelers, await keptCodesOn(ctx, TRIP_ID, jacob, asJacob.id)).fields[`code:${TRAVELERS.jacob}`]).toBe("PLACEHOLDER_B");
    expect((await submit(ctx, jacob, asJacob, (e) => set(e, "phone", "+1 555 0100"))).ok).toBe(true);
    expect(await rawRows(ctx, stored.id, TRAVELERS.jacob)).toBe(1);
    expect(await storedRow(ctx, stored.id, TRAVELERS.jacob)).toMatchObject({ seat: "33K", confirmationCode: "PLACEHOLDER_B" });
    expect(codesIn(await flightOf(ctx, kenny, "NH147"))).toEqual(["PLACEHOLDER_A"]);
  });

  it("untagging Jacob keeps his code for him alone, with no hint to Kenny, until the item is deleted", async () => {
    const { ctx } = await testContext();
    const asKenny = await flightOf(ctx, kenny, "NH147");
    await updateItem(ctx, TRIP_ID, asKenny.id, kenny, { travelerIds: [TRAVELERS.kenny], private: asKenny.private.filter((p) => p.travelerId === TRAVELERS.kenny) });
    expect((await storedRow(ctx, asKenny.id, TRAVELERS.jacob))?.confirmationCode).toBe("PLACEHOLDER_B");
    const kennySees = await flightOf(ctx, kenny, "NH147");
    expect(JSON.stringify(kennySees)).not.toContain("PLACEHOLDER_B");
    const kennyKept = await keptCodesOn(ctx, TRIP_ID, kenny, asKenny.id);
    expect(kennyKept).toEqual({ travelers: [], shared: false });
    const kennyView = await getTripView(ctx, TRIP_ID, kenny);
    expect(itemToFormValues(kennySees, kennyView.travelers.filter((x) => x.id === TRAVELERS.kenny), kennyKept).kept).toBeUndefined();
    const jacobSees = await flightOf(ctx, jacob, "NH147");
    expect(codesIn(jacobSees)).toEqual(["PLACEHOLDER_B"]);
    const jacobView = await getTripView(ctx, TRIP_ID, jacob);
    const jacobForm = itemToFormValues(jacobSees, jacobView.travelers.filter((x) => x.id === TRAVELERS.kenny), await keptCodesOn(ctx, TRIP_ID, jacob, asKenny.id));
    expect(JSON.stringify(jacobForm)).not.toContain("PLACEHOLDER_B");
    expect((await submit(ctx, jacob, jacobSees, (e) => set(e, "phone", "+1 555 0100"))).ok).toBe(true);
    expect((await storedRow(ctx, asKenny.id, TRAVELERS.jacob))?.confirmationCode).toBe("PLACEHOLDER_B");
    expect((await storedRow(ctx, asKenny.id, TRAVELERS.kenny))?.confirmationCode).toBe("PLACEHOLDER_A");
    await removeItem(ctx, TRIP_ID, asKenny.id, kenny);
    expect(await ctx.db.select().from(t.itemPrivate).where(eq(t.itemPrivate.itemId, asKenny.id))).toEqual([]);
  });

  it("making it not booked goes through quietly, drops what Kenny can see and keeps Jacob's code", async () => {
    const { ctx } = await testContext();
    const nh147 = await flightOf(ctx, kenny, "NH147");
    expect(await outcome(updateItem(ctx, TRIP_ID, nh147.id, kenny, { booked: false }))).toBeNull();
    expect((await storedRow(ctx, nh147.id, TRAVELERS.kenny))?.confirmationCode).toBeUndefined();
    expect((await storedRow(ctx, nh147.id, TRAVELERS.jacob))?.confirmationCode).toBe("PLACEHOLDER_B");
    expect(JSON.stringify(await flightOf(ctx, kenny, "NH147"))).not.toContain("PLACEHOLDER");
  });
});

describe("editing a place keeps a city that still applies (WP-96)", () => {
  it("keeps Tokyo when the new address names only the country", async () => {
    const { ctx } = await testContext();
    const hotel = await titled(ctx, kenny, "Hotel Kikyo Asakusa");
    const result = await submit(ctx, kenny, hotel, (e) => set(e, "place", "2-14-3 Asakusa, Taito-ku, Japan"));
    expect(result.ok).toBe(true);
    expect((await titled(ctx, kenny, "Hotel Kikyo Asakusa")).location).toMatchObject({ address: "2-14-3 Asakusa, Taito-ku, Japan", city: "Tokyo" });
  });

  it("keeps the city when the update service gets a place with no city in the same time zone", async () => {
    const { ctx } = await testContext();
    const hotel = await titled(ctx, kenny, "Hotel Kikyo Asakusa");
    await updateItem(ctx, TRIP_ID, hotel.id, kenny, { location: { name: "Hotel Kikyo Asakusa", address: "2-14-3 Asakusa, Taito-ku, Japan" } });
    expect((await titled(ctx, kenny, "Hotel Kikyo Asakusa")).location?.city).toBe("Tokyo");
  });

  it("never stamps Tokyo on a Kyoto address sent with no city", async () => {
    const { ctx } = await testContext();
    const hotel = await titled(ctx, kenny, "Hotel Kikyo Asakusa");
    await updateItem(ctx, TRIP_ID, hotel.id, kenny, { location: { name: "Hotel Kikyo Asakusa", address: "245-2 Kurumayacho, Nakagyo-ku, Kyoto, Japan" } });
    expect((await titled(ctx, kenny, "Hotel Kikyo Asakusa")).location?.city).toBeUndefined();
  });

  it("leaves the city empty when the new address is in another time zone", async () => {
    const { ctx } = await testContext();
    const hotel = await titled(ctx, kenny, "Hotel Kikyo Asakusa");
    await updateItem(ctx, TRIP_ID, hotel.id, kenny, { location: { name: "Hotel Kikyo Asakusa", address: "12 Some Road, South Korea" } });
    expect((await titled(ctx, kenny, "Hotel Kikyo Asakusa")).location?.city).toBeUndefined();
  });

  it("takes Hong Kong from an address-only Hong Kong place", async () => {
    const { ctx } = await testContext();
    const kestrel = await titled(ctx, kenny, "Kestrel Hotel");
    await submit(ctx, kenny, kestrel, (e) => set(e, "place", "Kestrel Hotel, 42 Fife Street, Mong Kok, Kowloon, Hong Kong"));
    expect((await titled(ctx, kenny, "Kestrel Hotel")).location?.city).toBe("Hong Kong");
  });
});
