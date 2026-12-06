import { and, asc, count, eq, inArray, type SQL } from "drizzle-orm";
import * as t from "../db/schema";
import { deleteItem, lockItemRow, saveItem, touchTrip, UnknownTraveler, type DbOrTx } from "../repo/trip-repo";
import type { ServiceContext } from "./context";
import { importShownTo, importsShownTo } from "./import-privacy";
import { placeContextFor } from "./place-service";
import { NotFound, proposalToItem, requireAggregate, withTravelers } from "./trip-service";
import { openJson, SealError, sealJson } from "../crypto/sealed";
import { importPayloadSchema } from "../crypto/schemas";
import { settledImport } from "../crypto/settled-import";
import { insertActivity } from "../repo/activity-repo";
import { inputToProposal } from "@/domain/import/quick-add";
import { InputProblem } from "@/domain/import/problem";
import { parseEditForm, placeQueryFor, type FormEntries, type ZoneOf } from "@/domain/import/item-form";
import { resolvePlace, type PlaceQuery } from "@/domain/time/resolve-place";
import { assertCanEditItem, assertCanEditTrip, codeAccessOf, canSeeItem, importedCodeHidden, keptCodesIn, mergeKeptCodes, permissionsFor, projectTrip, visiblePrivate, withoutCodes, type KeptCodes } from "@/domain/visibility/project";
import { isClean, planCalendarImport, planProposals, type InboxEntryDraft } from "@/domain/import/pipeline";
import { applyDifference, completeness, mergeRecords, sharedDifferences, type Choices, type Mergeable } from "@/domain/import/matching";
import type { CalendarEvent } from "@/domain/import/calendar-event";
import { planEmailImport } from "@/domain/import/email/plan";
import type { EmailInput } from "@/domain/import/email/types";
import type { Difference, ImportSource, ProposedItem } from "@/domain/import/proposal";
import type { Finding } from "@/domain/checks/checks";
import { recordsDisagreeActions } from "@/domain/checks/actions";
import type { Item, ItemPrivate, Requester } from "@/domain/types";
import { InvalidTransition, transition } from "@/domain/state/machine";
import { machine as inboxEntry, type InboxEntryEvent, type InboxEntryState } from "@/domain/state/inbox-entry.machine";

export class NeedsDecision extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NeedsDecision";
  }
}

export class EntryGone extends NotFound {
  constructor() {
    super("That item is no longer in the inbox.");
    this.name = "EntryGone";
  }
}

export interface BatchInput {
  source: ImportSource;
  label: string;
  via?: string;
}

async function insertBatch(ctx: ServiceContext, tripId: string, requester: Requester, batch: BatchInput, drafts: InboxEntryDraft[]) {
  if (requester.kind !== "member") throw new NotFound();
  const batchId = ctx.newId();
  await ctx.db.transaction(async (tx) => {
    await tx.insert(t.importBatches).values({ id: batchId, tripId, userId: requester.userId, source: batch.source, label: batch.label });
    if (drafts.length) {
      await tx.insert(t.importedItems).values(
        drafts.map((d) => {
          const id = ctx.newId();
          return {
            id,
            batchId,
            tripId,
            sealed: sealJson({ raw: d.raw, proposed: d.proposed, unparsed: d.unparsed }, "import", id),
            matchItemId: d.match?.itemId ?? null,
            matchStrength: d.match?.strength ?? null,
            differences: d.differences,
            matchDifferences: d.match?.differences ?? [],
          };
        }),
      );
    }
    await insertActivity(tx, { tripId, actorId: requester.userId, action: "imported", via: batch.via, after: { batchId, count: drafts.length, source: batch.source } });
  });
  return { batchId, count: drafts.length };
}

export async function importCalendarEvents(
  ctx: ServiceContext,
  tripId: string,
  requester: Requester,
  events: CalendarEvent[],
  opts: BatchInput & { calendarTravelers?: Record<string, string[]>; travelerIds?: string[] },
) {
  const agg = await requireAggregate(ctx.db, tripId);
  assertCanEditTrip(agg, requester);
  const view = projectTrip(agg, requester);
  const me = agg.travelers.find((x) => requester.kind === "member" && x.userId === requester.userId);
  const places = await placeContextFor(ctx, view.items, requester.homeZone, events.map((e) => ({ address: e.location || undefined })));
  const drafts = planCalendarImport(events, view.items, {
    calendarTravelers: opts.calendarTravelers ?? {},
    defaultTravelerIds: opts.travelerIds ?? (me ? [me.id] : agg.travelers.map((x) => x.id)),
    groupTravelerIds: opts.travelerIds ? undefined : agg.travelers.map((x) => x.id),
    homeZone: requester.homeZone,
    geocode: places.geocode,
  });
  return insertBatch(ctx, tripId, requester, opts, drafts);
}

