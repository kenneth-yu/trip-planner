import { ruleForRequest } from "../security/rate-limit";
import { GoogleApiError, GoogleAuthorizationError, googleCalendarReader, type GmailGoogle, type GoogleCalendarReader } from "./calendar-api";
import { accessTokenSource, googleOAuthConfig, revokeToken, type GoogleOAuthConfig } from "./oauth";

export const IMPORT_CLOSED = "Google Calendar import is not open yet.";

export const IMPORT_CONNECT_PATH = "/api/google/import/connect";
export const IMPORT_CALLBACK_PATH = "/api/google/import/callback";
export const FAKE_CODE = "fake-google-code";
export const FAKE_ACCESS_TOKEN = "fake-google-access-token";

type Env = Record<string, string | undefined>;

export function fakeGoogleActive(env: Env = process.env): boolean {
  const realGoogle = Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
  return env.GOOGLE_IMPORT_FAKE === "1" && env.DEV_SIGN_IN === "1" && env.VERCEL_ENV !== "production" && !realGoogle;
}

export function importOAuthConfig(appUrl: string): GoogleOAuthConfig | null {
  const real = googleOAuthConfig(appUrl, IMPORT_CALLBACK_PATH);
  if (real || !fakeGoogleActive()) return real;
  return { clientId: "fake", clientSecret: "fake", redirectUri: `${appUrl}${IMPORT_CALLBACK_PATH}` };
}

export const FAKE_REFUSED_CODE = "fake-google-code-refused";
export const FAKE_REFRESH_TOKEN = "fake-google-refresh-token";
export const FAKE_REFUSED_REFRESH_TOKEN = "fake-google-refresh-refused";

export function fakeRefreshTokenFor(code: string): string | null {
  if (code === FAKE_CODE) return FAKE_REFRESH_TOKEN;
  return code === FAKE_REFUSED_CODE ? FAKE_REFUSED_REFRESH_TOKEN : null;
}

function refreshingAccess(cfg: GoogleOAuthConfig, refreshToken: string, budget?: AbortSignal): () => Promise<string> {
  const source = accessTokenSource(cfg, refreshToken, fetch, () => Date.now(), budget);
  return async () => {
    try {
      return await source();
    } catch (e) {
      if (e instanceof GoogleAuthorizationError || !(e instanceof Error)) throw e;
      throw new GoogleApiError(503, `Google token refresh failed: ${e.name}`);
    }
  };
}

export function gmailGoogle(appUrl: string): GmailGoogle | undefined {
  const cfg = importOAuthConfig(appUrl);
  if (!cfg) return undefined;
  if (fakeGoogleActive()) {
    return {
      reader: (token) => ({ listGmailBookings: async (range, limit) => (await import("./fake-import")).fakeGmailAccount(token === FAKE_REFUSED_REFRESH_TOKEN).listGmailBookings(range, limit) }),
      revoke: async () => "revoked",
    };
  }
  return { reader: (token, budget) => googleCalendarReader(refreshingAccess(cfg, token, budget), fetch, budget), revoke: (token) => revokeToken(token) };
}

export async function importReader(token: string): Promise<GoogleCalendarReader> {
  if (fakeGoogleActive() && token === FAKE_ACCESS_TOKEN) return (await import("./fake-import")).fakeImportAccount();
  return googleCalendarReader(async () => token);
}

export function importPagePath(tripId: string): string {
  return `/trips/${tripId}/import/google`;
}

export function importIsRateLimited(method: string, path: string): boolean {
  return ruleForRequest(method, path) !== null;
}
