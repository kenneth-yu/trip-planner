import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { present } from "@/testing/present";
import { fixture, TRIP_ID } from "@/fixtures/december-trip";
import * as t from "../db/schema";
import { importPayloadSchema } from "../crypto/schemas";
import { openJson } from "../crypto/sealed";
import { kenny, testContext } from "../testing";
import { approveEntry, decidedEntry, discardEntry, importCalendarEvents, listInbox } from "./inbox-service";

const UNREADABLE = "Free cancellation until the end of the week.";
const DESCRIPTION = `Confirmation: SETTLE99 seat 12A. ${UNREADABLE}`;
const event = { ...fixture.calendarEvents[0], description: DESCRIPTION, location: "1 Retention Road, Tokyo" };

async function importedEntry() {
  const env = await testContext({ withItems: false });
  await importCalendarEvents(env.ctx, TRIP_ID, kenny, [event], { source: "google_calendar", label: "k" });
  const [entry] = await listInbox(env.ctx, TRIP_ID, kenny);
  return { env, entry: present(entry) };
}

async function storedPayload(env: Awaited<ReturnType<typeof testContext>>, id: string) {
  const [row] = await env.db.select().from(t.importedItems).where(eq(t.importedItems.id, id));
  return openJson(present(row?.sealed), importPayloadSchema, "import", id);
}

describe("an inbox entry keeps what it read only while it waits", () => {
  it("holds the booking, its codes and the lines it could not read while pending", async () => {
    const { env, entry } = await importedEntry();
    expect(entry.unparsed).toEqual([UNREADABLE]);
    const payload = await storedPayload(env, entry.id);
    expect(payload.raw.length).toBeGreaterThan(0);
    expect(JSON.stringify(payload)).toContain("SETTLE99");
    expect(payload.unparsed).toEqual([UNREADABLE]);
  });

  it("drops the raw records, the unread lines, the codes, the notes and the address once it is approved", async () => {
    const { env, entry } = await importedEntry();
    await approveEntry(env.ctx, TRIP_ID, entry.id, kenny);
    const payload = await storedPayload(env, entry.id);
    expect(payload.raw).toEqual([]);
    expect(payload.unparsed).toEqual([]);
    expect(payload.proposed.private).toEqual([]);
    expect(payload.proposed.notes).toBe("");
    expect(payload.proposed.location).toBeNull();
    expect(payload.proposed.deadlines).toEqual([]);
    expect(payload.proposed.title).toBe(entry.proposed.title);
    const everything = JSON.stringify(await env.db.select().from(t.importedItems));
    expect(everything).not.toContain("SETTLE99");
    expect(everything).not.toContain("Retention Road");
  });

  it("drops the same things once it is discarded, and still says what was discarded", async () => {
    const { env, entry } = await importedEntry();
    await discardEntry(env.ctx, TRIP_ID, entry.id, kenny);
    const payload = await storedPayload(env, entry.id);
    expect(payload.raw).toEqual([]);
    expect(payload.unparsed).toEqual([]);
    expect(payload.proposed.private).toEqual([]);
    expect(payload.proposed.notes).toBe("");
    expect(payload.proposed.location).toBeNull();
    const decided = present(await decidedEntry(env.ctx, TRIP_ID, entry.id, kenny));
    expect(decided.state).toBe("discarded");
    expect(decided.proposed.title).toBe(entry.proposed.title);
    expect(decided.proposed.flight).toEqual(entry.proposed.flight);
  });

  it("leaves other waiting entries as they were", async () => {
    const env = await testContext({ withItems: false });
    await importCalendarEvents(env.ctx, TRIP_ID, kenny, [event, { ...fixture.calendarEvents[2], description: DESCRIPTION }], { source: "google_calendar", label: "k" });
    const [first, second] = await listInbox(env.ctx, TRIP_ID, kenny);
    await approveEntry(env.ctx, TRIP_ID, present(first).id, kenny);
    expect((await storedPayload(env, present(second).id)).unparsed).toEqual([UNREADABLE]);
  });
});
