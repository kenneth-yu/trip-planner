import { createHmac } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import * as t from "../db/schema";
import { appSecret, decryptSecret } from "../auth/tokens";
import type { DbOrTx } from "../repo/trip-repo";
import { deleteTripSync, markConnectionPaused, takeUnusedConnection } from "../repo/gmail-sync-repo";
import { EventLimitExceeded, GMAIL_MAX_EVENTS, GoogleApiError, GoogleAuthorizationError, ReadBudgetSpent, type GmailBooking } from "../google/calendar-api";
import type { ServiceContext } from "./context";
import { forgetPersonalImports } from "./import-privacy";
import { importGmailBookings, type GmailPlan, type GmailWritten } from "./inbox-service";
import { requireAggregate } from "./trip-service";
import { projectTrip } from "@/domain/visibility/project";
import { toLocal } from "@/domain/time/format";
import { transition } from "@/domain/state/machine";
import { machine as eventMachine, type GmailSyncEventEvent, type GmailSyncEventState } from "@/domain/state/gmail-sync-event.machine";
import { machine as syncMachine } from "@/domain/state/gmail-sync.machine";
import type { Requester, ZonedTime } from "@/domain/types";

const DAY = 86_400_000;
export const WINDOW_MARGIN_DAYS = 2;
export const UPDATED_SLACK_MS = 10 * 60_000;

export type SyncOutcome =
  | { kind: "checked"; newBookings: number; changes: number }
  | { kind: "off" }
  | { kind: "paused" }
  | { kind: "no_dates" }
  | { kind: "ended" }
  | { kind: "unreachable" }
  | { kind: "too_many" }
  | { kind: "unavailable" };

export class SyncRaced extends Error {
  constructor() {
    super("Another Gmail sync changed these rows first.");
    this.name = "SyncRaced";
  }
}

export function gmailEventKey(eventId: string): string {
  return createHmac("sha256", appSecret()).update(`gmail-event:${eventId}`).digest("hex");
}

export function gmailWindow(items: { start: ZonedTime; end: ZonedTime }[]): { timeMin: string; timeMax: string } | null {
  if (items.length === 0) return null;
  const starts = items.map((i) => Date.parse(`${toLocal(i.start).toISODate()}T00:00:00Z`));
  const ends = items.map((i) => Date.parse(`${toLocal(i.end).toISODate()}T00:00:00Z`));
  const first = Math.min(...starts) - WINDOW_MARGIN_DAYS * DAY;
  const last = Math.max(...ends) + (WINDOW_MARGIN_DAYS + 1) * DAY;
  return { timeMin: new Date(first).toISOString(), timeMax: new Date(last).toISOString() };
}

export type Revoke = "revoked" | "unreachable" | "none";

function openToken(sealed: string): string | null {
  try {
    return decryptSecret(sealed);
  } catch (e) {
    if (!(e instanceof Error)) throw e;
    console.error(`Gmail sync token could not be opened: ${e.name}`);
    return null;
  }
}

export async function revokeSealed(ctx: ServiceContext, sealed: string): Promise<Exclude<Revoke, "none">> {
  const token = openToken(sealed);
  if (token === null || !ctx.gmail) return "unreachable";
  return ctx.gmail.revoke(token);
}

export async function revokeReplaced(ctx: ServiceContext, sealed: string, current: string): Promise<void> {
  const token = openToken(sealed);
  if (token === null || token === current || !ctx.gmail) return;
  await ctx.gmail.revoke(token);
}

export async function releaseUnusedConnection(ctx: ServiceContext, userId: string): Promise<Revoke> {
  const sealed = await takeUnusedConnection(ctx.db, userId);
  return sealed === null ? "none" : revokeSealed(ctx, sealed);
}

export async function leaveTripSync(tx: DbOrTx, tripId: string, userId: string): Promise<void> {
  await forgetPersonalImports(tx, userId, { tripId });
  await deleteTripSync(tx, tripId, userId);
}

