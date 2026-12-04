import { whereAt } from "../time/days";
import { SENSITIVE_FIELDS, type Deadline, type Item, type ItemPrivate, type Requester, type Role, type TripAggregate, type Traveler, type ZonedTime } from "../types";

export interface VisibleDeadline extends Omit<Deadline, "confirmedBy"> {
  confirmed: boolean;
}

export interface VisibleItem extends Omit<Item, "private" | "deadlines" | "visibleToUserIds" | "createdBy" | "updatedBy"> {
  private: ItemPrivate[];
  deadlines: VisibleDeadline[];
  createdBy: string | null;
  updatedBy: string | null;
  visibleToUserIds: string[];
}

export interface BusyBlock {
  key: string;
  start: ZonedTime;
  end: ZonedTime;
}

export interface Permissions {
  role: Role | "link";
  canEdit: boolean;
  canSeeSensitive: boolean;
  canSeeDeadlines: boolean;
  canManageSharing: boolean;
}

export interface TripView {
  trip: { id: string; name: string; viewersSeeDeadlines?: boolean };
  travelers: Pick<Traveler, "id" | "name">[];
  items: VisibleItem[];
  busy: BusyBlock[];
  permissions: Permissions;
  homeZone: string;
  viewerUserId: string | null;
  viewerTravelerId: string | null;
  notYours?: VisibleItem[];
}

export class AccessDenied extends Error {
  constructor(message = "You do not have access to this trip.") {
    super(message);
    this.name = "AccessDenied";
  }
}

export function permissionsFor(agg: TripAggregate, requester: Requester): Permissions {
  if (requester.kind === "link") {
    if (!agg.shareLink?.enabled) throw new AccessDenied("That link has been turned off. Ask the trip owner for a new one.");
    return {
      role: "link",
      canEdit: false,
      canSeeSensitive: false,
      canSeeDeadlines: agg.shareLink.showsDeadlines,
      canManageSharing: false,
    };
  }
  const membership = agg.memberships.find((m) => m.userId === requester.userId);
  if (!membership) throw new AccessDenied();
  const role = membership.role;
  const isEditor = role === "owner" || role === "editor";
  return {
    role,
    canEdit: isEditor,
    canSeeSensitive: isEditor,
    canSeeDeadlines: isEditor || agg.trip.viewersSeeDeadlines,
    canManageSharing: role === "owner",
  };
}

export function canSeeItem(item: Item, requester: Requester): boolean {
  if (item.visibility === "everyone") return true;
  if (requester.kind === "link") return false;
  if (item.createdBy === requester.userId) return true;
  return item.visibility === "specific" && item.visibleToUserIds.includes(requester.userId);
}

export const CODE_FIELDS = ["confirmationCode", "bookingReference"] as const satisfies readonly (keyof ItemPrivate)[];

export interface CodeAccess {
  ownerId: string;
  members: ReadonlySet<string>;
  travelerMember: ReadonlyMap<string, string>;
  allTravelerIds: readonly string[];
}

export function codeAccessOf(agg: Pick<TripAggregate, "trip" | "memberships" | "travelers">): CodeAccess {
  const members = new Set(agg.memberships.map((m) => m.userId));
  const travelerMember = new Map(agg.travelers.flatMap((t) => (t.userId !== null && members.has(t.userId) ? [[t.id, t.userId] as const] : [])));
  return { ownerId: agg.trip.ownerId, members, travelerMember, allTravelerIds: agg.travelers.map((t) => t.id) };
}

export function hasCode(row: ItemPrivate): boolean {
  return CODE_FIELDS.some((f) => Boolean(row[f]));
}

function keeperOf(row: ItemPrivate, access: CodeAccess): string {
  return row.addedBy && access.members.has(row.addedBy) ? row.addedBy : access.ownerId;
}

function memberHolders(row: ItemPrivate, travelerIds: readonly string[], access: CodeAccess): string[] {
  if (row.travelerId !== null) {
    const member = access.travelerMember.get(row.travelerId);
    return member ? [member] : [];
  }
  const onBooking = travelerIds.length > 0 ? travelerIds : access.allTravelerIds;
  return [...new Set(onBooking.flatMap((id) => access.travelerMember.get(id) ?? []))];
}