export async function importEmail(ctx: ServiceContext, tripId: string, requester: Requester, input: EmailInput, opts: BatchInput): Promise<{ batchId: string | null; count: number }> {
  const agg = await requireAggregate(ctx.db, tripId);
  assertCanEditTrip(agg, requester);
  const view = projectTrip(agg, requester);
  const me = agg.travelers.find((x) => requester.kind === "member" && x.userId === requester.userId);
  const places = await placeContextFor(ctx, view.items, requester.homeZone, []);
  const drafts = planEmailImport(input, view.items, {
    calendarTravelers: {},
    defaultTravelerIds: me ? [me.id] : agg.travelers.map((x) => x.id),
    groupTravelerIds: agg.travelers.map((x) => x.id),
    homeZone: requester.homeZone,
    geocode: places.geocode,
  });
  if (drafts.length === 0) return { batchId: null, count: 0 };
  return insertBatch(ctx, tripId, requester, opts, drafts);
}

export async function importProposals(ctx: ServiceContext, tripId: string, requester: Requester, proposals: ProposedItem[], opts: BatchInput) {
  const agg = await requireAggregate(ctx.db, tripId);
  assertCanEditTrip(agg, requester);
  const view = projectTrip(agg, requester);
  return insertBatch(ctx, tripId, requester, opts, planProposals(proposals, view.items));
}

function openImport(row: typeof t.importedItems.$inferSelect) {
  if (row.sealed === null) throw new SealError("Imported record has not been sealed yet.");
  return openJson(row.sealed, importPayloadSchema, "import", row.id);
}

export interface InboxEntry {
  id: string;
  batchId: string;
  source: ImportSource;
  label: string;
  proposed: ProposedItem;
  match: { itemId: string; strength: "strong" | "possible"; title: string; differences: Difference[]; keepIsFuller: boolean } | null;
  differences: Difference[];
  unparsed: string[];
  repeat: boolean;
  clean: boolean;
  namesRemovedTraveler: boolean;
  kept: KeptCodes;
  createdAt: string;
  intent: "add" | "remove";
}

async function waitingWhere(ctx: ServiceContext, tripId: string, requester: Requester, from?: SQL): Promise<number> {
  const agg = await requireAggregate(ctx.db, tripId);
  assertCanEditTrip(agg, requester);
  const [row] = await ctx.db
    .select({ waiting: count() })
    .from(t.importedItems)
    .innerJoin(t.importBatches, eq(t.importBatches.id, t.importedItems.batchId))
    .where(and(eq(t.importedItems.tripId, tripId), eq(t.importedItems.state, "pending"), importsShownTo(requester), from));
  return row?.waiting ?? 0;
}

export function countWaiting(ctx: ServiceContext, tripId: string, requester: Requester): Promise<number> {
  return waitingWhere(ctx, tripId, requester);
}

export function countWaitingFromGmail(ctx: ServiceContext, tripId: string, requester: Requester): Promise<number> {
  if (requester.kind !== "member") throw new NotFound();
  return waitingWhere(ctx, tripId, requester, and(eq(t.importBatches.source, "gmail"), eq(t.importBatches.userId, requester.userId)));
}

function addsNothingNew(existing: Mergeable, incoming: Mergeable): boolean {
  const merged = mergeRecords(existing, incoming, [], {});
  const seen = (m: Mergeable) => JSON.stringify([m.start, m.end, m.travelerIds, m.private, m.deadlines.map((d) => [d.kind, d.at]), m.notes, m.location]);
  return seen(merged) === seen(existing);
}

function withStoredPreference(fresh: Difference[], stored: Difference[]): Difference[] {
  return fresh.map((d) => {
    const before = stored.find((x) => x.field === d.field && x.preferred !== undefined && JSON.stringify(x.options) === JSON.stringify(d.options));
    return before?.preferred === undefined ? d : { ...d, preferred: before.preferred };
  });
}

