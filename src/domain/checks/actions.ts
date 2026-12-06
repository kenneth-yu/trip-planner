import type { VisibleItem } from "../visibility/project";
import type { ZonedTime } from "../types";
import { completeness } from "../import/matching";
import { CHECK_DISMISS } from "../attention/dismiss";

export type CheckOp =
  | { type: "delete"; itemId: string }
  | { type: "retime"; itemId: string; start: ZonedTime; end: ZonedTime }
  | { type: "checkOut"; itemId: string; end: ZonedTime }
  | { type: "joinStay"; itemId: string; travelerId: string };

export type CheckFix = { kind: "apply"; label: string; done: string; op: CheckOp } | { kind: "link"; label: string; href: string };

export interface CheckActions {
  fixes: CheckFix[];
  dismissLabel: string | null;
}

export type ClientFix = { kind: "apply"; label: string; index: number } | { kind: "link"; label: string; href: string };

export interface ClientActions {
  fixes: ClientFix[];
  dismissLabel: string | null;
}

export interface ListedCheck {
  anchor: string;
  sentence: string;
  question: string | null;
  actions: ClientActions;
}

export const NO_ACTIONS: CheckActions = { fixes: [], dismissLabel: null };

export const MAX_FIXES = 4;

export const MAX_LABEL_TITLE = 32;

export function shortTitle(title: string): string {
  const text = title.trim();
  return text.length <= MAX_LABEL_TITLE ? text : `${text.slice(0, MAX_LABEL_TITLE - 1).trimEnd()}…`;
}

export function toClientActions(actions: CheckActions): ClientActions {
  return {
    fixes: actions.fixes.map((fix, index) => (fix.kind === "apply" ? { kind: "apply", label: fix.label, index } : { kind: "link", label: fix.label, href: fix.href })),
    dismissLabel: actions.dismissLabel,
  };
}

export function toListed(check: { anchor: string; sentence: string; question?: string; actions: CheckActions }): ListedCheck {
  return { anchor: check.anchor, sentence: check.sentence, question: check.question ?? null, actions: toClientActions(check.actions) };
}

function query(params: Record<string, string | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value) search.set(key, value);
  return search.toString();
}

export function addHref(tripId: string, params: Record<string, string | undefined>): string {
  return `/trips/${tripId}/add?${query(params)}`;
}

export type EditFocus = "start" | "end" | "date" | "place";

export function editHref(tripId: string, itemId: string, focus: EditFocus): string {
  return `/trips/${tripId}/items/${itemId}/edit?focus=${focus}`;
}

export function inboxHref(tripId: string, entryId: string): string {
  return `/trips/${tripId}/inbox#entry-${entryId}`;
}

const editOnly = (canEdit: boolean, actions: CheckActions): CheckActions => (canEdit ? actions : NO_ACTIONS);

function detailCount(stay: VisibleItem): number {
  return [stay.booked, stay.private.length > 0, stay.deadlines.length > 0, stay.notes.trim() !== "", stay.location !== null, Boolean(stay.stay?.lateArrivalCutoff), stay.stay?.timeToAirportMinutes !== undefined].filter(Boolean).length;
}

export function duplicateCandidates(a: VisibleItem, b: VisibleItem): VisibleItem[] {
  if (a.booked !== b.booked) return [a.booked ? b : a];
  const byDetail = (x: VisibleItem, y: VisibleItem) => detailCount(x) - detailCount(y) || y.createdAt.localeCompare(x.createdAt) || y.id.localeCompare(x.id);
  return [a, b].sort(byDetail);
}

export function stayLabel(stay: VisibleItem): string {
  return stay.stay?.propertyName ?? stay.title;
}

export function overlapActions(canEdit: boolean, a: VisibleItem, b: VisibleItem): CheckActions {
  return editOnly(canEdit, {
    fixes: duplicateCandidates(a, b).map((stay) => ({
      kind: "apply" as const,
      label: `Delete ${shortTitle(stayLabel(stay))}`,
      done: `Deleted ${stayLabel(stay)}.`,
      op: { type: "delete" as const, itemId: stay.id },
    })),
    dismissLabel: CHECK_DISMISS.overlapping_stays.label,
  });
}

