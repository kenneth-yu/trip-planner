"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { loadTripPage } from "@/server/web";
import { approveAllClean, approveEntry, decidedEntry, decideEdited, discardEntry, EntryGone, keepEntry, mergeEntry, NeedsDecision, updateEntry, type Saved } from "@/server/services/inbox-service";
import { addAllText, addedOutcome, decidedOutcome, discardedOutcome, ENTRY_GONE, keptOutcome, mergedOutcome, savedWithoutRemovedTraveler, updatedOutcome, type Outcome, type Tapped } from "./inbox/messages";
import { createAssistantToken, revokeAssistantToken } from "@/server/services/assistant-service";
import { disableMirror, syncMirror } from "@/server/services/mirror-service";
import { appUrl } from "@/server/app-context";
import { consumeRateLimit, RATE_RULES } from "@/server/security/rate-limit";
import type { Choices } from "@/domain/import/matching";
import { InvalidTransition } from "@/domain/state/machine";
import { MESSAGES, type FormEntries } from "@/domain/import/item-form";

export interface ActionState {
  message: string | null;
  error: boolean;
}

const FIELDS = ["start", "end", "fromAirport", "toAirport"] as const;

function choicesFrom(form: FormData, prefix: string): Choices {
  const out: Choices = {};
  for (const f of FIELDS) {
    const v = form.get(`${prefix}${f}`);
    if (typeof v === "string" && v !== "") out[f] = Number(v);
  }
  return out;
}

const INTENTS = ["add", "merge", "discard", "update", "keep", "addEdited", "updateEdited"] as const;

const Decide = z.object({ tripId: z.string().uuid(), entryId: z.string().uuid(), action: z.enum(INTENTS) });

type Intent = (typeof INTENTS)[number];

const TAPPED: Record<Intent, Tapped> = { add: "add", addEdited: "add", merge: "merge", update: "merge", updateEdited: "merge", discard: "discard", keep: "discard" };

const NOT_FORM_FIELDS = new Set(["tripId", "entryId", "action"]);

function entriesOf(form: FormData): FormEntries {
  const out: FormEntries = [];
  for (const [key, value] of form.entries()) if (typeof value === "string" && !NOT_FORM_FIELDS.has(key) && !key.startsWith("$ACTION")) out.push([key, value]);
  return out;
}

function usedFrom(form: FormData): Choices {
  const out: Choices = {};
  for (const f of FIELDS) out[f] = form.get(`use:${f}`) === "1" ? 1 : 0;
  return out;
}

export type DecideResult =
  | { kind: "needs_choice"; message: string }
  | { kind: "edit_failed"; errors: Record<string, string>; message: string | null; values: FormEntries }
  | { kind: "done"; outcome: Outcome };

function savedOutcome(saved: Saved, action: "add" | "merge"): Outcome {
  if (saved.withoutRemovedTraveler) return savedWithoutRemovedTraveler(saved.proposed, action === "merge" ? saved.intoTitle : null);
  return action === "merge" && saved.intoTitle !== null ? mergedOutcome(saved.proposed, saved.intoTitle) : addedOutcome(saved.proposed);
}

function updatedFrom(tripId: string, saved: Saved): Outcome {
  const undo = saved.activityId ? { tripId, activityId: saved.activityId } : undefined;
  return updatedOutcome(saved.intoTitle ?? saved.proposed.title, saved.withoutRemovedTraveler, undo);
}