export function codeHolders(row: ItemPrivate, travelerIds: readonly string[], access: CodeAccess): string[] {
  const members = memberHolders(row, travelerIds, access);
  return members.length > 0 ? members : [keeperOf(row, access)];
}

export function seesCode(row: ItemPrivate, travelerIds: readonly string[], access: CodeAccess, requester: Requester, perms: Pick<Permissions, "canSeeSensitive">): boolean {
  if (!perms.canSeeSensitive || requester.kind !== "member") return false;
  return codeHolders(row, travelerIds, access).includes(requester.userId);
}

function compactRow(row: ItemPrivate): ItemPrivate[] {
  return SENSITIVE_FIELDS.some((field) => row[field] !== undefined) ? [row] : [];
}

export function withoutCodes(row: ItemPrivate): ItemPrivate[] {
  const { travelerId, seat, phone, price, bookingSite } = structuredClone(row);
  return compactRow({ travelerId, ...(seat === undefined ? {} : { seat }), ...(phone === undefined ? {} : { phone }), ...(price === undefined ? {} : { price }), ...(bookingSite === undefined ? {} : { bookingSite }) });
}

export function visiblePrivate(rows: readonly ItemPrivate[], travelerIds: readonly string[], access: CodeAccess, requester: Requester, perms: Pick<Permissions, "canSeeSensitive">): ItemPrivate[] {
  if (!perms.canSeeSensitive) return [];
  return rows.flatMap((row) => {
    if (hasCode(row) && !seesCode(row, travelerIds, access, requester, perms)) return withoutCodes(row);
    const copy = structuredClone(row);
    delete copy.addedBy;
    return [copy];
  });
}

export interface KeptCodes {
  travelers: { id: string; linked: boolean }[];
  shared: boolean;
}

export function keptCodesIn(rows: readonly ItemPrivate[], hidden: (row: ItemPrivate) => boolean, access: CodeAccess): KeptCodes {
  const kept = rows.filter((row) => hasCode(row) && hidden(row));
  return {
    travelers: [...new Set(kept.flatMap((row) => (row.travelerId === null ? [] : [row.travelerId])))].map((id) => ({ id, linked: access.travelerMember.has(id) })),
    shared: kept.some((row) => row.travelerId === null),
  };
}

export function keptCodes(agg: TripAggregate, requester: Requester, item: Item): KeptCodes {
  const perms = permissionsFor(agg, requester);
  const access = codeAccessOf(agg);
  const rows = item.travelerIds.length === 0 ? item.private : item.private.filter((row) => row.travelerId === null || item.travelerIds.includes(row.travelerId));
  return keptCodesIn(rows, (row) => !seesCode(row, item.travelerIds, access, requester, perms), access);
}

const sameCodes = (a: ItemPrivate, b: ItemPrivate) => CODE_FIELDS.every((f) => (a[f] || undefined) === (b[f] || undefined));

function sameValue(a: unknown, b: unknown): boolean {
  return a === undefined || b === undefined || JSON.stringify(a) === JSON.stringify(b);
}

function foldInto(row: ItemPrivate, other: ItemPrivate): ItemPrivate | null {
  if (!SENSITIVE_FIELDS.every((field) => sameValue(row[field], other[field]))) return null;
  const merged: ItemPrivate = { ...structuredClone(other), ...structuredClone(row) };
  for (const field of SENSITIVE_FIELDS) if (merged[field] === undefined) delete merged[field];
  const adder = hasCode(row) ? row.addedBy : hasCode(other) ? other.addedBy : (row.addedBy ?? other.addedBy);
  if (adder === undefined) delete merged.addedBy;
  else merged.addedBy = adder;
  return merged;
}

export function oneRowPerTraveler(rows: readonly ItemPrivate[]): ItemPrivate[] {
  const out: ItemPrivate[] = [];
  for (const row of rows) {
    const at = out.findIndex((kept) => kept.travelerId === row.travelerId && foldInto(row, kept) !== null);
    const merged = at === -1 ? null : foldInto(row, out[at]);
    if (merged) out[at] = merged;
    else out.push(row);
  }
  return out;
}

export interface OnItem {
  before: readonly string[];
  after: readonly string[];
}

