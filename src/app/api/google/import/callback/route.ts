import { cookies } from "next/headers";
import { redirect, unstable_rethrow } from "next/navigation";
import { appUrl } from "@/server/app-context";
import { currentUser } from "@/server/auth/session";
import { GoogleAuthorizationError } from "@/server/google/calendar-api";
import { FAKE_ACCESS_TOKEN, FAKE_CODE, fakeGoogleActive, fakeRefreshTokenFor, IMPORT_CALLBACK_PATH, importIsRateLimited, importOAuthConfig, importPagePath } from "@/server/google/import-guard";
import { exchangeImportCode, exchangeSyncCode, IMPORT_COOKIE, IMPORT_FLOW_COOKIE, IMPORT_FLOW_PATH, IMPORT_SEEN_COOKIE, IMPORT_SEEN_MAX_AGE_S, ImportConsentMissing, modeOf, openImportFlow, openImportState, sealImportToken } from "@/server/google/import-oauth";
import type { GoogleOAuthConfig } from "@/server/google/oauth";
import { checkGmailNow, connectGmailSync } from "@/server/services/gmail-sync-service";
import { loadTripPage } from "@/server/web";
import { AccessDenied } from "@/domain/visibility/project";
import type { ConnectProblem } from "@/app/trips/[tripId]/import/gmail/messages";

type Outcome = { kind: "connected"; sealed: ReturnType<typeof sealImportToken> } | { kind: "declined" | "expired" | "failed" };

async function firstCheck(tripId: string): Promise<"on" | ConnectProblem> {
  try {
    const { ctx, requester } = await loadTripPage(tripId);
    const outcome = await checkGmailNow(ctx, tripId, requester);
    return outcome.kind === "unreachable" || outcome.kind === "unavailable" ? "unreachable" : outcome.kind === "too_many" ? "too_many" : "on";
  } catch (e) {
    unstable_rethrow(e);
    if (!(e instanceof Error)) throw e;
    console.error(`Gmail sync first check failed: ${e.name}`);
    return "unreachable";
  }
}

async function connectSync(cfg: GoogleOAuthConfig, tripId: string, code: string, verifier: string): Promise<"on" | ConnectProblem> {
  try {
    const fake = fakeGoogleActive() ? fakeRefreshTokenFor(code) : null;
    const refreshToken = fake ?? (await exchangeSyncCode(cfg, code, verifier)).refreshToken;
    const { ctx, requester } = await loadTripPage(tripId);
    await connectGmailSync(ctx, tripId, requester, refreshToken);
  } catch (e) {
    unstable_rethrow(e);
    if (e instanceof ImportConsentMissing) return "declined";
    if (e instanceof GoogleAuthorizationError) return "expired";
    if (e instanceof AccessDenied) return "failed";
    if (!(e instanceof Error)) throw e;
    console.error(`Gmail sync connect failed: ${e.name}`);
    return "failed";
  }
  return firstCheck(tripId);
}

export async function GET(request: Request) {
  const user = await currentUser();
  if (!user) redirect("/");
  if (!importIsRateLimited("GET", IMPORT_CALLBACK_PATH)) redirect("/");
  const url = new URL(request.url);
  const jar = await cookies();
  const state = openImportState(url.searchParams.get("state"), user.id);
  const flow = state ? openImportFlow(jar.get(IMPORT_FLOW_COOKIE)?.value, state) : null;
  jar.delete({ name: IMPORT_FLOW_COOKIE, path: IMPORT_FLOW_PATH });
  if (!state) redirect("/");
  const cfg = importOAuthConfig(appUrl());
  const code = url.searchParams.get("code");
  if (modeOf(state) === "sync") {
    const outcome = !flow || !cfg ? "failed" : !code || url.searchParams.get("error") ? "declined" : await connectSync(cfg, state.tripId, code, flow.verifier);
    redirect(`/trips/${state.tripId}/import${outcome === "on" ? "" : `?gmail=${outcome}`}`);
  }
  const page = importPagePath(state.tripId);
  let outcome: Outcome;
  if (!flow || !cfg) outcome = { kind: "failed" };
  else if (!code || url.searchParams.get("error")) outcome = { kind: "declined" };
  else {
    try {
      const held = fakeGoogleActive() && code === FAKE_CODE ? { accessToken: FAKE_ACCESS_TOKEN, expiresInS: 3599, email: user.email } : await exchangeImportCode(cfg, code, flow.verifier);
      outcome = { kind: "connected", sealed: sealImportToken({ userId: user.id, tripId: state.tripId, accessToken: held.accessToken, email: held.email, expiresInS: held.expiresInS }) };
    } catch (e) {
      if (e instanceof ImportConsentMissing) outcome = { kind: "declined" };
      else if (e instanceof GoogleAuthorizationError) outcome = { kind: "expired" };
      else if (e instanceof Error) {
        console.error(`Google import sign in failed: ${e.name}`);
        outcome = { kind: "failed" };
      } else throw e;
    }
  }
  if (outcome.kind !== "connected") redirect(`${page}?consent=${outcome.kind}`);
  jar.set(IMPORT_COOKIE, outcome.sealed.value, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: page,
    maxAge: outcome.sealed.maxAgeS,
  });
  jar.set(IMPORT_SEEN_COOKIE, "1", {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: page,
    maxAge: IMPORT_SEEN_MAX_AGE_S,
  });
  redirect(page);
}
