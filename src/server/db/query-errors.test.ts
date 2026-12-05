import { inspect } from "node:util";
import { eq, sql } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { TRIP_ID } from "@/fixtures/december-trip";
import * as t from "./schema";
import { kenny, testContext } from "../testing";
import { createTrip } from "../services/trip-service";
import { QueryFailed } from "./query-errors";

const PERSONAL = "Placeholder probe trip to Grandma's at 1 Probe Lane";

async function failure(run: () => Promise<unknown>): Promise<unknown> {
  try {
    await run();
  } catch (e) {
    return e;
  }
  throw new Error("expected the query to fail");
}

const messages: string[] = [];
afterEach(() => {
  for (const message of messages.splice(0)) expect(message).toMatch(ONLY_KIND_TABLES_AND_CODE);
});

function everythingLogged(error: unknown): string {
  if (error instanceof Error) messages.push(error.message);
  return [String(error), inspect(error, { depth: 10, showHidden: true }), JSON.stringify(error), error instanceof Error ? (error.stack ?? "") : ""].join("\n");
}

const ONLY_KIND_TABLES_AND_CODE = /^A database query failed( \([0-9A-Z]{5}\))?( on (select from|insert into|update|delete from) [a-z_]+(, [a-z_]+)*)?\.$/;

describe("a failed query carries no values, so nothing typed reaches a log", () => {
  it("a failed raw query names no statement, and every message holds only kind, tables and code", async () => {
    const { db } = await testContext({ withItems: false });
    const error = await failure(() => db.execute(sql`select ${PERSONAL}::int`));
    expect(error).toBeInstanceOf(QueryFailed);
    expect(error).toMatchObject({ message: "A database query failed (22P02)." });
    expect(everythingLogged(error)).not.toContain("Probe Lane");
  });

  it("a trip name with a NUL character fails with a fixed message, without the name, the user id or the SQL", async () => {
    const { ctx } = await testContext({ withItems: false });
    const owner = { id: kenny.kind === "member" ? kenny.userId : "", name: "Kenny" };
    const error = await failure(() => createTrip(ctx, owner, `${PERSONAL}\u0000`));
    expect(error).toBeInstanceOf(QueryFailed);
    expect(error).toMatchObject({ message: "A database query failed (22021) on insert into trips." });
    const logged = everythingLogged(error);
    for (const leak of [PERSONAL, "Probe Lane", owner.id, 'insert into "trips"', "values (", "$1", "params", "Failed query"]) expect(logged, leak).not.toContain(leak);
  });

  it("a constraint failure keeps only the database's error code", async () => {
    const { db } = await testContext({ withItems: false });
    const ownerId = kenny.kind === "member" ? kenny.userId : "";
    const error = await failure(() => db.insert(t.trips).values({ id: TRIP_ID, name: PERSONAL, ownerId }));
    expect(error).toBeInstanceOf(QueryFailed);
    expect(error).toMatchObject({ name: "QueryFailed", code: "23505", message: "A database query failed (23505) on insert into trips." });
    expect(everythingLogged(error)).not.toContain("Probe Lane");
    expect(everythingLogged(error)).not.toContain(TRIP_ID);
  });

  it("a failed update is labelled an update, though drizzle tags its update builder as an insert", async () => {
    const { db } = await testContext({ withItems: false });
    const error = await failure(() => db.update(t.trips).set({ name: `${PERSONAL}\u0000` }).where(eq(t.trips.id, TRIP_ID)));
    expect(error).toBeInstanceOf(QueryFailed);
    expect(error).toMatchObject({ message: "A database query failed (22021) on update trips.", statement: { type: "update", tables: ["trips"] } });
    const logged = everythingLogged(error);
    for (const leak of [PERSONAL, "Probe Lane", TRIP_ID, 'update "trips"', "set ", "$1", "params", "Failed query"]) expect(logged, leak).not.toContain(leak);
  });

  it("a failed delete and a failed select keep their own labels", async () => {
    const { db } = await testContext({ withItems: false });
    const deleted = await failure(() => db.delete(t.trips).where(eq(t.trips.name, `${PERSONAL}\u0000`)));
    expect(deleted).toMatchObject({ message: "A database query failed (22021) on delete from trips." });
    const selected = await failure(() => db.select().from(t.trips).where(eq(t.trips.name, `${PERSONAL}\u0000`)));
    expect(selected).toMatchObject({ message: "A database query failed (22021) on select from trips." });
    expect(everythingLogged(deleted) + everythingLogged(selected)).not.toContain("Probe Lane");
  });

  it("a failure inside a transaction is rolled back and reaches the caller the same way", async () => {
    const { db } = await testContext({ withItems: false });
    const ownerId = kenny.kind === "member" ? kenny.userId : "";
    const error = await failure(() => db.transaction(async (tx) => tx.insert(t.trips).values({ id: TRIP_ID, name: PERSONAL, ownerId })));
    expect(error).toBeInstanceOf(QueryFailed);
    expect(error).toMatchObject({ message: "A database query failed (23505) on insert into trips." });
    expect(everythingLogged(error)).not.toContain("Probe Lane");
  });
});