export async function pauseGmailSync(ctx: ServiceContext, userId: string): Promise<void> {
  if (transition(syncMachine, "On", "refused") !== "Paused") throw new Error("A refused Gmail connection must pause.");
  await markConnectionPaused(ctx.db, userId, ctx.now());
}

type StoredState = (typeof t.gmailSyncEvents.$inferSelect)["state"];
type Row = typeof t.gmailSyncEvents.$inferSelect;

const STATE_OF_STORED: Record<StoredState, GmailSyncEventState> = { waiting: "Waiting", added: "Added", already: "Already", discarded: "Discarded", cancelled: "Cancelled" };

function storedOf(state: GmailSyncEventState): StoredState {
  if (state === "Unseen") throw new Error("An unseen Gmail event is never stored.");
  const stored: Record<Exclude<GmailSyncEventState, "Unseen">, StoredState> = { Waiting: "waiting", Added: "added", Already: "already", Discarded: "discarded", Cancelled: "cancelled" };
  return stored[state];
}

interface Known {
  state: GmailSyncEventState;
  itemId: string | null;
  importedItemId: string | null;
  row: Row;
}

type Entries = Map<string, { state: string; resultItemId: string | null }>;

function reconcile(row: Row, entries: Entries, itemIds: Set<string>): Known {
  const stored = STATE_OF_STORED[row.state];
  const itemThere = row.itemId !== null && itemIds.has(row.itemId);
  const known = (state: GmailSyncEventState, itemId: string | null, importedItemId: string | null): Known => ({ state, itemId, importedItemId, row });
  if (stored === "Waiting") {
    const entry = row.importedItemId ? entries.get(row.importedItemId) : undefined;
    if (entry?.state === "pending") return known("Waiting", row.itemId, row.importedItemId);
    if (entry && (entry.state === "approved" || entry.state === "merged")) return known(transition(eventMachine, stored, "approved"), entry.resultItemId ?? row.itemId, null);
    if (itemThere) return known(transition(eventMachine, stored, "changeKept"), row.itemId, null);
    return known(transition(eventMachine, stored, "discarded"), null, null);
  }
  if ((stored === "Added" || stored === "Already") && !itemThere) return known(transition(eventMachine, stored, "itemGone"), null, null);
  return known(stored, row.itemId, row.importedItemId);
}

interface Next {
  key: string;
  version: string;
  from: Known | null;
  state: GmailSyncEventState;
  itemId: string | null;
  importedItemId: string | null;
}

function after(from: Known | null, event: GmailSyncEventEvent): GmailSyncEventState {
  return transition(eventMachine, from?.state ?? "Unseen", event);
}

async function persist(tx: DbOrTx, tripId: string, userId: string, next: Next[]): Promise<void> {
  for (const n of next) {
    const values = { version: n.version, state: storedOf(n.state), itemId: n.itemId, importedItemId: n.importedItemId };
    if (!n.from) {
      await tx.insert(t.gmailSyncEvents).values({ tripId, userId, eventKey: n.key, ...values });
      continue;
    }
    const updated = await tx
      .update(t.gmailSyncEvents)
      .set(values)
      .where(and(eq(t.gmailSyncEvents.tripId, tripId), eq(t.gmailSyncEvents.userId, userId), eq(t.gmailSyncEvents.eventKey, n.key), eq(t.gmailSyncEvents.version, n.from.row.version), eq(t.gmailSyncEvents.state, n.from.row.state)))
      .returning({ key: t.gmailSyncEvents.eventKey });
    if (updated.length === 0) throw new SyncRaced();
  }
}