export async function listInbox(ctx: ServiceContext, tripId: string, requester: Requester): Promise<InboxEntry[]> {
  const agg = await requireAggregate(ctx.db, tripId);
  assertCanEditTrip(agg, requester);
  const rows = await ctx.db
    .select({ e: t.importedItems, b: t.importBatches })
    .from(t.importedItems)
    .innerJoin(t.importBatches, eq(t.importBatches.id, t.importedItems.batchId))
    .where(and(eq(t.importedItems.tripId, tripId), eq(t.importedItems.state, "pending"), importsShownTo(requester)))
    .orderBy(asc(t.importedItems.createdAt));
  const travelerIds = new Set(agg.travelers.map((x) => x.id));
  return rows.map(({ e, b }) => {
    const matched = e.matchItemId ? agg.items.find((i) => i.id === e.matchItemId) : undefined;
    const visibleMatch = matched && e.matchStrength && canSeeItem(matched, requester) ? { item: matched, strength: e.matchStrength } : undefined;
    const sealed = openImport(e);
    const hidden = importedCodeHidden(agg, requester, b.userId, sealed.proposed.travelerIds);
    const isImporter = requester.kind === "member" && requester.userId === b.userId;
    const opened = { proposed: { ...sealed.proposed, private: sealed.proposed.private.flatMap((row) => (hidden(row) ? withoutCodes(row) : [row])) }, unparsed: isImporter ? sealed.unparsed : [] };
    const matchDifferences = visibleMatch ? (e.differences.length ? e.matchDifferences : withStoredPreference(sharedDifferences(visibleMatch.item, opened.proposed), e.matchDifferences)) : [];
    const entry = {
      id: e.id,
      batchId: b.id,
      source: b.source,
      label: b.label,
      proposed: opened.proposed,
      match: visibleMatch
        ? { itemId: visibleMatch.item.id, strength: visibleMatch.strength, title: visibleMatch.item.title, differences: matchDifferences, keepIsFuller: completeness({ ...visibleMatch.item, private: visiblePrivate(visibleMatch.item.private, visibleMatch.item.travelerIds, codeAccessOf(agg), requester, permissionsFor(agg, requester)) }) >= completeness(opened.proposed) }
        : null,
      differences: e.differences,
      unparsed: opened.unparsed,
      kept: keptCodesIn(sealed.proposed.private, hidden, codeAccessOf(agg)),
      createdAt: e.createdAt.toISOString(),
      intent: e.intent,
    };
    const namesRemovedTraveler =
      sealed.proposed.travelerIds.some((id) => !travelerIds.has(id)) || sealed.proposed.private.some((p) => p.travelerId !== null && !travelerIds.has(p.travelerId));
    const repeat = e.intent === "add" && visibleMatch?.strength === "strong" && matchDifferences.length === 0 && !e.differences.length && addsNothingNew(visibleMatch.item, sealed.proposed);
    return { ...entry, repeat, namesRemovedTraveler, clean: e.intent === "add" && (isClean(entry) || repeat) && !namesRemovedTraveler };
  });
}

type StoredState = typeof t.importedItems.$inferSelect["state"];

const STATE_OF_STORED: Record<StoredState, InboxEntryState> = { pending: "Pending", approved: "Approved", merged: "Merged", discarded: "Discarded" };
const STORED_OF_STATE: Record<InboxEntryState, StoredState> = { Pending: "pending", Approved: "approved", Merged: "merged", Discarded: "discarded" };

async function loadEntry(db: DbOrTx, tripId: string, entryId: string, event: InboxEntryEvent, requester: Requester) {
  const [found] = await db
    .select({ row: t.importedItems, importerId: t.importBatches.userId, source: t.importBatches.source })
    .from(t.importedItems)
    .innerJoin(t.importBatches, eq(t.importBatches.id, t.importedItems.batchId))
    .where(and(eq(t.importedItems.id, entryId), eq(t.importedItems.tripId, tripId)));
  if (!found || !importShownTo({ source: found.source, userId: found.importerId }, requester)) throw new EntryGone();
  const { row, importerId } = found;
  transition(inboxEntry, STATE_OF_STORED[row.state], event);
  if (row.intent === "remove" && event !== "discard") throw new NeedsDecision(CANCELLED_CHOICE);
  const proposed = openImport(row).proposed;
  return { ...row, importerId, proposed: { ...proposed, private: proposed.private.map((p) => ({ ...p, addedBy: p.addedBy ?? importerId })) } };
}

async function settleSealed(db: DbOrTx, entryId: string) {
  const [row] = await db.select().from(t.importedItems).where(eq(t.importedItems.id, entryId));
  if (!row) throw new EntryGone();
  const payload = openImport(row);
  await db
    .update(t.importedItems)
    .set({ sealed: sealJson(settledImport(payload), "import", entryId) })
    .where(eq(t.importedItems.id, entryId));
}

async function claimEntry(db: DbOrTx, entryId: string, event: InboxEntryEvent, decision: { decidedBy: string; decidedAt: Date; resultItemId?: string }) {
  const next = transition(inboxEntry, "Pending", event);
  const claimed = await db
    .update(t.importedItems)
    .set({ ...decision, state: STORED_OF_STATE[next] })
    .where(and(eq(t.importedItems.id, entryId), eq(t.importedItems.state, STORED_OF_STATE.Pending)))
    .returning({ id: t.importedItems.id });
  if (claimed.length) {
    await settleSealed(db, entryId);
    return;
  }
  const [current] = await db.select({ state: t.importedItems.state }).from(t.importedItems).where(eq(t.importedItems.id, entryId));
  if (!current) throw new EntryGone();
  throw new InvalidTransition(inboxEntry.name, STATE_OF_STORED[current.state], event);
}

export function resolveImportDifferences(proposed: ProposedItem, differences: Difference[], choices: Choices): ProposedItem {
  const out = structuredClone(proposed);
  for (const d of differences) {
    const pick = choices[d.field];
    if (pick === undefined || pick < 0 || pick >= d.options.length) {
      throw new NeedsDecision(`Choose a value for ${d.field}: ${d.values.join(" or ")}.`);
    }
    applyDifference(out, d, pick);
  }
  return out;
}

