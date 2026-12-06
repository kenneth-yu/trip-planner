import { getTableName, is, sql } from "drizzle-orm";
import { PgTable } from "drizzle-orm/pg-core";
import { openPgliteDb, type Db } from "./client";
import * as schema from "./schema";
import { closeWhenDone, closeWhenFileDone } from "@/testing/test-closers";

type Opened = Awaited<ReturnType<typeof openPgliteDb>>;

export const TABLES = Object.values(schema)
  .filter((value) => is(value, PgTable))
  .map((table) => getTableName(table));

let shared: Opened | undefined;
let claimed = false;

async function emptied(db: Db): Promise<Db> {
  const list = sql.join(
    TABLES.map((name) => sql.identifier(name)),
    sql`, `,
  );
  await db.execute(sql`truncate ${list} restart identity cascade`);
  return db;
}

async function openShared(): Promise<Opened> {
  const opened = await openPgliteDb();
  closeWhenFileDone(async () => {
    if (shared === opened) shared = undefined;
    await opened.close();
  });
  return opened;
}

async function openOwn(): Promise<Db> {
  const opened = await openPgliteDb();
  closeWhenDone(opened.close);
  return opened.db;
}

export async function claimPgliteForTest(): Promise<Db> {
  if (claimed) return openOwn();
  claimed = true;
  closeWhenDone(async () => {
    claimed = false;
  });
  shared ??= await openShared();
  return emptied(shared.db);
}