function settle(written: GmailWritten[], pending: Map<string, { from: Known | null; version: string }>): Next[] {
  const out: Next[] = [];
  for (const w of written) {
    const p = pending.get(w.key);
    if (!p) continue;
    const { from, version } = p;
    if (w.kind === "unreadable") continue;
    if (w.kind === "unchanged") {
      if (from) out.push({ key: w.key, version, from, state: from.state, itemId: from.itemId, importedItemId: from.importedItemId });
      continue;
    }
    if (w.kind === "entry") out.push({ key: w.key, version, from, state: after(from, from ? "changed" : "entry"), itemId: w.itemId, importedItemId: w.importedItemId });
    else if (w.kind === "already") out.push({ key: w.key, version, from, state: after(from, "alreadyThere"), itemId: w.itemId, importedItemId: null });
    else if (w.kind === "cancelEntry") out.push({ key: w.key, version, from, state: after(from, "cancelled"), itemId: w.itemId, importedItemId: w.importedItemId });
    else out.push({ key: w.key, version, from, state: after(from, "cancelled"), itemId: w.itemId, importedItemId: null });
  }
  return out;
}

export const PLACE_LOOKUP_MS = 20_000;

export interface SyncOptions {
  since: Date | null;
  skipEnded?: boolean;
  budget?: AbortSignal;
}

async function editorOrDropped(ctx: ServiceContext, tripId: string, userId: string) {
  const [user] = await ctx.db.select({ homeZone: t.users.homeZone }).from(t.users).where(eq(t.users.id, userId));
  const agg = await requireAggregate(ctx.db, tripId);
  const member = agg.memberships.find((m) => m.userId === userId);
  if (user && member && member.role !== "viewer") return { agg, requester: { kind: "member", userId, homeZone: user.homeZone } satisfies Requester };
  await ctx.db.transaction((tx) => leaveTripSync(tx, tripId, userId));
  await releaseUnusedConnection(ctx, userId);
  return null;
}

async function readBookings(ctx: ServiceContext, sealed: string, userId: string, range: { timeMin: string; timeMax: string; updatedMin?: string }, budget?: AbortSignal): Promise<GmailBooking[] | SyncOutcome> {
  if (!ctx.gmail) return { kind: "unavailable" };
  if (budget?.aborted) return { kind: "unreachable" };
  const token = openToken(sealed);
  if (token === null) {
    await pauseGmailSync(ctx, userId);
    return { kind: "paused" };
  }
  try {
    return await ctx.gmail.reader(token, budget).listGmailBookings(range, GMAIL_MAX_EVENTS);
  } catch (e) {
    if (e instanceof GoogleAuthorizationError) {
      await pauseGmailSync(ctx, userId);
      return { kind: "paused" };
    }
    if (e instanceof EventLimitExceeded) return { kind: "too_many" };
    if (e instanceof GoogleApiError || e instanceof ReadBudgetSpent) return { kind: "unreachable" };
    throw e;
  }
}