export interface Decision {
  choices?: Choices;
  edits?: Partial<ProposedItem>;
  booked?: boolean;
}

export interface Saved {
  itemId: string;
  withoutRemovedTraveler: boolean;
  proposed: ProposedItem;
  intoTitle: string | null;
  activityId: string | null;
}

function onlyKnownTravelers<T extends { travelerIds: string[]; private: ItemPrivate[] }>(record: T, known: Set<string>): { record: T; dropped: boolean } {
  const travelerIds = record.travelerIds.filter((id) => known.has(id));
  const owned = (p: ItemPrivate) => p.travelerId === null || known.has(p.travelerId);
  const priv = record.private.map((p) => (owned(p) ? p : { ...p, travelerId: null, seat: undefined }));
  const dropped = travelerIds.length !== record.travelerIds.length || priv.some((p, i) => p !== record.private[i]);
  return { record: { ...record, travelerIds, private: priv }, dropped };
}

async function approveOnce(ctx: ServiceContext, tripId: string, entryId: string, requester: Requester, decision: Decision): Promise<Saved> {
  if (requester.kind !== "member") throw new NotFound();
  const saved = await ctx.db.transaction(async (tx) => {
    const agg = await requireAggregate(tx, tripId);
    assertCanEditTrip(agg, requester);
    const row = await loadEntry(tx, tripId, entryId, "add", requester);
    const edited = decision.edits
      ? { ...row.proposed, ...decision.edits, status: "confirmed" as const, problems: [] }
      : resolveImportDifferences(row.proposed, row.differences, decision.choices ?? {});
    const { record: known, dropped } = onlyKnownTravelers(edited, new Set(agg.travelers.map((x) => x.id)));
    const everyone = !dropped && (known.travelerIds.length === 0 || agg.travelers.every((x) => known.travelerIds.includes(x.id)));
    const proposal = dropped ? known : withTravelers(known, agg, row.importerId, !everyone);
    const item = proposalToItem(ctx, tripId, requester.userId, proposal, { booked: decision.booked });
    await claimEntry(tx, entryId, "add", { resultItemId: item.id, decidedBy: requester.userId, decidedAt: ctx.now() });
    await saveItem(tx, item);
    await touchTrip(tx, tripId);
    await insertActivity(tx, { tripId, actorId: requester.userId, action: "created", itemId: item.id, via: `import:${row.batchId}`, after: item });
    return { itemId: item.id, withoutRemovedTraveler: dropped, proposed: row.proposed, intoTitle: null, activityId: null };
  });
  await ctx.onTripChanged(tripId);
  return saved;
}

type MergeDecision = Decision & { intoItemId?: string; keep?: Choices; activity?: "merged" | "updated" };

const ALL_IMPORTED: Choices = { start: 1, end: 1, fromAirport: 1, toAirport: 1 };

async function mergeOnce(
  ctx: ServiceContext,
  tripId: string,
  entryId: string,
  requester: Requester,
  decision: MergeDecision,
): Promise<Saved> {
  if (requester.kind !== "member") throw new NotFound();
  const saved = await ctx.db.transaction(async (tx) => {
    const agg = await requireAggregate(tx, tripId);
    assertCanEditTrip(agg, requester);
    const row = await loadEntry(tx, tripId, entryId, "merge", requester);
    const target = agg.items.find((i) => i.id === (decision.intoItemId ?? row.matchItemId));
    if (!target) throw new NotFound("There is nothing to merge this into.");
    assertCanEditItem(agg, requester, target);
    const typed = decision.edits ? { ...row.proposed, ...decision.edits, status: "confirmed" as const, problems: [] } : null;
    if (typed && typed.type !== target.type) throw new NeedsDecision("This is a different kind of item. Add it as a new item instead.");
    const { record: incoming, dropped } = onlyKnownTravelers(typed ?? resolveImportDifferences(row.proposed, row.differences, decision.choices ?? {}), new Set(agg.travelers.map((x) => x.id)));
    const diffs = sharedDifferences(target, incoming);
    const keep = typed ? ALL_IMPORTED : (decision.keep ?? {});
    for (const d of diffs) {
      if (keep[d.field] === undefined) throw new NeedsDecision(`Choose ${d.field}: ${d.values.join(" (current) or ")} (imported).`);
    }
    const combined = mergeRecords(target, incoming, diffs, keep);
    const merged = typed
      ? {
          ...combined,
          title: incoming.title,
          start: incoming.start,
          end: incoming.end,
          startIsEstimated: incoming.startIsEstimated,
          endIsEstimated: incoming.endIsEstimated,
          location: incoming.location,
          flight: incoming.flight ?? combined.flight,
          stay: incoming.stay && { ...incoming.stay, lateArrivalCutoff: target.stay?.lateArrivalCutoff ?? incoming.stay.lateArrivalCutoff },
          transfer: incoming.transfer ?? combined.transfer,
        }
      : combined;
    const known = new Set(target.deadlines.map((d) => d.id));
    const after = {
      ...merged,
      deadlines: merged.deadlines.map((d) =>
        "id" in d && known.has(d.id)
          ? d
          : { id: ctx.newId(), itemId: target.id, kind: d.kind, at: d.at, consequence: d.consequence, source: d.source, confirmedBy: null },
      ),
      updatedBy: requester.userId,
      updatedAt: ctx.now().toISOString(),
    };
    await claimEntry(tx, entryId, "merge", { resultItemId: target.id, decidedBy: requester.userId, decidedAt: ctx.now() });
    await saveItem(tx, after);
    await touchTrip(tx, tripId);
    const action = decision.activity ?? "merged";
    const via = `import:${row.batchId}`;
    const activityId = await insertActivity(tx, { tripId, actorId: requester.userId, action, itemId: target.id, via, before: target, after });
    return { itemId: target.id, withoutRemovedTraveler: dropped, proposed: row.proposed, intoTitle: target.title, activityId };
  });
  await ctx.onTripChanged(tripId);
  return saved;
}

