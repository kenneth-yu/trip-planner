import { z } from "zod";
import { currentUser } from "@/server/auth/session";
import { requestContext } from "@/server/app-context";
import { MAX_EMAIL_BYTES } from "@/domain/import/email/types";
import { importEmailFile, importEmailText, type EmailOutcome } from "@/server/import/email-import";
import type { IcsOutcome } from "@/server/import/ics-import";
import { NOT_ON_ACCOUNT_PATH } from "@/server/web";
import { NotFound } from "@/server/services/trip-service";
import { AccessDenied } from "@/domain/visibility/project";
import type { Requester } from "@/domain/types";
import { readForm, redirectTo, sameSite } from "../request";
import { problemFor, problemQuery } from "../ics/problems";
import { emailProblemFor, type EmailProblemCode } from "./problems";

export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = MAX_EMAIL_BYTES + 64 * 1024;
const TripId = z.string().uuid();

function problem(tripId: string, code: EmailProblemCode): Response {
  return redirectTo(`/trips/${tripId}/import?${new URLSearchParams({ problem: code }).toString()}`);
}

function toInbox(tripId: string, outcome: EmailOutcome): Response {
  return redirectTo(`/trips/${tripId}/inbox?imported=${outcome.waiting}&matched=${outcome.matched}`);
}

function calendarToInbox(tripId: string, outcome: IcsOutcome): Response {
  return redirectTo(`/trips/${tripId}/inbox?imported=${outcome.waiting}&matched=${outcome.matched}&left=${outcome.leftOut}`);
}

export async function POST(request: Request, { params }: { params: Promise<{ tripId: string }> }) {
  const parsedTrip = TripId.safeParse((await params).tripId);
  if (!parsedTrip.success) return new Response("Not found", { status: 404 });
  const tripId = parsedTrip.data;
  if (!sameSite(request)) return new Response("Forbidden", { status: 403 });
  const user = await currentUser();
  if (!user) return redirectTo(`/sign-in?next=${encodeURIComponent(`/trips/${tripId}/import`)}`);
  const form = await readForm(request, MAX_BODY_BYTES);
  if (form === "too_big") return problem(tripId, "too_big");
  if (form === "unreadable") return problem(tripId, "no_input");
  const ctx = await requestContext();
  const requester: Requester = { kind: "member", userId: user.id, homeZone: user.homeZone };
  const text = form.get("text");
  const file = form.get("file");
  const dates = { from: form.get("from"), to: form.get("to") };
  try {
    if (typeof text === "string" && text.trim() !== "") {
      if (new TextEncoder().encode(text).byteLength > MAX_EMAIL_BYTES) return problem(tripId, "too_big");
      return toInbox(tripId, await importEmailText(ctx, tripId, requester, text));
    }
    if (!(file instanceof File) || file.size === 0) return problem(tripId, "no_input");
    if (file.size > MAX_EMAIL_BYTES) return problem(tripId, "too_big");
    const namedCalendar = file.type === "text/calendar" || /\.ics$/i.test(file.name);
    const found = await importEmailFile(ctx, tripId, requester, { bytes: new Uint8Array(await file.arrayBuffer()), namedCalendar }, dates);
    return found.kind === "calendar" ? calendarToInbox(tripId, found.outcome) : toInbox(tripId, found.outcome);
  } catch (e) {
    if (e instanceof NotFound || e instanceof AccessDenied) return redirectTo(NOT_ON_ACCOUNT_PATH);
    const code = emailProblemFor(e);
    if (code) return problem(tripId, code);
    const calendar = problemFor(e);
    if (calendar) return redirectTo(`/trips/${tripId}/import?${problemQuery(calendar)}`);
    console.error("Email import failed", { tripId, error: e instanceof Error ? e.name : "unknown" });
    return problem(tripId, "try_again");
  }
}
