import { z } from "zod";
import { describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { TRAVELERS, TRIP_ID, USERS } from "@/fixtures/december-trip";
import { present } from "@/testing/present";
import { jacob, kenny, testContext } from "../testing";
import { createMcpServer } from "../mcp/server";
import { createAssistantToken, resolveAssistantToken } from "./assistant-service";
import { exportUserData } from "./export-service";
import { listActivityLines, undoActivity, UndoRefused } from "./activity-service";
import { addTraveler } from "./traveler-service";
import { removeMember } from "./sharing-service";
import { deleteAccount } from "./deletion-service";
import { getTripView, requireAggregate, updateItem } from "./trip-service";
import { importCalendarEvents } from "./inbox-service";
import { listActivity } from "../repo/activity-repo";
import { openJson } from "../crypto/sealed";
import { importPayloadSchema } from "../crypto/schemas";
import * as t from "../db/schema";
import { fixture } from "@/fixtures/december-trip";
import type { CalendarEvent } from "@/domain/import/calendar-event";
import type { ServiceContext } from "./context";

const TextContent = z.array(z.object({ type: z.literal("text"), text: z.string() }));

async function nh147Id(ctx: ServiceContext): Promise<string> {
  return present((await getTripView(ctx, TRIP_ID, kenny)).items.find((i) => i.flight?.flightNumber === "NH147")).id;
}

async function getTripText(ctx: ServiceContext, userId: string): Promise<string> {
  const { token } = await createAssistantToken(ctx, userId, { label: "Claude" });
  const who = present(await resolveAssistantToken(ctx, token));
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createMcpServer(ctx, who).connect(serverSide);
  const client = new Client({ name: "test-assistant", version: "1.0.0" });
  await client.connect(clientSide);
  const result = await client.callTool({ name: "get_trip", arguments: { trip_id: TRIP_ID } });
  return TextContent.parse(result.content).map((c) => c.text).join("\n");
}

describe("WP-69: codes travel only to their owner", () => {
  it("the data export carries your own codes only", async () => {
    const { ctx } = await testContext();
    const kennys = JSON.stringify(await exportUserData(ctx, USERS.kenny.id));
    const jacobs = JSON.stringify(await exportUserData(ctx, USERS.jacob.id));
    expect(kennys).toContain("PLACEHOLDER_A");
    expect(kennys).not.toContain("PLACEHOLDER_B");
    expect(jacobs).toContain("PLACEHOLDER_B");
    expect(jacobs).not.toContain("PLACEHOLDER_A");
    expect(kennys).not.toContain("addedBy");
  });

  it("the assistant's get_trip never carries someone else's code", async () => {
    const { ctx } = await testContext();
    const out = await getTripText(ctx, USERS.jacob.id);
    expect(out).toContain("NH147");
    expect(out).not.toContain("PLACEHOLDER_A");
  });

  it("the activity log does not say booking details changed when only someone else's code changed, and Undo cannot revert it", async () => {
    const { ctx } = await testContext();
    const id = await nh147Id(ctx);
    const stored = present((await requireAggregate(ctx.db, TRIP_ID)).items.find((i) => i.id === id));
    await updateItem(ctx, TRIP_ID, id, kenny, { private: stored.private.map((p) => (p.travelerId === TRAVELERS.kenny ? { ...p, addedBy: undefined, confirmationCode: "PLACEHOLDER_NEW" } : { ...p, addedBy: undefined })) });
    const jacobs = await listActivityLines(ctx, TRIP_ID, jacob);
    expect(JSON.stringify(jacobs)).not.toContain("PLACEHOLDER");
    expect(jacobs.lines.some((l) => l.itemId === id && l.changed.includes("booking details"))).toBe(false);
    const kennys = await listActivityLines(ctx, TRIP_ID, kenny);
    const line = present(kennys.lines.find((l) => l.itemId === id && l.kind === "updated"));
    expect(line.changed).toContain("booking details");
    const error = await undoActivity(ctx, TRIP_ID, jacob, line.id).then(
      () => null,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(UndoRefused);
    expect(String(error)).not.toContain("PLACEHOLDER");
    const after = present((await requireAggregate(ctx.db, TRIP_ID)).items.find((i) => i.id === id));
    expect(after.private.find((p) => p.travelerId === TRAVELERS.kenny)?.confirmationCode).toBe("PLACEHOLDER_NEW");
  });

  it("a no-account traveler's code is seen by the member who added it and passes to the owner when that member deletes their account, while the member's own code is deleted", async () => {
    const { ctx } = await testContext();
    const maya = await addTraveler(ctx, TRIP_ID, jacob, "Maya Young");
    const id = await nh147Id(ctx);
    const stored = present((await requireAggregate(ctx.db, TRIP_ID)).items.find((i) => i.id === id));
    await updateItem(ctx, TRIP_ID, id, jacob, {
      travelerIds: [...stored.travelerIds, maya.id],
      private: [...stored.private.map((p) => ({ ...p, addedBy: undefined })), { travelerId: maya.id, confirmationCode: "PLACEHOLDER_MAYA" }],
    });
    expect(JSON.stringify(await getTripView(ctx, TRIP_ID, jacob))).toContain("PLACEHOLDER_MAYA");
    expect(JSON.stringify(await getTripView(ctx, TRIP_ID, kenny))).not.toContain("PLACEHOLDER_MAYA");
    expect((await requireAggregate(ctx.db, TRIP_ID)).items.find((i) => i.id === id)?.private.some((p) => p.travelerId === TRAVELERS.kenny && p.confirmationCode === "PLACEHOLDER_A")).toBe(true);
    expect((await deleteAccount(ctx, USERS.jacob.id, { removeHiddenItemsInSharedTrips: true })).blockedBy).toEqual([]);
    expect(JSON.stringify(await getTripView(ctx, TRIP_ID, kenny))).toContain("PLACEHOLDER_MAYA");
    const left = JSON.stringify((await requireAggregate(ctx.db, TRIP_ID)).items);
    expect(left).not.toContain("PLACEHOLDER_B");
    expect(left).toContain("PLACEHOLDER_A");
  });

  it("a member removed from the trip takes their own code with them, and the owner gets only the codes they added for travelers with no account", async () => {
    const { ctx } = await testContext();
    const maya = await addTraveler(ctx, TRIP_ID, jacob, "Maya Young");
    const id = await nh147Id(ctx);
    const stored = present((await requireAggregate(ctx.db, TRIP_ID)).items.find((i) => i.id === id));
    const jacobRow = present(stored.private.find((p) => p.travelerId === TRAVELERS.jacob));
    await updateItem(ctx, TRIP_ID, id, jacob, {
      travelerIds: [...stored.travelerIds, maya.id],
      private: [...stored.private.map((p) => ({ ...p, addedBy: undefined })), { travelerId: maya.id, confirmationCode: "PLACEHOLDER_MAYA" }],
    });
    await removeMember(ctx, TRIP_ID, kenny, USERS.jacob.id);
    const after = present((await requireAggregate(ctx.db, TRIP_ID)).items.find((i) => i.id === id));
    expect(JSON.stringify(after)).not.toContain("PLACEHOLDER_B");
    expect(after.private.find((p) => p.travelerId === TRAVELERS.jacob)?.seat).toBe(jacobRow.seat);
    expect(after.private.find((p) => p.travelerId === TRAVELERS.kenny)?.confirmationCode).toBe("PLACEHOLDER_A");
    expect(JSON.stringify(await getTripView(ctx, TRIP_ID, kenny))).toContain("PLACEHOLDER_MAYA");
    expect(JSON.stringify(await getTripView(ctx, TRIP_ID, kenny))).not.toContain("PLACEHOLDER_B");
  });

  async function renameThenUndoAfter(leave: (ctx: ServiceContext) => Promise<unknown>) {
    const { ctx } = await testContext();
    const id = await nh147Id(ctx);
    await updateItem(ctx, TRIP_ID, id, kenny, { title: "NH147 renamed" });
    await leave(ctx);
    const rename = present((await listActivityLines(ctx, TRIP_ID, kenny)).lines.find((l) => l.itemId === id && l.kind === "updated"));
    await undoActivity(ctx, TRIP_ID, kenny, rename.id);
    const stored = JSON.stringify((await requireAggregate(ctx.db, TRIP_ID)).items);
    expect(stored).toContain("PLACEHOLDER_A");
    expect(stored).not.toContain("PLACEHOLDER_B");
    expect(JSON.stringify(await listActivity(ctx.db, TRIP_ID))).not.toContain("PLACEHOLDER_B");
    expect(JSON.stringify(await getTripView(ctx, TRIP_ID, kenny))).not.toContain("PLACEHOLDER_B");
  }

  it("Undo never brings back the code of a member who was removed", async () => {
    await renameThenUndoAfter((ctx) => removeMember(ctx, TRIP_ID, kenny, USERS.jacob.id));
  });

  it("Undo never brings back the code of a member who deleted their account", async () => {
    await renameThenUndoAfter((ctx) => deleteAccount(ctx, USERS.jacob.id, { removeHiddenItemsInSharedTrips: true }));
  });

  it("a removed member's imports lose their codes, raw text and unread lines", async () => {
    const { ctx } = await testContext({ withItems: false });
    const events: CalendarEvent[] = fixture.calendarEvents;
    await importCalendarEvents(ctx, TRIP_ID, jacob, [{ ...events[0], description: "Confirmation: ZZTOP99 seat 12A." }], { source: "google_calendar", label: "Jacob", travelerIds: [TRAVELERS.jacob] });
    await removeMember(ctx, TRIP_ID, kenny, USERS.jacob.id);
    const rows = await ctx.db.select().from(t.importedItems);
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      const payload = openJson(present(row.sealed), importPayloadSchema, "import", row.id);
      expect(JSON.stringify(payload)).not.toContain("ZZTOP99");
      expect(payload.raw).toEqual([]);
      expect(payload.unparsed).toEqual([]);
    }
  });
});