export async function syncGmailTrip(ctx: ServiceContext, tripId: string, userId: string, opts: SyncOptions): Promise<SyncOutcome> {
  const [conn] = await ctx.db.select().from(t.gmailSyncConnections).where(eq(t.gmailSyncConnections.userId, userId));
  if (!conn) return { kind: "off" };
  if (conn.state === "reconnect") return { kind: "paused" };
  const [on] = await ctx.db.select().from(t.gmailSyncTrips).where(and(eq(t.gmailSyncTrips.tripId, tripId), eq(t.gmailSyncTrips.userId, userId)));
  if (!on) return { kind: "off" };
  const editor = await editorOrDropped(ctx, tripId, userId);
  if (!editor) return { kind: "off" };
  const { agg, requester } = editor;
  const window = gmailWindow(projectTrip(agg, requester).items);
  if (!window) return { kind: "no_dates" };
  if (opts.skipEnded && Date.parse(window.timeMax) <= ctx.now().getTime()) return { kind: "ended" };

  const read = await readBookings(ctx, conn.refreshTokenEnc, userId, { ...window, updatedMin: opts.since ? new Date(opts.since.getTime() - UPDATED_SLACK_MS).toISOString() : undefined }, opts.budget);
  if (!Array.isArray(read)) return read;

  const byKey = new Map<string, GmailBooking>();
  for (const b of read) byKey.set(gmailEventKey(b.id), b);
  const keys = [...byKey.keys()];
  const rows = keys.length ? await ctx.db.select().from(t.gmailSyncEvents).where(and(eq(t.gmailSyncEvents.tripId, tripId), eq(t.gmailSyncEvents.userId, userId), inArray(t.gmailSyncEvents.eventKey, keys))) : [];
  const entryIds = rows.flatMap((r) => (r.importedItemId ? [r.importedItemId] : []));
  const entryRows = entryIds.length
    ? await ctx.db.select({ id: t.importedItems.id, state: t.importedItems.state, resultItemId: t.importedItems.resultItemId }).from(t.importedItems).where(inArray(t.importedItems.id, entryIds))
    : [];
  const entries: Entries = new Map(entryRows.map((e) => [e.id, e]));
  const itemIds = new Set(agg.items.map((i) => i.id));
  const known = new Map(rows.map((r) => [r.eventKey, reconcile(r, entries, itemIds)]));

  const plan: GmailPlan = { add: [], remove: [], cancel: [] };
  const pending = new Map<string, { from: Known | null; version: string }>();
  const quiet: Next[] = [];
  for (const [key, b] of byKey) {
    const from = known.get(key) ?? null;
    if (!from) {
      if (b.status === "cancelled" || !b.event) continue;
      plan.add.push({ key, event: b.event, matchTo: null, replaces: null });
      pending.set(key, { from, version: b.updated });
      continue;
    }
    const reconciled = from.state !== STATE_OF_STORED[from.row.state];
    if (from.row.version === b.updated || from.state === "Discarded" || from.state === "Cancelled") {
      if (reconciled) quiet.push({ key, version: from.row.version, from, state: from.state, itemId: from.itemId, importedItemId: from.importedItemId });
      continue;
    }
    if (b.status === "cancelled") {
      if (from.state === "Waiting" && from.importedItemId) plan.remove.push(from.importedItemId);
      if (from.itemId) {
        plan.cancel.push({ key, itemId: from.itemId });
        pending.set(key, { from, version: b.updated });
      } else quiet.push({ key, version: b.updated, from, state: after(from, "cancelled"), itemId: null, importedItemId: null });
      continue;
    }
    if (!b.event) continue;
    plan.add.push({ key, event: b.event, matchTo: from.itemId, replaces: from.state === "Waiting" ? from.importedItemId : null });
    pending.set(key, { from, version: b.updated });
  }

  const checkedAt = ctx.now();
  const mark = async (tx: DbOrTx) => {
    const marked = await tx
      .update(t.gmailSyncTrips)
      .set(opts.since ? { lastCheckedAt: checkedAt, lastReadAt: checkedAt } : { lastCheckedAt: checkedAt, lastReadAt: checkedAt, lastFullAt: checkedAt })
      .where(and(eq(t.gmailSyncTrips.tripId, tripId), eq(t.gmailSyncTrips.userId, userId)))
      .returning({ tripId: t.gmailSyncTrips.tripId });
    if (marked.length === 0) throw new SyncRaced();
  };
  let written: GmailWritten[] = [];
  try {
    if (plan.add.length || plan.remove.length || plan.cancel.length) {
      const placeLimit = AbortSignal.timeout(PLACE_LOOKUP_MS);
      written = await importGmailBookings(
        ctx,
        tripId,
        requester,
        plan,
        async (tx, w) => {
          await mark(tx);
          await persist(tx, tripId, userId, [...settle(w, pending), ...quiet]);
        },
        opts.budget ? AbortSignal.any([placeLimit, opts.budget]) : placeLimit,
      );
    } else {
      await ctx.db.transaction(async (tx) => {
        await mark(tx);
        await persist(tx, tripId, userId, quiet);
      });
    }
  } catch (e) {
    if (e instanceof SyncRaced) return { kind: "checked", newBookings: 0, changes: 0 };
    throw e;
  }
  const newBookings = written.filter((w) => w.kind === "entry" && !w.matched).length;
  const changes = written.filter((w) => (w.kind === "entry" && w.matched) || w.kind === "cancelEntry").length;
  return { kind: "checked", newBookings, changes };
}
