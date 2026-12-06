import { mkdir } from "node:fs/promises";
import path from "node:path";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "./schema";
import { sealLegacyRows } from "../crypto/backfill";
import { assertDataKey } from "../crypto/sealed";
import { serverEnv } from "../env";
import { keepQueryValuesOutOfErrors } from "./query-errors";

export type Schema = typeof schema;
export type Db = PgDatabase<PgQueryResultHKT, Schema>;

keepQueryValuesOutOfErrors();

const MIGRATIONS = path.join(process.cwd(), "drizzle");
const POOL_SIZE = 3;
const POOL_IDLE_MS = 10_000;

async function migratedPglite(dataDir?: string) {
  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle } = await import("drizzle-orm/pglite");
  const { migrate } = await import("drizzle-orm/pglite/migrator");
  if (dataDir) await mkdir(dataDir, { recursive: true });
  const client = new PGlite(dataDir);
  await migrate(drizzle(client, { schema }), { migrationsFolder: MIGRATIONS });
  return client;
}

let migratedSnapshot: Promise<Blob> | undefined;

export async function takeMigratedSnapshot(): Promise<Blob> {
  const template = await migratedPglite();
  const snapshot = await template.dumpDataDir("none");
  await template.close();
  return snapshot;
}

export function startFromMigratedSnapshot(snapshot: Blob): void {
  migratedSnapshot = Promise.resolve(snapshot);
}

async function migratedInMemorySnapshot(): Promise<Blob> {
  migratedSnapshot ??= takeMigratedSnapshot();
  try {
    return await migratedSnapshot;
  } catch (e) {
    migratedSnapshot = undefined;
    throw e;
  }
}

export async function openPgliteDb(dataDir?: string): Promise<{ db: Db; close: () => Promise<void> }> {
  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle } = await import("drizzle-orm/pglite");
  const client = dataDir ? await migratedPglite(dataDir) : new PGlite({ loadDataDir: await migratedInMemorySnapshot() });
  return { db: drizzle(client, { schema }), close: () => client.close() };
}

export async function createPgliteDb(dataDir?: string): Promise<Db> {
  return (await openPgliteDb(dataDir)).db;
}

export async function createPostgresDb(url: string): Promise<Db> {
  const { Pool } = await import("pg");
  const { drizzle } = await import("drizzle-orm/node-postgres");
  return drizzle(new Pool({ connectionString: url, max: POOL_SIZE, idleTimeoutMillis: POOL_IDLE_MS }), { schema });
}

declare global {
  var __tripDb: Promise<Db> | undefined;
}

async function openDb(): Promise<Db> {
  const env = serverEnv();
  assertDataKey();
  const db = env.databaseUrl
    ? await createPostgresDb(env.databaseUrl)
    : await createPgliteDb(process.env.PGLITE_DIR ?? path.join(process.cwd(), ".data", "pglite"));
  const { itemPrivate: itemPrivateCount, activity: activityCount, imported: importedCount } = await sealLegacyRows(db);
  if (itemPrivateCount + activityCount + importedCount > 0) console.error("sealed legacy rows", { itemPrivateCount, activityCount, importedCount });
  return db;
}

async function openDbOrForget(): Promise<Db> {
  try {
    return await openDb();
  } catch (e) {
    globalThis.__tripDb = undefined;
    throw e;
  }
}

export function getDb(): Promise<Db> {
  globalThis.__tripDb ??= openDbOrForget();
  return globalThis.__tripDb;
}
