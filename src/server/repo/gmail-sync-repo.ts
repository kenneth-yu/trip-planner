import { and, eq, notExists } from "drizzle-orm";
import * as t from "../db/schema";
import type { DbOrTx } from "./trip-repo";

export async function deleteTripSync(db: DbOrTx, tripId: string, userId: string): Promise<void> {
  await db.delete(t.gmailSyncTrips).where(and(eq(t.gmailSyncTrips.tripId, tripId), eq(t.gmailSyncTrips.userId, userId)));
  await db.delete(t.gmailSyncEvents).where(and(eq(t.gmailSyncEvents.tripId, tripId), eq(t.gmailSyncEvents.userId, userId)));
}

export async function deleteUserGmailRows(db: DbOrTx, userId: string): Promise<void> {
  await db.delete(t.gmailSyncTrips).where(eq(t.gmailSyncTrips.userId, userId));
  await db.delete(t.gmailSyncEvents).where(eq(t.gmailSyncEvents.userId, userId));
  await db.delete(t.gmailSyncConnections).where(eq(t.gmailSyncConnections.userId, userId));
}

export async function markConnectionPaused(db: DbOrTx, userId: string, at: Date): Promise<void> {
  await db
    .update(t.gmailSyncConnections)
    .set({ state: "reconnect", pausedAt: at })
    .where(and(eq(t.gmailSyncConnections.userId, userId), eq(t.gmailSyncConnections.state, "ok")));
}

export async function takeUnusedConnection(db: DbOrTx, userId: string): Promise<string | null> {
  const [taken] = await db
    .delete(t.gmailSyncConnections)
    .where(and(eq(t.gmailSyncConnections.userId, userId), notExists(db.select({ one: t.gmailSyncTrips.userId }).from(t.gmailSyncTrips).where(eq(t.gmailSyncTrips.userId, userId)))))
    .returning({ sealed: t.gmailSyncConnections.refreshTokenEnc });
  return taken?.sealed ?? null;
}
