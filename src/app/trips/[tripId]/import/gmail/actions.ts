"use server";

import { notFound } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { loadTripPage } from "@/server/web";
import { IMPORT_CONNECT_PATH } from "@/server/google/import-guard";
import { consumeRateLimit, RATE_RULES } from "@/server/security/rate-limit";
import { checkGmailNow, disconnectGmailSync, stopGmailSync, turnOnGmailSync } from "@/server/services/gmail-sync-service";
import type { SyncOutcome } from "@/server/google/gmail-sync";
import { checkedText, GMAIL_COPY } from "./copy";

export interface GmailActionState {
  message: string | null;
  error: boolean;
  goTo?: string;
}

const Form = z.object({ tripId: z.string().uuid(), action: z.enum(["on", "check", "stop", "disconnect"]) });

function outcomeState(outcome: SyncOutcome): GmailActionState {
  if (outcome.kind === "checked") return { message: checkedText(outcome.newBookings, outcome.changes), error: false };
  if (outcome.kind === "unreachable" || outcome.kind === "unavailable") return { message: GMAIL_COPY.unreachable, error: true };
  if (outcome.kind === "too_many") return { message: GMAIL_COPY.tooMany, error: true };
  if (outcome.kind === "off") return { message: GMAIL_COPY.stopped, error: false };
  return { message: null, error: false };
}

export async function gmailSyncAction(_previous: GmailActionState, form: FormData): Promise<GmailActionState> {
  const parsed = Form.safeParse({ tripId: form.get("tripId"), action: form.get("action") });
  if (!parsed.success) notFound();
  const { tripId, action } = parsed.data;
  const { ctx, user, requester, view } = await loadTripPage(tripId);
  if (!view.permissions.canEdit) notFound();
  const rule = action === "on" || action === "check" ? RATE_RULES.gmailSync : RATE_RULES.gmailSyncStop;
  if (!(await consumeRateLimit(ctx.db, rule, user.id, ctx.now())).allowed) return { message: GMAIL_COPY.limited, error: true };
  let state: GmailActionState = { message: null, error: false };
  if (action === "on") {
    if ((await turnOnGmailSync(ctx, tripId, requester)) === "needs_google") return { message: null, error: false, goTo: `${IMPORT_CONNECT_PATH}?trip=${tripId}&mode=sync` };
  } else if (action === "check") state = outcomeState(await checkGmailNow(ctx, tripId, requester));
  else if (action === "stop") {
    await stopGmailSync(ctx, tripId, requester);
    state = { message: GMAIL_COPY.stopped, error: false };
  } else {
    const revoked = await disconnectGmailSync(ctx, requester);
    state = revoked === "unreachable" ? { message: GMAIL_COPY.revokeUnconfirmed, error: true } : { message: GMAIL_COPY.disconnected, error: false };
  }
  revalidatePath(`/trips/${tripId}`, "layout");
  return state;
}
