import { z } from "zod";
import { describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { fixture, TRAVELERS, TRIP_ID, USERS } from "@/fixtures/december-trip";
import { present } from "@/testing/present";
import { entriesOfValues, itemToFormValues } from "@/domain/import/item-form";
import type { ProposedItem } from "@/domain/import/proposal";
import type { CalendarEvent } from "@/domain/import/calendar-event";
import { jacob, kenny, testContext } from "../testing";
import { createMcpServer } from "../mcp/server";
import { createAssistantToken, resolveAssistantToken } from "./assistant-service";
import { exportUserData } from "./export-service";
import { listActivityLines, undoActivity, UndoRefused } from "./activity-service";
import { decideEdited, importCalendarEvents, listInbox } from "./inbox-service";
import { addTraveler } from "./traveler-service";
import { deleteAccount } from "./deletion-service";
import { getTripView, requireAggregate, updateItem } from "./trip-service";
import type { ServiceContext } from "./context";

const events: CalendarEvent[] = fixture.calendarEvents;
const TextContent = z.array(z.object({ type: z.literal("text"), text: z.string() }));

async function nh159Id(ctx: ServiceContext): Promise<string> {
  return present((await getTripView(ctx, TRIP_ID, kenny)).items.find((i) => i.flight?.flightNumber === "NH159")).id;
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

function formOf(proposed: ProposedItem, travelers: { id: string; name: string }[], kept: Parameters<typeof itemToFormValues>[2]) {
  const { problems, ...rest } = proposed;
  const item = { ...rest, id: "entry", tripId: TRIP_ID, visibility: "everyone" as const, visibleToUserIds: [], showAsBusy: false, booked: true, flags: problems, deadlines: [], createdBy: null, updatedBy: null, createdAt: "", updatedAt: "" };
  return entriesOfValues(itemToFormValues(item, travelers.filter((t) => proposed.travelerIds.includes(t.id)), kept));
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
    expect(out).toContain("NH159");
    expect(out).not.toContain("PLACEHOLDER_A");
  });

  it("the activity log does not say booking details changed when only someone else's code changed, and Undo cannot revert it", async () => {
    const { ctx } = await testContext();
    const id = await nh159Id(ctx);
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

  it("an imported entry's code is shown only to the person who imported it, and approving it keeps the code", async () => {
    const { ctx } = await testContext({ withItems: false });
    await importCalendarEvents(ctx, TRIP_ID, jacob, [{ ...events[0], description: "Confirmation: ZZTOP99 seat 12A." }], { source: "google_calendar", label: "Jacob", travelerIds: [TRAVELERS.jacob] });
    const [mine] = await listInbox(ctx, TRIP_ID, jacob);
    expect(JSON.stringify(mine)).toContain("ZZTOP99");
    const [theirs] = await listInbox(ctx, TRIP_ID, kenny);
    expect(JSON.stringify(theirs)).not.toContain("ZZTOP99");
    expect(theirs.unparsed).toEqual([]);
    expect(theirs.kept.shared || theirs.kept.travelers.length > 0).toBe(true);
    const view = await getTripView(ctx, TRIP_ID, kenny);
    const result = await decideEdited(ctx, TRIP_ID, theirs.id, kenny, "add", formOf(theirs.proposed, view.travelers, theirs.kept));
    expect(result.ok).toBe(true);
    const saved = present((await requireAggregate(ctx.db, TRIP_ID)).items[0]);
    expect(saved.private.some((p) => p.confirmationCode === "ZZTOP99")).toBe(true);
    expect(JSON.stringify(await getTripView(ctx, TRIP_ID, kenny))).not.toContain("ZZTOP99");
    expect(JSON.stringify(await getTripView(ctx, TRIP_ID, jacob))).toContain("ZZTOP99");
  });

  it("a no-account traveler's code is seen by the member who added it, and passes to the owner when that member deletes their account", async () => {
    const { ctx } = await testContext();
    const maya = await addTraveler(ctx, TRIP_ID, jacob, "Maya Yu");
    const id = await nh159Id(ctx);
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
  });
});