export function mergeKeptCodes(stored: readonly ItemPrivate[], rows: readonly ItemPrivate[], onItem: OnItem, hidden: (row: ItemPrivate) => boolean, actor: string | null): ItemPrivate[] {
  const before = oneRowPerTraveler(stored);
  const offItem = (row: ItemPrivate) => row.travelerId !== null && (!onItem.before.includes(row.travelerId) || !onItem.after.includes(row.travelerId));
  const keptRows = before.filter((row) => hasCode(row) && (hidden(row) || offItem(row)));
  const unmatched = new Set(keptRows);
  const own = oneRowPerTraveler(rows).flatMap((row) => {
    const kept = keptRows.find((k) => k.travelerId === row.travelerId && unmatched.has(k));
    if (kept) {
      unmatched.delete(kept);
      return compactRow({ ...row, confirmationCode: kept.confirmationCode, bookingReference: kept.bookingReference, notes: kept.notes ?? row.notes, addedBy: kept.addedBy ?? actor });
    }
    const was = before.find((p) => p.travelerId === row.travelerId && !keptRows.includes(p));
    const addedBy = was && sameCodes(was, row) ? (was.addedBy ?? actor) : actor;
    return compactRow({ ...row, addedBy });
  });
  const kept = [...unmatched].flatMap((row) => compactRow({ travelerId: row.travelerId, confirmationCode: row.confirmationCode, bookingReference: row.bookingReference, notes: row.notes, addedBy: row.addedBy ?? actor }));
  return [...own, ...kept];
}

function ownedBy(row: ItemPrivate, travelerIds: readonly string[], access: CodeAccess, userId: string): boolean {
  const members = memberHolders(row, travelerIds, access);
  return members.length === 1 && members[0] === userId;
}

export function onlyKeptCode(row: ItemPrivate): boolean {
  return hasCode(row) && withoutCodes(row).length === 0;
}

export function privateWithoutTraveler(item: Pick<Item, "private">, travelerId: string): ItemPrivate[] | null {
  return item.private.some((row) => row.travelerId === travelerId) ? item.private.filter((row) => row.travelerId !== travelerId) : null;
}

export function restorableCodes(target: Pick<Item, "private" | "travelerIds">, now: Pick<Item, "private"> | null, access: CodeAccess, actorId: string): ItemPrivate[] {
  const stored = oneRowPerTraveler(now?.private ?? []);
  return target.private.flatMap((row) => {
    if (!hasCode(row)) return [row];
    if (stored.some((s) => s.travelerId === row.travelerId && sameCodes(s, row))) return [row];
    if (row.addedBy === actorId || memberHolders(row, target.travelerIds, access).length > 0) return [row];
    return withoutCodes(row);
  });
}

export function privateAfterLeaving(item: Pick<Item, "private" | "travelerIds">, access: CodeAccess, userId: string): ItemPrivate[] | null {
  const leaving = item.private.filter((row) => hasCode(row) && ownedBy(row, item.travelerIds, access, userId));
  if (leaving.length === 0) return null;
  return item.private.flatMap((row) => (leaving.includes(row) ? withoutCodes(row) : [row]));
}

export function keepHiddenCodes(before: Item, rows: readonly ItemPrivate[], travelerIds: readonly string[], agg: TripAggregate, requester: Requester): ItemPrivate[] {
  const perms = permissionsFor(agg, requester);
  const access = codeAccessOf(agg);
  const actor = requester.kind === "member" ? requester.userId : null;
  const everyone = (ids: readonly string[]) => (ids.length ? ids : access.allTravelerIds);
  return mergeKeptCodes(before.private, rows, { before: everyone(before.travelerIds), after: everyone(travelerIds) }, (row) => !seesCode(row, before.travelerIds, access, requester, perms), actor);
}

export function importedCodeHidden(agg: TripAggregate, requester: Requester, importerId: string, travelerIds: readonly string[]): (row: ItemPrivate) => boolean {
  const perms = permissionsFor(agg, requester);
  const access = codeAccessOf(agg);
  const isImporter = requester.kind === "member" && requester.userId === importerId;
  return (row) => !isImporter && !seesCode({ ...row, addedBy: importerId }, travelerIds, access, requester, perms);
}

