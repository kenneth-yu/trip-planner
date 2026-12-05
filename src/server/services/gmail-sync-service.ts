import { and, asc, eq, isNull, sql } from "drizzle-orm";
import * as t from "../db/schema";
import { decryptSecret, encryptSecret } from "../auth/tokens";
import type { DbOrTx } from "../repo/trip-repo";
import { deleteTripSync, gmailWindow, syncGmailTrip, type SyncOutcome } from "../google/gmail-sync";
import type { ServiceContext } from "./context";
import { requireAggregate } from "./trip-service";
import { assertCanEditTrip, projectTrip } from "@/domain/visibility/project";
import { transition } from "@/domain/state/machine";
import { machine as syncMachine, type GmailSyncState } from "@/domain/state/gmail-sync.machine";
import type { Requester } from "@/domain/types";

export const OPEN_INTERVAL_MS = 15 * 60_000;
export const DAILY_MAX_PAIRS = 200;
export const DAILY_BUDGET_MS = 50_000;

function memberOf(requester: Requester): string {
  if (requester.kind !== "member") throw new Error("Gmail sync needs a signed in person.");
  return requester.userId;
}

async function connectionOf(db: DbOrTx, userId: string) {
  const [conn] = await db.select().from(t.gmailSyncConnections).where(eq(t.gmailSyncConnections.userId, userId));
  return conn ?? null;
}

function stateOf(conn: { state: "ok" | "reconnect" } | null): GmailSyncState {
  if (!conn) return "Off";
  return conn.state === "ok" ? "On" : "Paused";
}

async function requireEditor(ctx: ServiceContext, tripId: string, requester: Requester) {
  const agg = await requireAggregate(ctx.db, tripId);
  assertCanEditTrip(agg, requester);
  return agg;
}

export async function connectGmailSync(ctx: ServiceContext, tripId: string, requester: Requester, refreshToken: string): Promise<void> {
  const userId = memberOf(requester);
  await requireEditor(ctx, tripId, requester);
  await ctx.db.transaction(async (tx) => {
    transition(syncMachine, stateOf(await connectionOf(tx, userId)), "connect");
    const sealed = encryptSecret(refreshToken);
    await tx
      .insert(t.gmailSyncConnections)
      .values({ userId, refreshTokenEnc: sealed, state: "ok", pausedAt: null })
      .onConflictDoUpdate({ target: t.gmailSyncConnections.userId, set: { refreshTokenEnc: sealed, state: "ok", pausedAt: null } });
    await tx.insert(t.gmailSyncTrips).values({ tripId, userId }).onConflictDoNothing();
  });
}

export type TurnOn = "on" | "needs_google";

export async function turnOnGmailSync(ctx: ServiceContext, tripId: string, requester: Requester): Promise<TurnOn> {
  const userId = memberOf(requester);
  await requireEditor(ctx, tripId, requester);
  if (stateOf(await connectionOf(ctx.db, userId)) !== "On") return "needs_google";
  await ctx.db.insert(t.gmailSyncTrips).values({ tripId, userId }).onConflictDoNothing();
  return "on";
}

export async function stopGmailSync(ctx: ServiceContext, tripId: string, requester: Requester): Promise<void> {
  const userId = memberOf(requester);
  await ctx.db.transaction((tx) => deleteTripSync(tx, tripId, userId));
}

export async function deleteUserGmailRows(db: DbOrTx, userId: string): Promise<void> {
  await db.delete(t.gmailSyncEvents).where(eq(t.gmailSyncEvents.userId, userId));
  await db.delete(t.gmailSyncTrips).where(eq(t.gmailSyncTrips.userId, userId));
  await db.delete(t.gmailSyncConnections).where(eq(t.gmailSyncConnections.userId, userId));
}

export type Revoke = "revoked" | "unreachable" | "none";

export async function revokeGmailSync(ctx: ServiceContext, userId: string): Promise<Revoke> {
  const conn = await connectionOf(ctx.db, userId);
  if (!conn) return "none";
  if (!ctx.gmail) return "unreachable";
  return ctx.gmail.revoke(decryptSecret(conn.refreshTokenEnc));
}

export async function disconnectGmailSync(ctx: ServiceContext, requester: Requester): Promise<Revoke> {
  const userId = memberOf(requester);
  const conn = await connectionOf(ctx.db, userId);
  if (conn) transition(syncMachine, stateOf(conn), "disconnect");
  const revoked = await revokeGmailSync(ctx, userId);
  await ctx.db.transaction((tx) => deleteUserGmailRows(tx, userId));
  return revoked;
}

export interface GmailSyncStatus {
  connection: GmailSyncState;
  pausedAt: Date | null;
  on: boolean;
  lastCheckedAt: Date | null;
  hasDates: boolean;
}

