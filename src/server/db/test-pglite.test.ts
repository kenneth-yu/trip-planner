import { sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { seedFixtureTrip } from "../seed";
import * as t from "./schema";
import { claimPgliteForTest, TABLES } from "./test-pglite";

const tableRows = z.array(z.object({ table_name: z.string() }));

describe("the PGlite database shared by the tests in a file", () => {
  it("empties every table the migrations create", async () => {
    const db = await claimPgliteForTest();
    const result = z.object({ rows: tableRows }).parse(await db.execute(sql`select table_name from information_schema.tables where table_schema = current_schema() and table_type = 'BASE TABLE'`));
    expect([...TABLES].sort()).toEqual(result.rows.map((row) => row.table_name).sort());
  });

  it("is seeded by one test", async () => {
    const db = await claimPgliteForTest();
    await seedFixtureTrip(db);
    expect((await db.select().from(t.trips)).length).toBe(1);
  });

  it("starts the next test with no rows left from the one before", async () => {
    const db = await claimPgliteForTest();
    expect(await db.select().from(t.trips)).toEqual([]);
    expect(await db.select().from(t.users)).toEqual([]);
  });

  it("gives a second database in the same test its own instance", async () => {
    const first = await claimPgliteForTest();
    await seedFixtureTrip(first);
    const second = await claimPgliteForTest();
    expect(second).not.toBe(first);
    expect(await second.select().from(t.trips)).toEqual([]);
    expect((await first.select().from(t.trips)).length).toBe(1);
  });
});