export async function decideEntry(form: FormData): Promise<DecideResult> {
  const { tripId, entryId, action } = Decide.parse(Object.fromEntries(form));
  const { ctx, user, requester } = await loadTripPage(tripId);
  try {
    let outcome: Outcome;
    if (action === "discard") outcome = discardedOutcome(await discardEntry(ctx, tripId, entryId, requester));
    else if (action === "keep") outcome = keptOutcome((await keepEntry(ctx, tripId, entryId, requester)).keptTitle);
    else if (action === "merge") outcome = savedOutcome(await mergeEntry(ctx, tripId, entryId, requester, { choices: choicesFrom(form, "choice:"), keep: choicesFrom(form, "keep:") }), "merge");
    else if (action === "update") outcome = updatedFrom(tripId, await updateEntry(ctx, tripId, entryId, requester, { choices: choicesFrom(form, "choice:"), keep: usedFrom(form) }));
    else if (action === "add") outcome = savedOutcome(await approveEntry(ctx, tripId, entryId, requester, { choices: choicesFrom(form, "choice:") }), "add");
    else {
      const entries = entriesOf(form);
      if (!(await consumeRateLimit(ctx.db, RATE_RULES.quickAdd, user.id, ctx.now())).allowed) return { kind: "edit_failed", errors: {}, message: MESSAGES.tooMany, values: entries };
      const result = await decideEdited(ctx, tripId, entryId, requester, action === "addEdited" ? "add" : "update", entries);
      if (!result.ok) return { kind: "edit_failed", errors: result.errors, message: result.errors.form ?? null, values: result.values };
      outcome = action === "addEdited" ? savedOutcome(result.saved, "add") : updatedFrom(tripId, result.saved);
    }
    revalidatePath(`/trips/${tripId}`, "layout");
    return { kind: "done", outcome };
  } catch (e) {
    if (e instanceof NeedsDecision) return action === "addEdited" || action === "updateEdited" ? { kind: "edit_failed", errors: {}, message: e.message, values: entriesOf(form) } : { kind: "needs_choice", message: e.message };
    if (e instanceof EntryGone) {
      revalidatePath(`/trips/${tripId}`, "layout");
      return { kind: "done", outcome: ENTRY_GONE };
    }
    if (!(e instanceof InvalidTransition)) throw e;
    const decided = await decidedEntry(ctx, tripId, entryId, requester);
    if (!decided) throw e;
    revalidatePath(`/trips/${tripId}`, "layout");
    return { kind: "done", outcome: decidedOutcome(TAPPED[action], decided) };
  }
}

export async function addAllClean(form: FormData): Promise<{ text: string }> {
  const tripId = z.string().uuid().parse(form.get("tripId"));
  const seen = z.array(z.string().uuid()).max(500).parse(form.getAll("entryId"));
  const { ctx, requester } = await loadTripPage(tripId);
  const result = await approveAllClean(ctx, tripId, requester, seen);
  revalidatePath(`/trips/${tripId}`, "layout");
  return { text: addAllText(result) };
}

export interface TokenState {
  url: string | null;
  message?: string;
}

export async function connectAssistant(_prev: TokenState, form: FormData): Promise<TokenState> {
  const tripId = z.string().uuid().parse(form.get("tripId"));
  const label = z.string().trim().min(1).max(80).catch("Assistant").parse(form.get("label"));
  const { ctx, user, view } = await loadTripPage(tripId);
  if (!(await consumeRateLimit(ctx.db, RATE_RULES.assistantLink, user.id, ctx.now())).allowed) return { url: null, message: "You made several links just now. Wait a while and try again." };
  const scope = form.get("scope") === "read" || !view.permissions.canEdit ? "read" : "propose";
  const { token } = await createAssistantToken(ctx, user.id, { label, tripId, scope });
  revalidatePath(`/trips/${tripId}/connect`);
  return { url: `${appUrl()}/api/mcp/${token}` };
}

export async function revokeAssistant(form: FormData) {
  const tripId = z.string().uuid().parse(form.get("tripId"));
  const tokenId = z.string().uuid().parse(form.get("tokenId"));
  const { ctx, user } = await loadTripPage(tripId);
  try {
    await revokeAssistantToken(ctx, user.id, tokenId);
  } catch (e) {
    if (!(e instanceof InvalidTransition)) throw e;
  }
  revalidatePath(`/trips/${tripId}/connect`);
}

export async function mirrorAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const tripId = z.string().uuid().parse(form.get("tripId"));
  const action = z.enum(["sync", "off", "connect"]).parse(form.get("action"));
  const { ctx, user } = await loadTripPage(tripId);
  if (action === "connect") redirect(`/api/google/connect?trip=${tripId}`);
  if (action === "off") await disableMirror(ctx, tripId, user.id);
  let state: ActionState = { message: null, error: false };
  if (action === "sync") {
    try {
      const r = await syncMirror(ctx, tripId, user.id);
      state = { message: `Up to date. ${r.created} added, ${r.updated} changed, ${r.deleted} removed.`, error: false };
    } catch (e) {
      state = { message: e instanceof Error ? e.message : String(e), error: true };
    }
  }
  revalidatePath(`/trips/${tripId}/connect`);
  return state;
}