export async function gmailSyncStatus(ctx: ServiceContext, tripId: string, requester: Requester): Promise<GmailSyncStatus> {
  const userId = memberOf(requester);
  const agg = await requireEditor(ctx, tripId, requester);
  const conn = await connectionOf(ctx.db, userId);
  const [row] = await ctx.db.select().from(t.gmailSyncTrips).where(and(eq(t.gmailSyncTrips.tripId, tripId), eq(t.gmailSyncTrips.userId, userId)));
  return {
    connection: stateOf(conn),
    pausedAt: conn?.pausedAt ?? null,
    on: row !== undefined,
    lastCheckedAt: row?.lastCheckedAt ?? null,
    hasDates: gmailWindow(projectTrip(agg, requester).items) !== null,
  };
}

export async function gmailSyncPausedOn(ctx: ServiceContext, tripId: string, userId: string): Promise<boolean> {
  const [row] = await ctx.db
    .select({ state: t.gmailSyncConnections.state })
    .from(t.gmailSyncTrips)
    .innerJoin(t.gmailSyncConnections, eq(t.gmailSyncConnections.userId, t.gmailSyncTrips.userId))
    .where(and(eq(t.gmailSyncTrips.tripId, tripId), eq(t.gmailSyncTrips.userId, userId)));
  return row?.state === "reconnect";
}

export async function checkGmailNow(ctx: ServiceContext, tripId: string, requester: Requester): Promise<SyncOutcome> {
  const userId = memberOf(requester);
  await requireEditor(ctx, tripId, requester);
  return syncGmailTrip(ctx, tripId, userId, { since: null });
}

const RETRY_LATER: ReadonlySet<SyncOutcome["kind"]> = new Set(["unreachable", "too_many", "unavailable"]);

export async function syncOnOpen(ctx: ServiceContext, tripId: string, userId: string): Promise<SyncOutcome | null> {
  const [row] = await ctx.db.select().from(t.gmailSyncTrips).where(and(eq(t.gmailSyncTrips.tripId, tripId), eq(t.gmailSyncTrips.userId, userId)));
  if (!row) return null;
  const now = ctx.now();
  const previous = row.lastCheckedAt;
  if (previous && now.getTime() - previous.getTime() < OPEN_INTERVAL_MS) return null;
  const pair = and(eq(t.gmailSyncTrips.tripId, tripId), eq(t.gmailSyncTrips.userId, userId));
  const claimed = await ctx.db
    .update(t.gmailSyncTrips)
    .set({ lastCheckedAt: now })
    .where(and(pair, previous ? eq(t.gmailSyncTrips.lastCheckedAt, previous) : isNull(t.gmailSyncTrips.lastCheckedAt)))
    .returning({ tripId: t.gmailSyncTrips.tripId });
  if (claimed.length === 0) return null;
  const outcome = await syncGmailTrip(ctx, tripId, userId, { since: previous });
  if (RETRY_LATER.has(outcome.kind)) await ctx.db.update(t.gmailSyncTrips).set({ lastCheckedAt: previous }).where(and(pair, eq(t.gmailSyncTrips.lastCheckedAt, now)));
  return outcome;
}

export interface DailyResult {
  pairs: number;
  checked: number;
  paused: number;
  failed: number;
  skipped: number;
  stoppedEarly: boolean;
}

export async function runDailyGmailSync(ctx: ServiceContext, elapsedMs: () => number, limits: { maxPairs: number; budgetMs: number } = { maxPairs: DAILY_MAX_PAIRS, budgetMs: DAILY_BUDGET_MS }): Promise<DailyResult> {
  const pairs = await ctx.db
    .select({ tripId: t.gmailSyncTrips.tripId, userId: t.gmailSyncTrips.userId })
    .from(t.gmailSyncTrips)
    .innerJoin(t.gmailSyncConnections, eq(t.gmailSyncConnections.userId, t.gmailSyncTrips.userId))
    .where(eq(t.gmailSyncConnections.state, "ok"))
    .orderBy(sql`${t.gmailSyncTrips.lastFullAt} asc nulls first`, asc(t.gmailSyncTrips.createdAt))
    .limit(limits.maxPairs);
  const result: DailyResult = { pairs: 0, checked: 0, paused: 0, failed: 0, skipped: 0, stoppedEarly: false };
  for (const { tripId, userId } of pairs) {
    if (elapsedMs() >= limits.budgetMs) {
      result.stoppedEarly = true;
      break;
    }
    result.pairs += 1;
    let outcome: SyncOutcome;
    try {
      outcome = await syncGmailTrip(ctx, tripId, userId, { since: null, skipEnded: true });
    } catch (e) {
      console.error("Gmail daily sync failed for one trip", { error: e instanceof Error ? e.name : "unknown" });
      result.failed += 1;
      continue;
    }
    if (outcome.kind === "checked") result.checked += 1;
    else if (outcome.kind === "paused") result.paused += 1;
    else if (RETRY_LATER.has(outcome.kind)) result.failed += 1;
    else result.skipped += 1;
    if (outcome.kind === "ended" || outcome.kind === "no_dates") {
      await ctx.db.update(t.gmailSyncTrips).set({ lastFullAt: ctx.now() }).where(and(eq(t.gmailSyncTrips.tripId, tripId), eq(t.gmailSyncTrips.userId, userId)));
    }
  }
  return result;
}
