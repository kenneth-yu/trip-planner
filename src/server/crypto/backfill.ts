import { and, eq, isNotNull, isNull, ne, or } from "drizzle-orm";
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

export async function settleDecidedImports(db: Db): Promise<number> {
  return db.transaction(async (tx) => {
    const rows = await tx
      .select({ id: t.importedItems.id, sealed: t.importedItems.sealed })
      .from(t.importedItems)
      .where(and(ne(t.importedItems.state, "pending"), isNotNull(t.importedItems.sealed)));
    let settled = 0;
    for (const row of rows) {
      const payload = openJson(row.sealed ?? "", importPayloadSchema, "import", row.id);
      const next = importPayloadSchema.parse(JSON.parse(JSON.stringify(settledImport(payload))));
      if (JSON.stringify(next) === JSON.stringify(payload)) continue;
      await tx.update(t.importedItems).set({ sealed: sealJson(next, "import", row.id) }).where(eq(t.importedItems.id, row.id));
      settled++;
    }
    return settled;
  });
}
