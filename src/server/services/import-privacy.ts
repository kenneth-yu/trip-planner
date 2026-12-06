import { and, eq, inArray, ne, or } from "drizzle-orm";
import * as t from "../db/schema";
import { deleteGmailBatches, deletePendingGmailEntries } from "../repo/gmail-sync-repo";
import type { DbOrTx } from "../repo/trip-repo";
import type { Requester } from "@/domain/types";

export const GMAIL_INBOX = { onlyForImporter: true };

type Batch = { source: string; userId: string };

const personal = (source: string) => GMAIL_INBOX.onlyForImporter && source === "gmail";

export function importShownTo(batch: Batch, requester: Requester): boolean {
  return !personal(batch.source) || (requester.kind === "member" && requester.userId === batch.userId);
}

export function importsShownTo(requester: Requester) {
  if (!GMAIL_INBOX.onlyForImporter) return undefined;
  return requester.kind === "member" ? or(ne(t.importBatches.source, "gmail"), eq(t.importBatches.userId, requester.userId)) : ne(t.importBatches.source, "gmail");
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function batchesHiddenFrom(db: DbOrTx, ids: string[], requester: Requester): Promise<Set<string>> {
  const batchIds = ids.filter((id) => UUID.test(id));
  if (!GMAIL_INBOX.onlyForImporter || batchIds.length === 0) return new Set();
  const rows = await db
    .select({ id: t.importBatches.id, source: t.importBatches.source, userId: t.importBatches.userId })
    .from(t.importBatches)
    .where(and(inArray(t.importBatches.id, batchIds), eq(t.importBatches.source, "gmail")));
  return new Set(rows.filter((b) => !importShownTo(b, requester)).map((b) => b.id));
}

export async function forgetPersonalImports(db: DbOrTx, userId: string, scope: { tripId: string } | "account"): Promise<void> {
  if (!GMAIL_INBOX.onlyForImporter) return;
  if (scope === "account") await deleteGmailBatches(db, userId);
  else await deletePendingGmailEntries(db, userId, scope.tripId);
}
