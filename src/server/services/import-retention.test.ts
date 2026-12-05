import { eq, ne } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";
import { present } from "@/testing/present";
import { frozenNow } from "@/testing/clock";
import { fixture, TRIP_ID } from "@/fixtures/december-trip";
import * as t from "../db/schema";
import { importPayloadSchema } from "../crypto/schemas";
import { openJson } from "../crypto/sealed";
import { settleDecidedImports } from "../crypto/backfill";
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

describe("the deploy step strips entries decided before deciding stripped the payload", () => {
  async function decidedBeforeThisChange(count: number) {
    const env = await testContext({ withItems: false });
    const events = [0, 2, 3, 4].slice(0, count + 1).map((i) => ({ ...present(fixture.calendarEvents[i]), description: DESCRIPTION, location: "1 Retention Road, Tokyo" }));
    await importCalendarEvents(env.ctx, TRIP_ID, kenny, events, { source: "google_calendar", label: "k" });
    const entries = (await listInbox(env.ctx, TRIP_ID, kenny)).map((e) => present(e));
    const waiting = present(entries[count]);
    const old = entries.slice(0, count);
    for (const entry of old) await env.db.update(t.importedItems).set({ state: "approved", decidedAt: frozenNow() }).where(eq(t.importedItems.id, entry.id));
    const sealedOf = async (id: string) => present((await env.db.select().from(t.importedItems).where(eq(t.importedItems.id, id)))[0]).sealed;
    return { env, old, waiting, sealedOf };
  }

  it("strips every old decided entry, in batches, leaves waiting entries byte for byte, and a second pass writes nothing", async () => {
    const { env, old, waiting, sealedOf } = await decidedBeforeThisChange(3);
    for (const entry of old) expect(JSON.stringify(await storedPayload(env, entry.id))).toContain("SETTLE99");
    const waitingBefore = await sealedOf(waiting.id);

    expect(await settleDecidedImports(env.db, 2)).toEqual({ settled: 3, skipped: 0 });

    for (const entry of old) {
      const payload = await storedPayload(env, entry.id);
      expect(payload.raw).toEqual([]);
      expect(payload.unparsed).toEqual([]);
      expect(payload.proposed.private).toEqual([]);
      expect(payload.proposed.notes).toBe("");
      expect(payload.proposed.location).toBeNull();
      expect(payload.proposed.title).toBe(entry.proposed.title);
    }
    const decidedRows = JSON.stringify(await env.db.select().from(t.importedItems).where(ne(t.importedItems.id, waiting.id)));
    expect(decidedRows).not.toContain("SETTLE99");
    expect(decidedRows).not.toContain("Retention Road");
    expect(await sealedOf(waiting.id)).toBe(waitingBefore);
    expect((await storedPayload(env, waiting.id)).unparsed).toEqual([UNREADABLE]);

    const settledOnce = await Promise.all(old.map((e) => sealedOf(e.id)));
    expect(await settleDecidedImports(env.db, 2)).toEqual({ settled: 0, skipped: 0 });
    expect(await Promise.all(old.map((e) => sealedOf(e.id)))).toEqual(settledOnce);
  });

  it("leaves an entry decided through the inbox as it is", async () => {
    const { env, entry } = await importedEntry();
    await discardEntry(env.ctx, TRIP_ID, entry.id, kenny);
    expect(await settleDecidedImports(env.db)).toEqual({ settled: 0, skipped: 0 });
  });

  it("skips a row that will not open, logs only its id, and still strips the rest", async () => {
    const { env, old, sealedOf } = await decidedBeforeThisChange(3);
    const [bad, ...good] = old;
    const broken = "k1.not-a-real-envelope.SETTLE99.Retention-Road";
    await env.db.update(t.importedItems).set({ sealed: broken }).where(eq(t.importedItems.id, present(bad).id));
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      expect(await settleDecidedImports(env.db, 1)).toEqual({ settled: 2, skipped: 1 });
      const lines = logged.mock.calls.map((c) => c.map(String).join(" "));
      expect(lines).toEqual([`Skipped inbox entry ${present(bad).id}: its stored record did not open`]);
    } finally {
      logged.mockRestore();
    }
    expect(await sealedOf(present(bad).id)).toBe(broken);
    for (const entry of good) expect(JSON.stringify(await storedPayload(env, entry.id))).not.toContain("SETTLE99");
  });
});
