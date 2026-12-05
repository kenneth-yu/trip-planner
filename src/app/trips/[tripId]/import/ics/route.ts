import { z } from "zod";
import { currentUser } from "@/server/auth/session";
import { requestContext } from "@/server/app-context";
import { MAX_ICS_BYTES } from "@/domain/import/ics";
import { importIcsText, importIcsUrl } from "@/server/import/ics-import";
import { NOT_ON_ACCOUNT_PATH } from "@/server/web";
import { NotFound } from "@/server/services/trip-service";
import { AccessDenied } from "@/domain/visibility/project";
import type { Requester } from "@/domain/types";
import { readForm, redirectTo, sameSite } from "../request";
import { problemFor, problemQuery, type Problem } from "./problems";

export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = MAX_ICS_BYTES + 64 * 1024;
const TripId = z.string().uuid();

function problem(tripId: string, found: Problem | Problem["code"]): Response {
  return redirectTo(`/trips/${tripId}/import?${problemQuery(typeof found === "string" ? { code: found } : found)}`);
}

function toInbox(tripId: string, outcome: { waiting: number; matched: number; leftOut: number }): Response {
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
  if (form === "unreadable") return problem(tripId, "no_file");
  const ctx = await requestContext();
  const requester: Requester = { kind: "member", userId: user.id, homeZone: user.homeZone };
  const link = form.get("link");
  const file = form.get("file");
  const dates = { from: form.get("from"), to: form.get("to") };
  try {
    if (typeof link === "string" && link.trim() !== "") return toInbox(tripId, await importIcsUrl(ctx, tripId, requester, link.trim(), dates));
    if (!(file instanceof File) || file.size === 0) return problem(tripId, "no_file");
    if (file.size > MAX_ICS_BYTES) return problem(tripId, "too_big");
    return toInbox(tripId, await importIcsText(ctx, tripId, requester, await file.text(), "Calendar file", dates));
  } catch (e) {
    if (e instanceof NotFound || e instanceof AccessDenied) return redirectTo(NOT_ON_ACCOUNT_PATH);
    const found = problemFor(e);
    if (found) return problem(tripId, found);
    console.error("Calendar import failed", { tripId, error: e instanceof Error ? e.name : "unknown" });
    return problem(tripId, "try_again");
  }
}
