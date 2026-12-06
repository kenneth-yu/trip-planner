import { createHash } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import * as t from "../db/schema";
import { deleteItem, loadTripAggregate, lockItemRow, saveItem, touchTrip, tripOutlinesForUser, tripsForUser, UnknownTraveler, type DbOrTx } from "../repo/trip-repo";
import { insertActivity } from "../repo/activity-repo";
import type { ServiceContext } from "./context";
import { AccessDenied, assertCanEditItem, assertCanEditTrip, canSeeItem, keepHiddenCodes, keptCodes, projectTrip, type KeptCodes, type TripView } from "@/domain/visibility/project";
import { itemPatchSchema, type ItemPatch } from "@/domain/item-patch";
import { withoutBookedOnly } from "@/domain/drafts";
import { inputToProposal, InputProblem, placeQueries } from "@/domain/import/quick-add";
import { placeContextFor } from "./place-service";
import type { ProposedItem } from "@/domain/import/proposal";
import { keptCity, type PlaceContext } from "@/domain/time/resolve-place";
import type { Item, Requester, TripAggregate, Visibility } from "@/domain/types";
import { orderTrips, type TripListing } from "@/domain/timeline/trip-order";
import { defaultTravelers, storedTravelers } from "@/domain/people/personal";

type MemberRequester = Extract<Requester, { kind: "member" }>;

export class NotFound extends Error {
  constructor(message = "That trip or item does not exist, or you cannot see it.") {
    super(message);
    this.name = "NotFound";
  }
}

export async function requireAggregate(db: DbOrTx, tripId: string): Promise<TripAggregate> {
  const agg = await loadTripAggregate(db, tripId);
  if (!agg) throw new NotFound();
  return agg;
}

export async function getTripView(ctx: ServiceContext, tripId: string, requester: Requester): Promise<TripView> {
  return projectTrip(await requireAggregate(ctx.db, tripId), requester);
}

export async function listTrips(ctx: ServiceContext, userId: string) {
  return tripsForUser(ctx.db, userId);
}

export async function listYourTrips(ctx: ServiceContext, requester: MemberRequester): Promise<TripListing> {
  const outlines = await tripOutlinesForUser(ctx.db, requester.userId);
  const trips = outlines.map(({ outline, role }) => ({ view: projectTrip(outline, requester), role, createdAt: outline.trip.createdAt }));
  return orderTrips(trips, ctx.now().getTime());
}

export async function createTrip(ctx: ServiceContext, owner: { id: string; name: string }, name: string): Promise<string> {
  const trimmed = name.trim();
  if (!trimmed) throw new InputProblem("Enter a trip name.");
  const tripId = ctx.newId();
  await ctx.db.transaction(async (tx) => {
    await tx.insert(t.trips).values({ id: tripId, name: trimmed, ownerId: owner.id });
    await tx.insert(t.memberships).values({ tripId, userId: owner.id, role: "owner" });
    await tx.insert(t.travelers).values({ id: ctx.newId(), tripId, name: owner.name, userId: owner.id });
  });
  return tripId;
}

export interface ItemSharing {
  visibility?: Visibility;
  visibleToUserIds?: string[];
  showAsBusy?: boolean;
  booked?: boolean;
}

export function proposalToItem(ctx: ServiceContext, tripId: string, actorId: string, p: ProposedItem, sharing: ItemSharing = {}): Item {
  const id = ctx.newId();
  const now = ctx.now().toISOString();
  return {
    id,
    tripId,
    type: p.type,
    title: p.title,
    start: p.start,
    end: p.end,
    startIsEstimated: p.startIsEstimated,
    endIsEstimated: p.endIsEstimated,
    location: p.location,
    flight: p.flight,
    stay: p.stay,
    transfer: p.transfer,
    travelerIds: p.travelerIds,
    visibility: sharing.visibility ?? "everyone",
    visibleToUserIds: sharing.visibility === "specific" ? (sharing.visibleToUserIds ?? []) : [],
    showAsBusy: sharing.showAsBusy ?? false,
    booked: sharing.booked ?? true,
    status: p.status,
    notes: p.notes,
    flags: p.problems,
    private: p.private,
    deadlines: p.deadlines.map((d) => ({
      id: ctx.newId(),
      itemId: id,
      kind: d.kind,
      at: d.at,
      consequence: d.consequence,
      source: d.source,
      confirmedBy: d.source === "manual" ? actorId : null,
    })),
    createdBy: actorId,
    updatedBy: actorId,
    createdAt: now,
    updatedAt: now,
  };
}