async function retryingRemovedTraveler<T>(save: () => Promise<T>): Promise<T> {
  try {
    return await save();
  } catch (e) {
    if (!(e instanceof UnknownTraveler)) throw e;
    return save();
  }
}

export function approveEntry(ctx: ServiceContext, tripId: string, entryId: string, requester: Requester, decision: Decision = {}): Promise<Saved> {
  return retryingRemovedTraveler(() => approveOnce(ctx, tripId, entryId, requester, decision));
}

export function mergeEntry(
  ctx: ServiceContext,
  tripId: string,
  entryId: string,
  requester: Requester,
  decision: Decision & { intoItemId?: string; keep?: Choices } = {},
): Promise<Saved> {
  return retryingRemovedTraveler(() => mergeOnce(ctx, tripId, entryId, requester, decision));
}

function placeQueriesIn(entries: FormEntries): PlaceQuery[] {
  const type = entries.find(([k]) => k === "type")?.[1];
  if (type === "flight") return [];
  const names = type === "transfer" ? ["from", "to"] : ["place"];
  return entries.filter(([k, v]) => names.includes(k) && v.trim()).map(([, v]) => placeQueryFor(v));
}

export type EditedResult = { ok: true; saved: Saved } | { ok: false; errors: Record<string, string>; values: FormEntries };

export async function decideEdited(ctx: ServiceContext, tripId: string, entryId: string, requester: Requester, intent: "add" | "update", entries: FormEntries): Promise<EditedResult> {
  if (requester.kind !== "member") throw new NotFound();
  const agg = await requireAggregate(ctx.db, tripId);
  assertCanEditTrip(agg, requester);
  const row = await loadEntry(ctx.db, tripId, entryId, intent === "add" ? "add" : "merge", requester);
  const view = projectTrip(agg, requester);
  const known = new Set(agg.travelers.map((x) => x.id));
  const travelerIds = row.proposed.travelerIds.filter((id) => known.has(id));
  const everyone = (ids: readonly string[]) => (ids.length ? ids : [...known]);
  const places = await placeContextFor(ctx, view.items, requester.homeZone, placeQueriesIn(entries));
  const zoneOf: ZoneOf = (query, isoDate) => {
    const resolved = resolvePlace(query, { contextZone: places.zoneOnDate?.(isoDate) ?? null, geocoded: places.geocode?.(query) ?? null });
    return resolved.status === "unknown" ? null : resolved.zone;
  };
  const hidden = importedCodeHidden(agg, requester, row.importerId, row.proposed.travelerIds);
  const codesKept = row.proposed.private.some((p) => hidden(p) && (p.confirmationCode || p.bookingReference));
  const parsed = parseEditForm(entries, { travelerIds, previous: row.proposed.private, wasBooked: true, zoneOf, codesKept });
  if (!parsed.ok) return { ok: false, errors: parsed.errors, values: entries };
  let edits: ProposedItem;
  try {
    const proposal = inputToProposal({ ...parsed.input, travelers: travelerIds }, view.travelers, places, { draft: !parsed.booked, endEstimated: parsed.endEstimated });
    edits = { ...proposal, travelerIds, private: mergeKeptCodes(row.proposed.private, parsed.private, { before: everyone(row.proposed.travelerIds), after: everyone(travelerIds) }, hidden, requester.userId), notes: "", deadlines: row.proposed.deadlines };
  } catch (e) {
    if (e instanceof InputProblem) return { ok: false, errors: { form: e.message }, values: entries };
    throw e;
  }
  const saved = intent === "add" ? await approveEntry(ctx, tripId, entryId, requester, { edits, booked: parsed.booked }) : await updateEntry(ctx, tripId, entryId, requester, { edits });
  return { ok: true, saved };
}

