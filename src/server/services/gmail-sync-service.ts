import { and, asc, eq, isNull, sql } from "drizzle-orm";
import * as t from "../db/schema";
import { encryptSecret } from "../auth/tokens";
import type { DbOrTx } from "../repo/trip-repo";
import { deleteTripSync, deleteUserGmailRows } from "../repo/gmail-sync-repo";
import { gmailWindow, releaseUnusedConnection, revokeReplaced, revokeSealed, syncGmailTrip, type Revoke, type SyncOutcome } from "./gmail-sync";
import type { ServiceContext } from "./context";
import { countWaitingFromGmail } from "./inbox-service";
import { requireAggregate } from "./trip-service";
import { assertCanEditTrip, projectTrip } from "@/domain/visibility/project";
import { transition } from "@/domain/state/machine";
import { machine as syncMachine, type GmailSyncState } from "@/domain/state/gmail-sync.machine";
import type { Requester } from "@/domain/types";

export const OPEN_INTERVAL_MS = 15 * 60_000;
export const DAILY_MAX_PAIRS = 200;
export const DAILY_BUDGET_MS = 50_000;
export const OPEN_RETRY_MS = 3 * 60_000;
export type { Revoke };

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
  const replaced = await ctx.db.transaction(async (tx) => {
    const previous = await connectionOf(tx, userId);
    transition(syncMachine, stateOf(previous), "connect");
    const sealed = encryptSecret(refreshToken);
    await tx
      .insert(t.gmailSyncConnections)
      .values({ userId, refreshTokenEnc: sealed, state: "ok", pausedAt: null })
      .onConflictDoUpdate({ target: t.gmailSyncConnections.userId, set: { refreshTokenEnc: sealed, state: "ok", pausedAt: null } });
    await tx.insert(t.gmailSyncTrips).values({ tripId, userId }).onConflictDoNothing();
    return previous?.refreshTokenEnc ?? null;
  });
  if (replaced !== null) await revokeReplaced(ctx, replaced, refreshToken);
}

export type TurnOn = "on" | "needs_google";

export async function turnOnGmailSync(ctx: ServiceContext, tripId: string, requester: Requester): Promise<TurnOn> {
  const userId = memberOf(requester);
  await requireEditor(ctx, tripId, requester);
  if (stateOf(await connectionOf(ctx.db, userId)) !== "On") return "needs_google";
  await ctx.db.insert(t.gmailSyncTrips).values({ tripId, userId }).onConflictDoNothing();
  return "on";
}

export async function stopGmailSync(ctx: ServiceContext, tripId: string, requester: Requester): Promise<Revoke> {
  const userId = memberOf(requester);
  await ctx.db.transaction((tx) => deleteTripSync(tx, tripId, userId));
  return releaseUnusedConnection(ctx, userId);
}

export async function revokeGmailSync(ctx: ServiceContext, userId: string): Promise<Revoke> {
  const conn = await connectionOf(ctx.db, userId);
  if (!conn) return "none";
  return revokeSealed(ctx, conn.refreshTokenEnc);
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
  waiting: number;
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
    waiting: row ? await countWaitingFromGmail(ctx, tripId, requester) : 0,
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

export async function checkGmailNow(ctx: ServiceContext, tripId: string, requester: Requester, budget?: AbortSignal): Promise<SyncOutcome> {
  const userId = memberOf(requester);
  await requireEditor(ctx, tripId, requester);
  return syncGmailTrip(ctx, tripId, userId, { since: null, budget });
}

const RETRY_LATER: ReadonlySet<SyncOutcome["kind"]> = new Set(["unreachable", "unavailable"]);

export const FIRST_CHECK_MS = 20_000;

export type FirstCheck = "on" | "unreachable" | "too_many" | "unfinished";

export async function firstGmailCheck(ctx: ServiceContext, tripId: string, requester: Requester, budget: AbortSignal = AbortSignal.timeout(FIRST_CHECK_MS)): Promise<FirstCheck> {
  try {
    const outcome = await checkGmailNow(ctx, tripId, requester, budget);
    if (RETRY_LATER.has(outcome.kind)) return "unreachable";
    return outcome.kind === "too_many" ? "too_many" : "on";
  } catch (e) {
    if (!(e instanceof Error)) throw e;
    console.error(`Gmail sync first check failed: ${e.name}`);
    return "unfinished";
  }
}
const FAILED: ReadonlySet<SyncOutcome["kind"]> = new Set(["unreachable", "unavailable", "too_many"]);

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
  const outcome = await syncGmailTrip(ctx, tripId, userId, { since: row.lastReadAt });
  if (RETRY_LATER.has(outcome.kind)) {
    const retryAt = new Date(now.getTime() - OPEN_INTERVAL_MS + OPEN_RETRY_MS);
    await ctx.db.update(t.gmailSyncTrips).set({ lastCheckedAt: retryAt }).where(and(pair, eq(t.gmailSyncTrips.lastCheckedAt, now)));
  }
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
    const left = limits.budgetMs - elapsedMs();
    if (left <= 0) {
      result.stoppedEarly = true;
      break;
    }
    result.pairs += 1;
    let outcome: SyncOutcome;
    try {
      outcome = await syncGmailTrip(ctx, tripId, userId, { since: null, skipEnded: true, budget: AbortSignal.timeout(left) });
    } catch (e) {
      console.error("Gmail daily sync failed for one trip", { error: e instanceof Error ? e.name : "unknown" });
      result.failed += 1;
      continue;
    }
    if (outcome.kind === "checked") result.checked += 1;
    else if (outcome.kind === "paused") result.paused += 1;
    else if (FAILED.has(outcome.kind)) result.failed += 1;
    else result.skipped += 1;
    if (outcome.kind === "ended" || outcome.kind === "no_dates") {
      await ctx.db.update(t.gmailSyncTrips).set({ lastFullAt: ctx.now() }).where(and(eq(t.gmailSyncTrips.tripId, tripId), eq(t.gmailSyncTrips.userId, userId)));
    }
  }
  return result;
}
