"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { loadTripPage } from "@/server/web";
import { decidedEntry, deleteCancelledItem, discardEntry, EntryGone, keepEntry } from "@/server/services/inbox-service";
import { NotFound } from "@/server/services/trip-service";
import { consumeRateLimit, RATE_RULES } from "@/server/security/rate-limit";
import type { ServiceContext } from "@/server/services/context";
import { InvalidTransition } from "@/domain/state/machine";
import type { Requester } from "@/domain/types";
import { MESSAGES } from "@/domain/import/item-form";
import { decidedOutcome, ENTRY_GONE, keptOutcome, type Outcome } from "./messages";

const Decide = z.object({ tripId: z.string().uuid(), entryId: z.string().uuid(), action: z.enum(["delete", "keep"]) });

async function decide(ctx: ServiceContext, requester: Requester, tripId: string, entryId: string, action: "delete" | "keep"): Promise<Outcome> {
  try {
    if (action === "delete") {
      const done = await deleteCancelledItem(ctx, tripId, entryId, requester);
      return done.kind === "deleted" ? { text: `Deleted ${done.title}.`, role: "status", undo: { tripId, activityId: done.activityId } } : { text: `${done.title} is already off the trip.`, role: "status" };
    }
    try {
      return keptOutcome((await keepEntry(ctx, tripId, entryId, requester)).keptTitle);
    } catch (e) {
      if (e instanceof EntryGone || !(e instanceof NotFound)) throw e;
      return { text: `${(await discardEntry(ctx, tripId, entryId, requester)).title} is already off the trip.`, role: "status" };
    }
  } catch (e) {
    if (e instanceof EntryGone) return ENTRY_GONE;
    if (!(e instanceof InvalidTransition)) throw e;
    const decided = await decidedEntry(ctx, tripId, entryId, requester);
    if (!decided) throw e;
    return decidedOutcome("discard", decided);
  }
}

export async function decideCancelled(form: FormData): Promise<Outcome> {
  const { tripId, entryId, action } = Decide.parse({ tripId: form.get("tripId"), entryId: form.get("entryId"), action: form.get("action") });
  const { ctx, user, requester } = await loadTripPage(tripId);
  if (!(await consumeRateLimit(ctx.db, RATE_RULES.quickAdd, user.id, ctx.now())).allowed) return { text: MESSAGES.tooMany, role: "alert" };
  const outcome = await decide(ctx, requester, tripId, entryId, action);
  revalidatePath(`/trips/${tripId}`, "layout");
  return outcome;
}