export function updateEntry(ctx: ServiceContext, tripId: string, entryId: string, requester: Requester, decision: Decision & { keep?: Choices } = {}): Promise<Saved> {
  return retryingRemovedTraveler(() => mergeOnce(ctx, tripId, entryId, requester, { ...decision, activity: "updated" }));
}

const visibilityAtDecision = (item: Item) => ({ visibility: item.visibility, createdBy: item.createdBy, visibleToUserIds: item.visibleToUserIds });

export async function keepEntry(ctx: ServiceContext, tripId: string, entryId: string, requester: Requester): Promise<{ proposed: ProposedItem; keptTitle: string }> {
  if (requester.kind !== "member") throw new NotFound();
  const agg = await requireAggregate(ctx.db, tripId);
  assertCanEditTrip(agg, requester);
  const row = await loadEntry(ctx.db, tripId, entryId, "discard", requester);
  const target = row.matchItemId ? agg.items.find((i) => i.id === row.matchItemId) : undefined;
  if (!target || !canSeeItem(target, requester)) throw new NotFound("There is nothing to keep this against.");
  await ctx.db.transaction(async (tx) => {
    await claimEntry(tx, entryId, "discard", { decidedBy: requester.userId, decidedAt: ctx.now() });
    await insertActivity(tx, { tripId, actorId: requester.userId, action: "kept", itemId: target.id, via: `import:${row.batchId}`, after: { title: target.title, seen: visibilityAtDecision(target) } });
  });
  return { proposed: row.proposed, keptTitle: target.title };
}

export async function discardEntry(ctx: ServiceContext, tripId: string, entryId: string, requester: Requester): Promise<ProposedItem> {
  if (requester.kind !== "member") throw new NotFound();
  const agg = await requireAggregate(ctx.db, tripId);
  assertCanEditTrip(agg, requester);
  const row = await loadEntry(ctx.db, tripId, entryId, "discard", requester);
  const matched = row.matchItemId ? (agg.items.find((i) => i.id === row.matchItemId) ?? null) : null;
  await ctx.db.transaction(async (tx) => {
    await claimEntry(tx, entryId, "discard", { decidedBy: requester.userId, decidedAt: ctx.now() });
    await insertActivity(tx, { tripId, actorId: requester.userId, action: "discarded", itemId: matched?.id ?? null, via: `import:${row.batchId}`, after: { title: row.proposed.title, seen: matched ? visibilityAtDecision(matched) : null } });
  });
  return row.proposed;
}

export interface AddAllResult {
  added: number;
  repeatsRemoved: number;
  alreadyDecided: number;
  alreadyByYou: number;
  needYou: number;
  withoutRemovedTraveler: number;
}

export async function approveAllClean(ctx: ServiceContext, tripId: string, requester: Requester, seen?: string[]): Promise<AddAllResult> {
  const inbox = await listInbox(ctx, tripId, requester);
  const pending = new Map(inbox.map((e) => [e.id, e]));
  const ids = seen ?? inbox.filter((e) => e.clean).map((e) => e.id);
  const result: AddAllResult = { added: 0, repeatsRemoved: 0, alreadyDecided: 0, alreadyByYou: 0, needYou: 0, withoutRemovedTraveler: 0 };
  const settled = async (id: string) => {
    const decided = await decidedEntry(ctx, tripId, id, requester);
    if (decided?.by === "You") result.alreadyByYou += 1;
    else result.alreadyDecided += 1;
  };
  for (const id of ids) {
    if (!pending.get(id)?.clean) {
      if (pending.has(id)) result.needYou += 1;
      else await settled(id);
      continue;
    }
    try {
      if (pending.get(id)?.repeat) {
        await discardEntry(ctx, tripId, id, requester);
        result.repeatsRemoved += 1;
        continue;
      }
      const saved = await approveEntry(ctx, tripId, id, requester);
      result.added += 1;
      if (saved.withoutRemovedTraveler) result.withoutRemovedTraveler += 1;
    } catch (err) {
      if (err instanceof InvalidTransition || err instanceof EntryGone) await settled(id);
      else if (err instanceof NeedsDecision) result.needYou += 1;
      else throw err;
    }
  }
  return result;
}

export interface DecidedEntry {
  state: "approved" | "merged" | "discarded";
  by: string | null;
  proposed: ProposedItem;
  intoVisible: boolean;
}

