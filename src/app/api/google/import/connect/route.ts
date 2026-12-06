import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { appUrl } from "@/server/app-context";
import { IMPORT_SCOPE } from "@/server/google/calendar-api";
import { FAKE_CODE, FAKE_REFUSED_CODE, fakeGoogleActive, IMPORT_CALLBACK_PATH, IMPORT_CLOSED, IMPORT_CONNECT_PATH, importIsRateLimited, importOAuthConfig, importPagePath } from "@/server/google/import-guard";
import { IMPORT_FLOW_COOKIE, IMPORT_FLOW_PATH, IMPORT_SEEN_COOKIE, ImportModeParam, startImportFlow } from "@/server/google/import-oauth";
import { authorizationUrl } from "@/server/google/oauth";
import { loadTripPage } from "@/server/web";

export async function GET(request: Request) {
  const cfg = importOAuthConfig(appUrl());
  if (!cfg) return new Response("Not found", { status: 404 });
  if (!importIsRateLimited("GET", IMPORT_CONNECT_PATH)) return new Response(IMPORT_CLOSED, { status: 503 });
  const query = new URL(request.url).searchParams;
  const tripId = z.string().uuid().safeParse(query.get("trip"));
  if (!tripId.success) return new Response("Missing trip", { status: 400 });
  const mode = ImportModeParam.parse(query.get("mode"));
  const { user, view } = await loadTripPage(tripId.data);
  if (!view.permissions.canEdit) return new Response("Only people who can edit this trip can import into it.", { status: 403 });
  const flow = startImportFlow(user.id, tripId.data, undefined, mode);
  const jar = await cookies();
  jar.delete({ name: IMPORT_SEEN_COOKIE, path: importPagePath(tripId.data) });
  jar.set(IMPORT_FLOW_COOKIE, flow.cookie.value, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: IMPORT_FLOW_PATH,
    maxAge: flow.cookie.maxAgeS,
  });
  if (fakeGoogleActive()) {
    const code = mode === "sync" && query.get("fake") === "refused" ? FAKE_REFUSED_CODE : FAKE_CODE;
    redirect(`${IMPORT_CALLBACK_PATH}?code=${code}&state=${encodeURIComponent(flow.state)}`);
  }
  if (mode === "sync") redirect(authorizationUrl(cfg, IMPORT_SCOPE, flow.state, user.email, { offline: true, challenge: flow.challenge, identity: false }));
  redirect(authorizationUrl(cfg, IMPORT_SCOPE, flow.state, user.email, { offline: false, challenge: flow.challenge }));
}