function projectItem(item: Item, requester: Requester, perms: Permissions, access: CodeAccess): VisibleItem {
  const isMember = requester.kind === "member";
  const isCreator = isMember && item.createdBy === requester.userId;
  return {
    id: item.id,
    tripId: item.tripId,
    type: item.type,
    title: item.title,
    start: { ...item.start },
    end: { ...item.end },
    startIsEstimated: item.startIsEstimated,
    endIsEstimated: item.endIsEstimated,
    location: item.location ? { ...item.location } : null,
    flight: item.flight ? { ...item.flight } : undefined,
    stay: item.stay ? { ...item.stay } : undefined,
    transfer: item.transfer ? structuredClone(item.transfer) : undefined,
    travelerIds: requester.kind === "link" ? [] : [...item.travelerIds],
    visibility: item.visibility,
    visibleToUserIds: isCreator ? [...item.visibleToUserIds] : [],
    showAsBusy: item.showAsBusy,
    booked: item.booked,
    status: item.status,
    flags: requester.kind === "link" ? [] : [...item.flags],
    notes: perms.canSeeSensitive ? item.notes : "",
    private: visiblePrivate(item.private, item.travelerIds, access, requester, perms),
    deadlines: perms.canSeeDeadlines ? item.deadlines.map(({ confirmedBy, ...d }) => ({ ...structuredClone(d), confirmed: confirmedBy !== null })) : [],
    createdBy: isMember ? item.createdBy : null,
    updatedBy: isMember ? item.updatedBy : null,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
  };
}

function mergeBusy(hidden: Item[], visible: VisibleItem[], homeZone: string): BusyBlock[] {
  const spans = hidden.map((i) => ({ start: Date.parse(i.start.at), end: Date.parse(i.end.at) })).sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: { start: number; end: number }[] = [];
  for (const span of spans) {
    const last = merged[merged.length - 1];
    if (last && span.start <= last.end) last.end = Math.max(last.end, span.end);
    else merged.push({ ...span });
  }
  const zoneAt = (ms: number) => whereAt(ms, visible, homeZone).zone;
  return merged.map((m) => {
    const start = new Date(m.start).toISOString();
    const end = new Date(m.end).toISOString();
    return { key: `busy-${start}-${end}`, start: { at: start, zone: zoneAt(m.start) }, end: { at: end, zone: zoneAt(m.end) } };
  });
}

export function projectTrip(agg: TripAggregate, requester: Requester): TripView {
  const permissions = permissionsFor(agg, requester);
  const items: VisibleItem[] = [];
  const hiddenBusy: Item[] = [];
  const access = codeAccessOf(agg);
  const sorted = [...agg.items].sort((a, b) => a.start.at.localeCompare(b.start.at));
  for (const item of sorted) {
    if (!item.booked && !permissions.canEdit) continue;
    if (canSeeItem(item, requester)) items.push(projectItem(item, requester, permissions, access));
    else if (item.showAsBusy && item.booked) hiddenBusy.push(item);
  }
  const busy = requester.kind === "link" ? [] : mergeBusy(hiddenBusy, items, requester.homeZone);
  return {
    trip: {
      id: agg.trip.id,
      name: agg.trip.name,
      ...(permissions.canManageSharing ? { viewersSeeDeadlines: agg.trip.viewersSeeDeadlines } : {}),
    },
    travelers: agg.travelers.map((t) => ({ id: t.id, name: t.name })),
    items,
    busy,
    permissions,
    homeZone: requester.homeZone,
    viewerUserId: requester.kind === "member" ? requester.userId : null,
    viewerTravelerId: requester.kind === "member" ? (agg.travelers.find((t) => t.userId === requester.userId)?.id ?? null) : null,
  };
}

export function assertCanEditItem(agg: TripAggregate, requester: Requester, item: Item): void {
  const perms = permissionsFor(agg, requester);
  if (!perms.canEdit || !canSeeItem(item, requester)) throw new AccessDenied("You cannot change this item.");
}

export function assertCanEditTrip(agg: TripAggregate, requester: Requester): void {
  if (!permissionsFor(agg, requester).canEdit) throw new AccessDenied("You cannot change this trip.");
}
