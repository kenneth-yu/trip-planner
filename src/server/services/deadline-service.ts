import { and, eq, like } from "drizzle-orm";
import { z } from "zod";
import * as t from "../db/schema";
import { insertActivity } from "../repo/activity-repo";
import type { DbOrTx } from "../repo/trip-repo";
import type { ServiceContext } from "./context";
import { requireAggregate } from "./trip-service";
import { buildDeadlineLines, withDone, type ListedDeadline } from "@/domain/deadlines/deadlines";
import { AccessDenied, assertCanEditTrip, projectTrip, type TripView } from "@/domain/visibility/project";
import type { Requester } from "@/domain/types";

export const DeadlineId = z.string().uuid();

const KEY_PREFIX = "deadline|";

export class DeadlineGone extends Error {
  constructor() {
    super("That deadline is not showing any more. Reload the page.");
    this.name = "DeadlineGone";
  }
}

export function deadlineDoneKey(deadlineId: string): string {
  return `${KEY_PREFIX}${deadlineId}`;
}

async function loadDoneDeadlineIds(db: DbOrTx, tripId: string): Promise<Set<string>> {
  const rows = await db
    .select({ key: t.checkDismissals.checkKey })
    .from(t.checkDismissals)
    .where(and(eq(t.checkDismissals.tripId, tripId), like(t.checkDismissals.checkKey, `${KEY_PREFIX}%`)));
  return new Set(rows.map((r) => r.key.slice(KEY_PREFIX.length)));
}

export async function listDeadlines(ctx: ServiceContext, view: TripView): Promise<ListedDeadline[]> {
  const lines = buildDeadlineLines(view, ctx.now().getTime());
  if (lines.length === 0) return [];
  return withDone(lines, await loadDoneDeadlineIds(ctx.db, view.trip.id));
}

async function change(ctx: ServiceContext, tripId: string, requester: Requester, deadlineId: string, mode: "done" | "back"): Promise<void> {
  if (requester.kind !== "member") throw new AccessDenied();
  const parsed = DeadlineId.safeParse(deadlineId);
  await ctx.db.transaction(async (tx) => {
    const agg = await requireAggregate(tx, tripId);
    assertCanEditTrip(agg, requester);
    const line = parsed.success ? buildDeadlineLines(projectTrip(agg, requester), ctx.now().getTime()).find((l) => l.id === parsed.data) : undefined;
    if (!line || (mode === "done" && line.passed)) throw new DeadlineGone();
    const key = deadlineDoneKey(line.id);
    if (mode === "done") {
      const added = await tx
        .insert(t.checkDismissals)
        .values({ tripId, checkKey: key, dismissedBy: requester.userId, dismissedAt: ctx.now() })
        .onConflictDoNothing()
        .returning({ key: t.checkDismissals.checkKey });
      if (added.length > 0) await insertActivity(tx, { tripId, actorId: requester.userId, action: "deadline_done", itemId: line.itemId });
      return;
    }
    const removed = await tx
      .delete(t.checkDismissals)
      .where(and(eq(t.checkDismissals.tripId, tripId), eq(t.checkDismissals.checkKey, key)))
      .returning({ key: t.checkDismissals.checkKey });
    if (removed.length > 0) await insertActivity(tx, { tripId, actorId: requester.userId, action: "deadline_reopened", itemId: line.itemId });
  });
}

export function markDeadlineDone(ctx: ServiceContext, tripId: string, requester: Requester, deadlineId: string): Promise<void> {
  return change(ctx, tripId, requester, deadlineId, "done");
}

export function restoreDeadline(ctx: ServiceContext, tripId: string, requester: Requester, deadlineId: string): Promise<void> {
  return change(ctx, tripId, requester, deadlineId, "back");
}