export async function decidedEntry(ctx: ServiceContext, tripId: string, entryId: string, requester: Requester): Promise<DecidedEntry | null> {
  if (requester.kind !== "member") throw new NotFound();
  assertCanEditTrip(await requireAggregate(ctx.db, tripId), requester);
  const [found] = await ctx.db
    .select({ row: t.importedItems, source: t.importBatches.source, importerId: t.importBatches.userId })
    .from(t.importedItems)
    .innerJoin(t.importBatches, eq(t.importBatches.id, t.importedItems.batchId))
    .where(and(eq(t.importedItems.id, entryId), eq(t.importedItems.tripId, tripId)));
  if (!found || !importShownTo({ source: found.source, userId: found.importerId }, requester)) return null;
  const { row } = found;
  if (row.state === "pending") return null;
  const [member] = row.decidedBy
    ? await ctx.db
        .select({ name: t.users.name })
        .from(t.memberships)
        .innerJoin(t.users, eq(t.users.id, t.memberships.userId))
        .where(and(eq(t.memberships.tripId, tripId), eq(t.memberships.userId, row.decidedBy)))
    : [];
  const by = row.decidedBy === requester.userId ? "You" : (member?.name.split(" ")[0] ?? null);
  const agg = await requireAggregate(ctx.db, tripId);
  const into = row.resultItemId ? agg.items.find((i) => i.id === row.resultItemId) : undefined;
  return { state: row.state, by, proposed: openImport(row).proposed, intoVisible: into !== undefined && canSeeItem(into, requester) };
}

export async function disagreementFindings(ctx: ServiceContext, tripId: string, requester: Requester): Promise<Finding[]> {
  const agg = await requireAggregate(ctx.db, tripId);
  if (!permissionsFor(agg, requester).canEdit) return [];
  const entries = await listInbox(ctx, tripId, requester);
  return entries
    .flatMap((e) =>
      [...e.differences, ...(e.match?.differences ?? [])].map((d) => ({
        key: `records_disagree|${e.id}|${d.field}`,
        kind: "records_disagree" as const,
        sentence: `Two records for ${e.proposed.title} disagree on ${d.field === "start" ? "departure" : d.field === "end" ? "arrival" : d.field}: ${d.values.join(" and ")}.`,
        itemIds: e.match ? [e.match.itemId] : [],
        actions: recordsDisagreeActions(tripId, e.id),
      })),
    );
}

export const CANCELLED_CHOICE = "Gmail says this booking was cancelled. Delete it or keep it.";
export const GMAIL_BATCH_LABEL = "Gmail bookings";

export interface GmailPlan {
  add: { key: string; event: CalendarEvent; matchTo: string | null; replaces: string | null }[];
  remove: string[];
  cancel: { key: string; itemId: string }[];
}

export type GmailWritten =
  | { key: string; kind: "entry"; importedItemId: string; itemId: string | null; matched: boolean }
  | { key: string; kind: "already"; itemId: string }
  | { key: string; kind: "unchanged" }
  | { key: string; kind: "unreadable" }
  | { key: string; kind: "cancelEntry"; importedItemId: string; itemId: string }
  | { key: string; kind: "cancelQuiet"; itemId: string | null };

type GmailDraft = { key: string; draft: InboxEntryDraft; intent: "add" | "remove"; id: string };

const sharedWithEveryone = (item: Item) => item.visibility === "everyone";

function cancelledProposal(item: Item): ProposedItem {
  return {
    type: item.type,
    title: item.title,
    start: item.start,
    end: item.end,
    startIsEstimated: item.startIsEstimated,
    endIsEstimated: item.endIsEstimated,
    location: null,
    flight: item.flight,
    stay: item.stay,
    transfer: item.transfer,
    travelerIds: item.travelerIds,
    private: [],
    deadlines: [],
    notes: "",
    status: "confirmed",
    problems: [],
  };
}