export function sameBookingKeep(a: VisibleItem, b: VisibleItem): { keep: VisibleItem; drop: VisibleItem } {
  if (a.booked !== b.booked) return a.booked ? { keep: a, drop: b } : { keep: b, drop: a };
  const fuller = completeness(a) - completeness(b);
  if (fuller !== 0) return fuller > 0 ? { keep: a, drop: b } : { keep: b, drop: a };
  const [drop] = duplicateCandidates(a, b);
  return { keep: drop === a ? b : a, drop };
}

export function sameBookingActions(canEdit: boolean, keep: VisibleItem, drop: VisibleItem): CheckActions {
  return editOnly(canEdit, {
    fixes: [{ kind: "apply", label: `Keep ${shortTitle(stayLabel(keep))}`, done: `Deleted ${stayLabel(drop)}.`, op: { type: "delete", itemId: drop.id } }],
    dismissLabel: CHECK_DISMISS.likely_duplicate_stay.label,
  });
}

export function stayAfterLeavingActions(canEdit: boolean, stay: VisibleItem, day: string, end: ZonedTime | null): CheckActions {
  return editOnly(canEdit, {
    fixes: end ? [{ kind: "apply", label: `End it on ${day}`, done: `${stayLabel(stay)} now ends ${day}.`, op: { type: "checkOut", itemId: stay.id, end } }] : [],
    dismissLabel: CHECK_DISMISS.stay_after_leaving.label,
  });
}

export function sleepActions(canEdit: boolean, tripId: string, city: string | null, night: string, nextDay: string, join?: { stay: VisibleItem; travelerId: string }): CheckActions {
  const add: CheckFix = { kind: "link", label: "Add a stay", href: addHref(tripId, { type: "stay", city: city ?? undefined, checkIn: night, checkOut: nextDay }) };
  const joining: CheckFix[] = join
    ? [{ kind: "apply", label: `I'm staying here: ${shortTitle(join.stay.title)}`, done: `You're staying at ${join.stay.title} now.`, op: { type: "joinStay", itemId: join.stay.id, travelerId: join.travelerId } }]
    : [];
  return editOnly(canEdit, {
    fixes: [...joining, add],
    dismissLabel: CHECK_DISMISS.nowhere_to_sleep.label,
  });
}

export function cityChangeActions(canEdit: boolean, tripId: string, from: string, to: string, date: string): CheckActions {
  return editOnly(canEdit, {
    fixes: [
      { kind: "link", label: "Add a train or bus", href: addHref(tripId, { type: "transfer", from, to, date }) },
      { kind: "link", label: "Add a flight", href: addHref(tripId, { type: "flight", from, to, date }) },
    ],
    dismissLabel: CHECK_DISMISS.city_change_no_transport.label,
  });
}

export function airportSwitchActions(canEdit: boolean, tripId: string, from: string, to: string, date: string): CheckActions {
  return editOnly(canEdit, { fixes: [{ kind: "link", label: "Add a transfer", href: addHref(tripId, { type: "transfer", from, to, date }) }], dismissLabel: CHECK_DISMISS.airport_switch.label });
}

export function lateArrivalActions(canEdit: boolean, tripId: string, stay: VisibleItem): CheckActions {
  return editOnly(canEdit, { fixes: [{ kind: "link", label: "Edit check-in", href: editHref(tripId, stay.id, "start") }], dismissLabel: CHECK_DISMISS.late_arrival.label });
}

export function outsidePlacesActions(canEdit: boolean, tripId: string, plan: VisibleItem): CheckActions {
  return editOnly(canEdit, { fixes: [{ kind: "link", label: "Change the date", href: editHref(tripId, plan.id, "date") }], dismissLabel: CHECK_DISMISS.plan_outside_places.label });
}

