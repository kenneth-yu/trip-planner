import type { ServiceContext } from "./context";
import { CheckAnchor, CheckGone, findAnchored, loadChecks } from "./check-service";
import { flagAnchor, hiddenFlags } from "./flag-store";
import { hideTipKind, loadTipPreferences, markTipsIntroSeen } from "./preference-service";
import { changeItem, NotFound, removeItem, updateItem, type ItemPatch } from "./trip-service";
import { tipKindsFor, tipsFor, type SmartTip, type TipKind } from "@/domain/smarts/tips";
import type { Item, Requester, TripAggregate } from "@/domain/types";
import { AccessDenied, type TripView } from "@/domain/visibility/project";

export interface ShownTip extends SmartTip {
  anchor: string;
}

export interface TipsForPage {
  tips: ShownTip[];
  showIntro: boolean;
}

export interface PersonTips {
  tips: ShownTip[];
  introSeen: boolean;
}

export async function tipsForPerson(ctx: ServiceContext, view: TripView, requester: Requester): Promise<PersonTips> {
  if (requester.kind !== "member") return { tips: [], introSeen: true };
  const computed = tipsFor(view);
  if (computed.length === 0) return { tips: [], introSeen: true };
  const prefs = await loadTipPreferences(ctx, requester.userId);
  if (!prefs.tipsOn) return { tips: [], introSeen: true };
  const tips = computed
    .filter((tip) => !prefs.kindsOff.includes(tip.kind))
    .map((tip) => ({ ...tip, anchor: flagAnchor(view.trip.id, tip.key) }));
  return { tips, introSeen: prefs.introSeen };
}

export async function loadTipsForPage(ctx: ServiceContext, view: TripView, requester: Requester): Promise<TipsForPage> {
  const all = await tipsForPerson(ctx, view, requester);
  const hidden = await hiddenFlags(ctx, view.trip.id, requester);
  const tips = all.tips.filter((tip) => !hidden.has(tip.anchor));
  return { tips, showIntro: tips.length > 0 && !all.introSeen };
}

export async function hideTipKindAccountWide(ctx: ServiceContext, view: TripView, requester: Requester, kind: TipKind): Promise<void> {
  if (requester.kind !== "member" || !tipKindsFor(view.permissions).includes(kind)) throw new AccessDenied();
  await hideTipKind(ctx, requester.userId, kind);
}

export async function acknowledgeTipsIntro(ctx: ServiceContext, requester: Requester): Promise<void> {
  if (requester.kind !== "member") throw new AccessDenied();
  await markTipsIntroSeen(ctx, requester.userId);
}

export interface AppliedFix {
  done: string;
  undoActivityId: string | null;
}

export async function applyCheckFix(ctx: ServiceContext, view: TripView, requester: Requester, anchor: string, index: number): Promise<AppliedFix> {
  if (requester.kind !== "member" || !view.permissions.canEdit) throw new AccessDenied();
  const parsed = CheckAnchor.safeParse(anchor);
  if (!parsed.success) throw new CheckGone();
  const found = await findAnchored(view, parsed.data, async (v) => (await loadChecks(ctx, v, requester)).open);
  const fix = found?.actions.fixes[index];
  if (!fix || fix.kind !== "apply") throw new CheckGone();
  const tripId = view.trip.id;
  const op = fix.op;
  if (op.type === "delete" || op.type === "checkOut") {
    try {
      const undoActivityId =
        op.type === "delete" ? await removeItem(ctx, tripId, op.itemId, requester) : (await changeItem(ctx, tripId, op.itemId, requester, { end: op.end, endIsEstimated: true })).activityId;
      return { done: fix.done, undoActivityId };
    } catch (e) {
      if (e instanceof NotFound) throw new CheckGone();
      throw e;
    }
  }
  if (op.type === "joinStay") {
    const userId = requester.userId;
    const join = (before: Item, agg: TripAggregate): ItemPatch => {
      const own = agg.travelers.find((x) => x.userId === userId)?.id;
      if (before.type !== "stay" || before.travelerIds.length === 0 || before.travelerIds.includes(op.travelerId) || own !== op.travelerId) throw new CheckGone();
      return { travelerIds: [...before.travelerIds, op.travelerId] };
    };
    try {
      const { activityId } = await changeItem(ctx, tripId, op.itemId, requester, join);
      return { done: fix.done, undoActivityId: activityId };
    } catch (e) {
      if (e instanceof NotFound) throw new CheckGone();
      throw e;
    }
  }
  await updateItem(ctx, tripId, op.itemId, requester, { start: op.start, end: op.end });
  return { done: fix.done, undoActivityId: null };
}