export async function importGmailBookings(
  ctx: ServiceContext,
  tripId: string,
  requester: Requester,
  plan: GmailPlan,
  record: (tx: DbOrTx, written: GmailWritten[]) => Promise<void>,
  placeBudget?: AbortSignal,
): Promise<GmailWritten[]> {
  if (requester.kind !== "member") throw new NotFound();
  const agg = await requireAggregate(ctx.db, tripId);
  assertCanEditTrip(agg, requester);
  const view = projectTrip(agg, requester);
  const me = agg.travelers.find((x) => x.userId === requester.userId);
  const everyone = agg.travelers.map((x) => x.id);
  const places = await placeContextFor(ctx, view.items, requester.homeZone, plan.add.map((a) => ({ address: a.event.location || undefined })), { budget: placeBudget, stopOnError: true });
  const written: GmailWritten[] = [];
  const drafts: GmailDraft[] = [];
  const visible = (id: string | null) => (id ? agg.items.find((i) => i.id === id && canSeeItem(i, requester)) : undefined);
  const replaced: string[] = [];
  for (const { key, event, matchTo, replaces } of plan.add) {
    let draft: InboxEntryDraft | undefined;
    try {
      [draft] = planCalendarImport([event], view.items, { calendarTravelers: {}, defaultTravelerIds: me ? [me.id] : everyone, groupTravelerIds: everyone, homeZone: requester.homeZone, geocode: places.geocode });
    } catch (e) {
      if (!(e instanceof InputProblem)) throw e;
    }
    if (!draft) {
      written.push({ key, kind: "unreadable" });
      continue;
    }
    const linked = matchTo ? agg.items.find((i) => i.id === matchTo) : undefined;
    if (linked && !sharedWithEveryone(linked)) {
      if (replaces) replaced.push(replaces);
      written.push({ key, kind: "unchanged" });
      continue;
    }
    const matchedId = draft.match?.itemId;
    const candidate = matchedId ? agg.items.find((i) => i.id === matchedId) : undefined;
    if (candidate && !sharedWithEveryone(candidate)) {
      if (replaces) replaced.push(replaces);
      if (draft.match?.strength === "strong") {
        written.push({ key, kind: "already", itemId: candidate.id });
        continue;
      }
      draft = { ...draft, match: null };
    }
    const forced = visible(matchTo);
    const target = forced ?? (draft.match?.strength === "strong" && !draft.differences.length ? visible(draft.match.itemId) : undefined);
    const same = target !== undefined && sharedDifferences(target, draft.proposed).length === 0 && addsNothingNew(target, draft.proposed);
    if (forced && same) {
      written.push({ key, kind: "unchanged" });
      continue;
    }
    if (replaces) replaced.push(replaces);
    if (!forced && target && same) {
      written.push({ key, kind: "already", itemId: target.id });
      continue;
    }
    const entry = forced ? { ...draft, match: { itemId: forced.id, strength: "strong" as const, differences: sharedDifferences(forced, draft.proposed) } } : draft;
    const id = ctx.newId();
    drafts.push({ key, draft: entry, intent: "add", id });
    written.push({ key, kind: "entry", importedItemId: id, itemId: forced?.id ?? null, matched: entry.match !== null });
  }
  for (const { key, itemId } of plan.cancel) {
    const item = visible(itemId);
    if (!item || !sharedWithEveryone(item)) {
      written.push({ key, kind: "cancelQuiet", itemId: item?.id ?? null });
      continue;
    }
    const id = ctx.newId();
    drafts.push({ key, intent: "remove", id, draft: { proposed: cancelledProposal(item), raw: [], match: { itemId: item.id, strength: "strong", differences: [] }, differences: [], unparsed: [] } });
    written.push({ key, kind: "cancelEntry", importedItemId: id, itemId: item.id });
  }
  await ctx.db.transaction(async (tx) => {
    const removed = [...plan.remove, ...replaced];
    if (removed.length) await tx.delete(t.importedItems).where(and(eq(t.importedItems.tripId, tripId), inArray(t.importedItems.id, removed), eq(t.importedItems.state, "pending")));
    if (drafts.length) {
      const batchId = ctx.newId();
      await tx.insert(t.importBatches).values({ id: batchId, tripId, userId: requester.userId, source: "gmail", label: GMAIL_BATCH_LABEL });
      await tx.insert(t.importedItems).values(
        drafts.map(({ draft: d, intent, id }) => ({
          id,
          batchId,
          tripId,
          intent,
          sealed: sealJson({ raw: d.raw, proposed: d.proposed, unparsed: d.unparsed }, "import", id),
          matchItemId: d.match?.itemId ?? null,
          matchStrength: d.match?.strength ?? null,
          differences: d.differences,
          matchDifferences: d.match?.differences ?? [],
        })),
      );
      await insertActivity(tx, { tripId, actorId: requester.userId, action: "imported", via: `import:${batchId}`, after: { batchId, count: drafts.length, source: "gmail" } });
    }
    await record(tx, written);
  });
  return written;
}

export type CancelledDecision = { kind: "deleted"; title: string; activityId: string } | { kind: "gone"; title: string };

export async function deleteCancelledItem(ctx: ServiceContext, tripId: string, entryId: string, requester: Requester): Promise<CancelledDecision> {
  if (requester.kind !== "member") throw new NotFound();
  const decided = await ctx.db.transaction(async (tx): Promise<CancelledDecision> => {
    const agg = await requireAggregate(tx, tripId);
    assertCanEditTrip(agg, requester);
    const row = await loadEntry(tx, tripId, entryId, "discard", requester);
    if (row.intent !== "remove") throw new NeedsDecision("This entry adds a booking. Add it or discard it.");
    const target = row.matchItemId ? agg.items.find((i) => i.id === row.matchItemId && canSeeItem(i, requester)) : undefined;
    await claimEntry(tx, entryId, "discard", { decidedBy: requester.userId, decidedAt: ctx.now() });
    if (!target) return { kind: "gone", title: row.proposed.title };
    await lockItemRow(tx, tripId, target.id);
    assertCanEditItem(agg, requester, target);
    await deleteItem(tx, tripId, target.id);
    await touchTrip(tx, tripId);
    const activityId = await insertActivity(tx, { tripId, actorId: requester.userId, action: "deleted", itemId: target.id, before: target });
    return { kind: "deleted", title: target.title, activityId };
  });
  if (decided.kind === "deleted") await ctx.onTripChanged(tripId);
  return decided;
}