export function tightConnectionActions(canEdit: boolean, tripId: string, next: VisibleItem): CheckActions {
  return editOnly(canEdit, { fixes: [{ kind: "link", label: `Move ${shortTitle(next.title.split(",")[0])} later`, href: editHref(tripId, next.id, "start") }], dismissLabel: CHECK_DISMISS.tight_connection.label });
}

export function busyOverlapActions(canEdit: boolean, tripId: string, clash: VisibleItem): CheckActions {
  return editOnly(canEdit, { fixes: [{ kind: "link", label: "Change the time", href: editHref(tripId, clash.id, "start") }], dismissLabel: CHECK_DISMISS.busy_overlap.label });
}

export function unsurePlaceActions(canEdit: boolean, tripId: string, item: VisibleItem): CheckActions {
  return editOnly(canEdit, { fixes: [{ kind: "link", label: "Fix the place", href: editHref(tripId, item.id, "place") }], dismissLabel: CHECK_DISMISS.unsure_place.label });
}

export function stayCityActions(canEdit: boolean, tripId: string, stay: VisibleItem): CheckActions {
  return editOnly(canEdit, { fixes: [{ kind: "link", label: "Edit place", href: editHref(tripId, stay.id, "place") }], dismissLabel: CHECK_DISMISS.stay_city_unknown.label });
}

export function recordsDisagreeActions(tripId: string, entryId: string): CheckActions {
  return { fixes: [{ kind: "link", label: "Pick the right one", href: inboxHref(tripId, entryId) }], dismissLabel: CHECK_DISMISS.records_disagree.label };
}

export function wrongTimeActions(canEdit: boolean, itemId: string, fix: { label: string; done: string; start: ZonedTime; end: ZonedTime } | undefined): CheckActions {
  return editOnly(canEdit, {
    fixes: fix ? [{ kind: "apply", label: fix.label, done: fix.done, op: { type: "retime", itemId, start: fix.start, end: fix.end } }] : [],
    dismissLabel: CHECK_DISMISS.wrong_time.label,
  });
}

export interface NoBaseFixTarget {
  before: VisibleItem;
  after: VisibleItem;
  city: string | null;
  day: string;
  from: string;
  to: string;
}

export function noBaseActions(canEdit: boolean, tripId: string, gap: NoBaseFixTarget): CheckActions {
  const { before, after } = gap;
  const out = before.type === "stay" ? before : null;
  const into = after.type === "stay" ? after : null;
  const times = [
    ...(out ? [{ estimated: out.endIsEstimated, fix: { kind: "link" as const, label: out.endIsEstimated ? "Set the real check-out time" : "Ask for a late check-out", href: editHref(tripId, out.id, "end") } }] : []),
    ...(into ? [{ estimated: into.startIsEstimated, fix: { kind: "link" as const, label: into.startIsEstimated ? "Set the real check-in time" : "Ask for an early check-in", href: editHref(tripId, into.id, "start") } }] : []),
  ];
  const estimatedFirst: CheckFix[] = [...times.filter((t) => t.estimated), ...times.filter((t) => !t.estimated)].map((t) => t.fix);
  const city = gap.city ?? undefined;
  const add: CheckFix[] = [
    { kind: "link", label: "Add a day room or lounge", href: addHref(tripId, { type: "stay", city, checkIn: gap.day, checkOut: gap.day, start: gap.from, end: gap.to }) },
    { kind: "link", label: "Add a plan", href: addHref(tripId, { type: "plan", city, date: gap.day, start: gap.from }) },
  ];
  return editOnly(canEdit, { fixes: [...estimatedFirst, ...add].slice(0, MAX_FIXES), dismissLabel: CHECK_DISMISS.no_base_gap.label });
}

export function riskyConnectionActions(canEdit: boolean, tripId: string, itemId: string): CheckActions {
  return editOnly(canEdit, { fixes: [{ kind: "link", label: "Change the plan", href: editHref(tripId, itemId, "start") }], dismissLabel: CHECK_DISMISS.risky_connection.label });
}
