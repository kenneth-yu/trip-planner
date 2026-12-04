"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { loadTripPage } from "@/server/web";
import { CheckAnchor, CheckGone } from "@/server/services/check-service";
import { hideTipKind, TipKindSchema } from "@/server/services/preference-service";
import { applyCheckFix, type AppliedFix } from "@/server/services/smarts-service";
import { undoActivity, UndoRefused } from "@/server/services/activity-service";
import { MAX_FIXES } from "@/domain/checks/actions";
import { setFlash } from "@/app/ui/item-form/set-flash";
import { TIP_HIDDEN_FLASH, type FlashKind } from "@/app/ui/item-form/flash";
import { InputProblem } from "@/domain/import/quick-add";
import { AccessDenied } from "@/domain/visibility/project";

export interface SmartResult {
  ok: boolean;
}

export type FixResult = { ok: true; done: string; undoActivityId: string | null } | { ok: false; stale: boolean };

export type UndoFixResult = { ok: true; text: string } | { ok: false; text: string };

const Applied = z.object({ tripId: z.string().uuid(), anchor: CheckAnchor, index: z.number().int().min(0).max(MAX_FIXES - 1) });
const Hide = z.object({ tripId: z.string().uuid(), kind: TipKindSchema });
const Undo = z.object({ tripId: z.string().uuid(), activityId: z.string().uuid() });

async function finish(tripId: string, flash: FlashKind): Promise<SmartResult> {
  await setFlash(flash, tripId);
  revalidatePath(`/trips/${tripId}`, "layout");
  return { ok: true };
}

export async function applyFixAction(raw: unknown): Promise<FixResult> {
  const input = Applied.parse(raw);
  const { ctx, requester, view } = await loadTripPage(input.tripId);
  let applied: AppliedFix;
  try {
    applied = await applyCheckFix(ctx, view, requester, input.anchor, input.index);
  } catch (e) {
    if (e instanceof CheckGone) return { ok: false, stale: true };
    if (e instanceof AccessDenied || e instanceof InputProblem) return { ok: false, stale: false };
    throw e;
  }
  if (applied.undoActivityId === null) await finish(input.tripId, "fixed");
  else revalidatePath(`/trips/${input.tripId}`, "layout");
  return { ok: true, done: applied.done, undoActivityId: applied.undoActivityId };
}

export async function undoFixAction(raw: unknown): Promise<UndoFixResult> {
  const input = Undo.parse(raw);
  const { ctx, requester } = await loadTripPage(input.tripId);
  try {
    const done = await undoActivity(ctx, input.tripId, requester, input.activityId);
    revalidatePath(`/trips/${input.tripId}`, "layout");
    return { ok: true, text: done.kind === "deleted" ? `${done.title} is back.` : `${done.title} is back to how it was.` };
  } catch (e) {
    if (e instanceof UndoRefused) return { ok: false, text: e.reason === "changed" ? "That changed since. Nothing was undone." : e.message };
    if (e instanceof AccessDenied) return { ok: false, text: "You can no longer change this item." };
    throw e;
  }
}

export async function hideTipKindAction(raw: unknown): Promise<SmartResult> {
  const input = Hide.parse(raw);
  const { ctx, requester, view } = await loadTripPage(input.tripId);
  if (requester.kind !== "member" || !view.permissions.canEdit) return { ok: false };
  await hideTipKind(ctx, requester.userId, input.kind);
  return finish(input.tripId, TIP_HIDDEN_FLASH[input.kind]);
}
