import { createHash } from "node:crypto";
import { z } from "zod";
import type { ServiceContext } from "./context";
import { CheckAnchor, CheckGone, openFromAnyView } from "./check-service";
import { loadTipPreferences, markTipsIntroSeen } from "./preference-service";
import { changeItem, NotFound, removeItem, updateItem } from "./trip-service";
import { smartTips, type SmartTip } from "@/domain/smarts/tips";
import type { Requester } from "@/domain/types";
import { AccessDenied, type TripView } from "@/domain/visibility/project";

export interface ShownTip extends SmartTip {
  anchor: string;
}

export interface TipsForPage {
  tips: ShownTip[];
  showIntro: boolean;
}

export const TipAnchor = z.string().regex(/^[0-9a-f]{16}$/);

export function tipAnchor(tripId: string, key: string): string {
  return createHash("sha256").update(`tip|${tripId}|${key}`).digest("hex").slice(0, 16);
}

export async function loadTipsForPage(ctx: ServiceContext, view: TripView, requester: Requester): Promise<TipsForPage> {
  if (requester.kind !== "member" || !view.permissions.canEdit) return { tips: [], showIntro: false };
  const prefs = await loadTipPreferences(ctx, requester.userId);
  if (!prefs.tipsOn) return { tips: [], showIntro: false };
  const tips = smartTips(view)
    .filter((tip) => !prefs.kindsOff.includes(tip.kind))
    .map((tip) => ({ ...tip, anchor: tipAnchor(view.trip.id, tip.key) }));
  return { tips, showIntro: tips.length > 0 && !prefs.introSeen };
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
  const fix = (await openFromAnyView(ctx, view, requester)).find((f) => f.anchor === parsed.data)?.actions.fixes[index];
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
    const stay = view.items.find((i) => i.id === op.itemId);
    if (!stay) throw new CheckGone();
    try {
      const { activityId } = await changeItem(ctx, tripId, op.itemId, requester, { travelerIds: [...stay.travelerIds, op.travelerId] });
      return { done: fix.done, undoActivityId: activityId };
    } catch (e) {
      if (e instanceof NotFound) throw new CheckGone();
      throw e;
    }
  }
  await updateItem(ctx, tripId, op.itemId, requester, { start: op.start, end: op.end });
  return { done: fix.done, undoActivityId: null };
}
