import { loadTripAggregate, savePrivateRows, type DbOrTx } from "../repo/trip-repo";
import { codeAccessOf, privateAfterLeaving } from "@/domain/visibility/project";

export async function dropOwnCodes(tx: DbOrTx, tripId: string, userId: string): Promise<void> {
  const agg = await loadTripAggregate(tx, tripId);
  if (!agg) return;
  const access = codeAccessOf(agg);
  for (const item of agg.items) {
    const rows = privateAfterLeaving(item, access, userId);
    if (rows) await savePrivateRows(tx, { ...item, private: rows });
  }
}
