import { and, asc, eq, gt, isNotNull, isNull, ne, or } from "drizzle-orm";
import type { Db } from "../db/client";
import * as t from "../db/schema";
import { importPayloadSchema } from "./schemas";
import { openJson, sealJson } from "./sealed";
import { settledImport } from "./settled-import";

export interface BackfillCounts {
  itemPrivate: number;
  activity: number;
  imported: number;
}

export async function sealLegacyRows(db: Db): Promise<BackfillCounts> {
  const itemPrivate = await db.transaction(async (tx) => {
    const rows = await tx.select({ id: t.itemPrivate.id, data: t.itemPrivate.data }).from(t.itemPrivate).where(isNotNull(t.itemPrivate.data));
    for (const row of rows) {
      await tx.update(t.itemPrivate).set({ sealed: sealJson(row.data, "item_private", row.id), data: null }).where(eq(t.itemPrivate.id, row.id));
    }
    return rows.length;
  });
  const activity = await db.transaction(async (tx) => {
    const rows = await tx
      .select({ id: t.activity.id, before: t.activity.before, after: t.activity.after })
      .from(t.activity)
      .where(isNull(t.activity.sealed));
    for (const row of rows) {
      await tx
        .update(t.activity)
        .set({ sealed: sealJson({ before: row.before ?? null, after: row.after ?? null }, "activity", row.id), before: null, after: null })
        .where(eq(t.activity.id, row.id));
    }
    return rows.length;
  });
  const imported = await db.transaction(async (tx) => {
    const rows = await tx
      .select({ id: t.importedItems.id, raw: t.importedItems.raw, proposed: t.importedItems.proposed })
      .from(t.importedItems)
      .where(or(isNotNull(t.importedItems.raw), isNotNull(t.importedItems.proposed)));
    for (const row of rows) {
      await tx
        .update(t.importedItems)
        .set({ sealed: sealJson({ raw: row.raw ?? [], proposed: row.proposed, unparsed: [] }, "import", row.id), raw: null, proposed: null })
        .where(eq(t.importedItems.id, row.id));
    }
    return rows.length;
  });
  return { itemPrivate, activity, imported };
}

export interface SettleCounts {
  settled: number;
  skipped: number;
}

export const SETTLE_BATCH = 200;

function settledVersion(sealed: string, entryId: string): string | null {
  const payload = openJson(sealed, importPayloadSchema, "import", entryId);
  const next = importPayloadSchema.parse(JSON.parse(JSON.stringify(settledImport(payload))));
  return JSON.stringify(next) === JSON.stringify(payload) ? null : sealJson(next, "import", entryId);
}

export async function settleDecidedImports(db: Db, batchSize = SETTLE_BATCH): Promise<SettleCounts> {
  const counts: SettleCounts = { settled: 0, skipped: 0 };
  let after: string | null = null;
  for (;;) {
    const decided = and(ne(t.importedItems.state, "pending"), isNotNull(t.importedItems.sealed));
    const rows: { id: string; sealed: string | null }[] = await db
      .select({ id: t.importedItems.id, sealed: t.importedItems.sealed })
      .from(t.importedItems)
      .where(after === null ? decided : and(decided, gt(t.importedItems.id, after)))
      .orderBy(asc(t.importedItems.id))
      .limit(batchSize);
    if (rows.length === 0) return counts;
    await db.transaction(async (tx) => {
      for (const row of rows) {
        const entryId = row.id;
        let next: string | null;
        try {
          next = settledVersion(row.sealed ?? "", entryId);
        } catch {
          counts.skipped++;
          console.error(`Skipped inbox entry ${entryId}: its stored record did not open`);
          continue;
        }
        if (next === null) continue;
        await tx
          .update(t.importedItems)
          .set({ sealed: next })
          .where(and(eq(t.importedItems.id, entryId), eq(t.importedItems.sealed, row.sealed ?? "")));
        counts.settled++;
      }
    });
    if (rows.length < batchSize) return counts;
    after = rows[rows.length - 1]?.id ?? null;
  }
}
