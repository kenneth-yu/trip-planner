import { eq } from "drizzle-orm";
import * as t from "../db/schema";
import { openJson, sealJson } from "../crypto/sealed";
import { activityPayloadSchema, importPayloadSchema } from "../crypto/schemas";
import { loadTripAggregate, savePrivateRows, type DbOrTx } from "../repo/trip-repo";
import { resealActivity } from "../repo/activity-repo";
import { itemSnapshotSchema } from "../repo/activity-snapshot";
import { codeAccessOf, privateAfterLeaving, privateWithoutTraveler } from "@/domain/visibility/project";
import type { Item, ItemPrivate, TripAggregate } from "@/domain/types";

type Strip = (item: Pick<Item, "private" | "travelerIds">) => ItemPrivate[] | null;

function scrubbedSnapshot(value: unknown, strip: Strip): { changed: boolean; value: unknown } {
  const parsed = itemSnapshotSchema.safeParse(value);
  if (!parsed.success) return { changed: false, value };
  const rows = strip(parsed.data);
  return rows ? { changed: true, value: { ...parsed.data, private: rows } } : { changed: false, value };
}

async function scrubActivity(tx: DbOrTx, tripId: string, strip: Strip): Promise<void> {
  const rows = await tx.select({ id: t.activity.id, sealed: t.activity.sealed, before: t.activity.before, after: t.activity.after }).from(t.activity).where(eq(t.activity.tripId, tripId));
  for (const row of rows) {
    const payload = row.sealed === null ? { before: row.before, after: row.after } : openJson(row.sealed, activityPayloadSchema, "activity", row.id);
    const before = scrubbedSnapshot(payload.before, strip);
    const after = scrubbedSnapshot(payload.after, strip);
    if (!before.changed && !after.changed) continue;
    if (row.sealed === null) await tx.update(t.activity).set({ before: before.value, after: after.value }).where(eq(t.activity.id, row.id));
    else await resealActivity(tx, row.id, { before: before.value, after: after.value });
  }
}

async function scrubInbox(tx: DbOrTx, tripId: string, strip: Strip, importer: string | null): Promise<void> {
  const batches = await tx.select({ id: t.importBatches.id, userId: t.importBatches.userId }).from(t.importBatches).where(eq(t.importBatches.tripId, tripId));
  const theirs = new Set(batches.flatMap((b) => (b.userId === importer ? [b.id] : [])));
  for (const row of await tx.select().from(t.importedItems).where(eq(t.importedItems.tripId, tripId))) {
    const payload = row.sealed === null ? importPayloadSchema.safeParse({ raw: row.raw ?? [], proposed: row.proposed, unparsed: [] }).data : openJson(row.sealed, importPayloadSchema, "import", row.id);
    if (!payload) continue;
    const rows = strip(payload.proposed);
    const imported = theirs.has(row.batchId) && (payload.raw.length > 0 || payload.unparsed.length > 0);
    if (!rows && !imported) continue;
    const next = {
      raw: theirs.has(row.batchId) ? [] : payload.raw,
      proposed: rows ? { ...payload.proposed, private: rows } : payload.proposed,
      unparsed: theirs.has(row.batchId) ? [] : payload.unparsed,
    };
    if (row.sealed === null) await tx.update(t.importedItems).set({ raw: next.raw, proposed: next.proposed }).where(eq(t.importedItems.id, row.id));
    else await tx.update(t.importedItems).set({ sealed: sealJson(next, "import", row.id) }).where(eq(t.importedItems.id, row.id));
  }
}

async function scrubTrip(tx: DbOrTx, agg: TripAggregate, strip: Strip, importer: string | null): Promise<void> {
  const tripId = agg.trip.id;
  for (const item of agg.items) {
    const rows = strip(item);
    if (rows) await savePrivateRows(tx, { ...item, private: rows });
  }
  await scrubActivity(tx, tripId, strip);
  await scrubInbox(tx, tripId, strip, importer);
}

export async function dropOwnCodes(tx: DbOrTx, tripId: string, userId: string): Promise<void> {
  const agg = await loadTripAggregate(tx, tripId);
  if (!agg) return;
  const access = codeAccessOf(agg);
  await scrubTrip(tx, agg, (item) => privateAfterLeaving(item, access, userId), userId);
}

export async function dropTravelerRows(tx: DbOrTx, tripId: string, travelerId: string): Promise<void> {
  const agg = await loadTripAggregate(tx, tripId);
  if (agg) await scrubTrip(tx, agg, (item) => privateWithoutTraveler(item, travelerId), null);
}