function memberId(requester: Requester): string {
  if (requester.kind !== "member") throw new AccessDenied("Sign in to change this trip.");
  return requester.userId;
}

export function idempotentItemId(userId: string, tripId: string, key: string): string {
  const hex = createHash("sha256").update(`quick-add:${userId}:${tripId}:${key}`).digest("hex");
  const variant = ((Number.parseInt(hex.charAt(16), 16) & 0x3) | 0x8).toString(16);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

function namesTravelers(input: unknown): boolean {
  if (typeof input !== "object" || input === null || !("travelers" in input)) return false;
  return Array.isArray(input.travelers) && input.travelers.length > 0;
}

export function withTravelers(p: ProposedItem, agg: Pick<TripAggregate, "travelers">, actorId: string, named: boolean): ProposedItem {
  const all = agg.travelers.map((x) => x.id);
  const me = agg.travelers.find((x) => x.userId === actorId)?.id ?? null;
  const picked = named ? p.travelerIds : me === null ? [] : defaultTravelers(p.type, me, all);
  const travelerIds = storedTravelers(p.type, picked, all);
  return { ...p, travelerIds };
}

export interface QuickAddOptions {
  idempotencyKey?: string;
  endEstimated?: boolean;
  within?: DbOrTx;
  places?: PlaceContext;
}

export async function quickAddItem(
  ctx: ServiceContext,
  tripId: string,
  requester: Requester,
  input: unknown,
  sharing: ItemSharing = {},
  options: QuickAddOptions = {},
): Promise<Item> {
  const actorId = memberId(requester);
  const before = await requireAggregate(options.within ?? ctx.db, tripId);
  assertCanEditTrip(before, requester);
  const places = options.places ?? (await placeContextFor(ctx, projectTrip(before, requester).items, requester.homeZone, placeQueries(input)));
  const fixedId = options.idempotencyKey ? idempotentItemId(actorId, tripId, options.idempotencyKey) : null;
  const write = async (tx: DbOrTx) => {
    if (fixedId) await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${fixedId}))`);
    const agg = await requireAggregate(tx, tripId);
    assertCanEditTrip(agg, requester);
    const existing = fixedId ? agg.items.find((i) => i.id === fixedId) : undefined;
    if (existing) return { item: existing, added: false };
    const proposal = withTravelers(inputToProposal(input, agg.travelers, places, { draft: sharing.booked === false, endEstimated: options.endEstimated }), agg, actorId, namesTravelers(input));
    const built = proposalToItem(ctx, tripId, actorId, proposal, sharing);
    const proposed = built.booked ? built : withoutBookedOnly(built);
    const created = fixedId ? { ...proposed, id: fixedId } : proposed;
    await saveItem(tx, created);
    await touchTrip(tx, tripId);
    await insertActivity(tx, { tripId, actorId, action: "created", itemId: created.id, after: created });
    return { item: created, added: true };
  };
  const outcome = options.within ? await write(options.within) : await ctx.db.transaction(write);
  if (outcome.added && !options.within) await ctx.onTripChanged(tripId);
  return outcome.item;
}

export type { ItemPatch };

const ItemId = z.string().uuid();

async function lockItem(tx: DbOrTx, tripId: string, itemId: string): Promise<void> {
  if (!ItemId.safeParse(itemId).success) throw new NotFound();
  await lockItemRow(tx, tripId, itemId);
}

export async function updateItem(ctx: ServiceContext, tripId: string, itemId: string, requester: Requester, rawPatch: ItemPatch): Promise<Item> {
  return (await changeItem(ctx, tripId, itemId, requester, rawPatch)).item;
}

export type PatchFromLocked = (before: Item, agg: TripAggregate) => ItemPatch;

function parsePatch(rawPatch: ItemPatch): ItemPatch {
  const parsed = itemPatchSchema.safeParse(rawPatch);
  if (!parsed.success) throw new InputProblem("That change is not valid.");
  return parsed.data;
}

function lockedPatch(rawPatch: ItemPatch | PatchFromLocked): PatchFromLocked {
  if (typeof rawPatch === "function") return (before, agg) => parsePatch(rawPatch(before, agg));
  const patch = parsePatch(rawPatch);
  return () => patch;
}

export async function changeItem(ctx: ServiceContext, tripId: string, itemId: string, requester: Requester, rawPatch: ItemPatch | PatchFromLocked): Promise<{ item: Item; activityId: string }> {
  const actorId = memberId(requester);
  const patchFor = lockedPatch(rawPatch);
  const updated = await ctx.db.transaction(async (tx) => {
    await lockItem(tx, tripId, itemId);
    const agg = await requireAggregate(tx, tripId);
    const before = agg.items.find((i) => i.id === itemId);
    if (!before || !canSeeItem(before, requester)) throw new NotFound();
    assertCanEditItem(agg, requester, before);
    const patch = patchFor(before, agg);
    if (patch.location) patch.location = keptCity(before.location, patch.location);
    if ((patch.visibility || patch.visibleToUserIds || patch.showAsBusy !== undefined) && before.createdBy !== actorId) {
      throw new AccessDenied("Only the person who added this can change who sees it.");
    }
    if (patch.booked === false && before.booked && before.createdBy !== actorId) {
      throw new InputProblem("Only the person who added this can make it not booked yet.");
    }
    const knownTravelers = new Set(agg.travelers.map((x) => x.id));
    if (patch.travelerIds?.some((id) => !knownTravelers.has(id))) throw new UnknownTraveler();
    if (patch.travelerIds) patch.travelerIds = storedTravelers(before.type, patch.travelerIds, [...knownTravelers]);
    const travelerIds = patch.travelerIds ?? before.travelerIds;
    const onItem = (id: string) => (travelerIds.length ? travelerIds.includes(id) : knownTravelers.has(id));
    if (patch.private?.some((row) => row.travelerId !== null && !onItem(row.travelerId))) throw new InputProblem("That change is not valid.");
    if (patch.private) patch.private = keepHiddenCodes(before, patch.private, travelerIds, agg, requester);
    const reviewed = patch.status === "confirmed" || patch.location !== undefined || patch.start !== undefined || patch.end !== undefined;
    const merged: Item = {
      ...before,
      ...patch,
      status: reviewed && patch.status !== "needs_review" ? "confirmed" : (patch.status ?? before.status),
      flags: patch.flags ?? (reviewed ? [] : before.flags),
      updatedBy: actorId,
      updatedAt: ctx.now().toISOString(),
    };
    const notBooked = merged.booked ? merged : withoutBookedOnly(merged);
    const after = merged.booked ? merged : { ...notBooked, private: keepHiddenCodes(before, notBooked.private, travelerIds, agg, requester) };
    if (after.end.at < after.start.at) throw new InputProblem("The end is before the start.");
    await saveItem(tx, after);
    await touchTrip(tx, tripId);
    const activityId = await insertActivity(tx, { tripId, actorId, action: "updated", itemId, before, after });
    return { item: after, activityId };
  });
  await ctx.onTripChanged(tripId);
  return updated;
}

export async function removeItem(ctx: ServiceContext, tripId: string, itemId: string, requester: Requester): Promise<string> {
  const actorId = memberId(requester);
  const activityId = await ctx.db.transaction(async (tx) => {
    await lockItem(tx, tripId, itemId);
    const agg = await requireAggregate(tx, tripId);
    const before = agg.items.find((i) => i.id === itemId);
    if (!before || !canSeeItem(before, requester)) throw new NotFound();
    assertCanEditItem(agg, requester, before);
    await deleteItem(tx, tripId, itemId);
    await touchTrip(tx, tripId);
    return insertActivity(tx, { tripId, actorId, action: "deleted", itemId, before });
  });
  await ctx.onTripChanged(tripId);
  return activityId;
}

export async function keptCodesOn(ctx: ServiceContext, tripId: string, requester: Requester, itemId: string): Promise<KeptCodes> {
  const agg = await requireAggregate(ctx.db, tripId);
  const item = agg.items.find((i) => i.id === itemId);
  if (!item || !canSeeItem(item, requester)) throw new NotFound();
  assertCanEditItem(agg, requester, item);
  return keptCodes(agg, requester, item);
}

export async function viewerTravelerId(ctx: ServiceContext, tripId: string, requester: Requester): Promise<string | null> {
  if (requester.kind !== "member") return null;
  const agg = await requireAggregate(ctx.db, tripId);
  return agg.travelers.find((x) => x.userId === requester.userId)?.id ?? null;
}

export async function getUser(ctx: ServiceContext, userId: string) {
  const [u] = await ctx.db.select().from(t.users).where(eq(t.users.id, userId));
  return u ?? null;
}
