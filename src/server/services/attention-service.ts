import { and, eq } from "drizzle-orm";
import * as t from "../db/schema";
import type { ServiceContext } from "./context";
import { loadChecks, type OpenCheck } from "./check-service";
import { listDeadlines } from "./deadline-service";
import { getTripView } from "./trip-service";
import { attentionCounts, unseenKeys, type AttentionCounts, type AttentionInput } from "@/domain/attention/counts";
import { AccessDenied, type TripView } from "@/domain/visibility/project";
import type { Requester } from "@/domain/types";
import { personalOf } from "../personal";

export interface OpenAttention extends AttentionInput {
  checks: OpenCheck[];
}

async function loadSeen(ctx: ServiceContext, tripId: string, userId: string): Promise<Set<string>> {
  const rows = await ctx.db
    .select({ key: t.attentionSeen.seenKey })
    .from(t.attentionSeen)
    .where(and(eq(t.attentionSeen.tripId, tripId), eq(t.attentionSeen.userId, userId)));
  return new Set(rows.map((r) => r.key));
}

export async function loadOpenAttention(ctx: ServiceContext, view: TripView, requester: Requester): Promise<OpenAttention | null> {
  if (requester.kind !== "member" || !view.permissions.canSeeDeadlines) return null;
  const tripId = view.trip.id;
  const mine = personalOf(view).mine;
  const [deadlines, state, seen] = await Promise.all([listDeadlines(ctx, mine), loadChecks(ctx, mine, requester), loadSeen(ctx, tripId, requester.userId)]);
  return { deadlines, checks: state.open, seen };
}

export async function loadAttentionCounts(ctx: ServiceContext, view: TripView, requester: Requester): Promise<AttentionCounts | null> {
  const open = await loadOpenAttention(ctx, view, requester);
  return open ? attentionCounts(open) : null;
}

export async function markAttentionSeen(ctx: ServiceContext, tripId: string, requester: Requester): Promise<number> {
  const view = await getTripView(ctx, tripId, requester);
  const open = await loadOpenAttention(ctx, view, requester);
  if (requester.kind !== "member" || !open) throw new AccessDenied();
  const keys = unseenKeys(open);
  if (keys.length === 0) return 0;
  const marked = await ctx.db
    .insert(t.attentionSeen)
    .values(keys.map((seenKey) => ({ tripId, userId: requester.userId, seenKey, seenAt: ctx.now() })))
    .onConflictDoNothing()
    .returning({ seenKey: t.attentionSeen.seenKey });
  return marked.length;
}
