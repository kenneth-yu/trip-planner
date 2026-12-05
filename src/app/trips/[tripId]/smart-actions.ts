"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { loadTripPage } from "@/server/web";
import { CheckAnchor, CheckGone } from "@/server/services/check-service";
import { hideTipKind, TipKindSchema } from "@/server/services/preference-service";
import { applyCheckFix, type AppliedFix } from "@/server/services/smarts-service";
import { undoActivity, UndoRefused } from "@/server/services/activity-service";
import { dismissFlag, FlagGone, restoreFlag } from "@/server/services/flag-service";
import { FlagAnchor } from "@/server/services/flag-store";
import { consumeRateLimit, RATE_RULES } from "@/server/security/rate-limit";
import { MESSAGES } from "@/domain/import/item-form";
import { MAX_FIXES } from "@/domain/checks/actions";
import { setFlash } from "@/app/ui/item-form/set-flash";
import { TIP_HIDDEN_FLASH, type FlashKind } from "@/app/ui/item-form/flash";
import { InputProblem } from "@/domain/import/quick-add";
import { AccessDenied } from "@/domain/visibility/project";

export type FixResult = { ok: true; done: string; undoActivityId: string | null } | { ok: false; stale: boolean };

export type UndoFixResult = { ok: true; text: string } | { ok: false; text: string };

const Applied = z.object({ tripId: z.string().uuid(), anchor: CheckAnchor, index: z.number().int().min(0).max(MAX_FIXES - 1) });
const Hide = z.object({ tripId: z.string().uuid(), kind: TipKindSchema });
const Undo = z.object({ tripId: z.string().uuid(), activityId: z.string().uuid() });
const Flag = z.object({ tripId: z.string().uuid(), anchor: FlagAnchor, hide: z.boolean() });
const Choice = z.union([Flag, Hide]);

const FLAG_FAILED = "That did not save. Try again.";

async function finish(tripId: string, flash: FlashKind): Promise<void> {
  await setFlash(flash, tripId);
  revalidatePath(`/trips/${tripId}`, "layout");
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

export async function flagAction(raw: unknown): Promise<string> {
  const input = Choice.parse(raw);
  const { ctx, user, requester, view } = await loadTripPage(input.tripId);
  if (!(await consumeRateLimit(ctx.db, RATE_RULES.flagChange, user.id, ctx.now())).allowed) return MESSAGES.tooMany;
  if ("kind" in input) {
    if (!view.permissions.canEdit) return FLAG_FAILED;
    await hideTipKind(ctx, user.id, input.kind);
    await finish(input.tripId, TIP_HIDDEN_FLASH[input.kind]);
    return "";
  }
  try {
    await (input.hide ? dismissFlag : restoreFlag)(ctx, view, requester, input.anchor);
  } catch (e) {
    if (e instanceof FlagGone || e instanceof AccessDenied) return FLAG_FAILED;
    throw e;
  }
  return "";
}
