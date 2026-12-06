import { createHmac } from "node:crypto";
import { z } from "zod";
import { GoogleAuthorizationError } from "./calendar-api";
import { appSecret, safeEqual } from "../auth/tokens";

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";

export interface GoogleOAuthConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}

export function googleOAuthConfig(appUrl: string, callbackPath = "/api/google/callback"): GoogleOAuthConfig | null {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret) return null;
  return { clientId, clientSecret, redirectUri: `${appUrl}${callbackPath}` };
}

const OAuthStateSchema = z.object({ userId: z.string(), tripId: z.string(), exp: z.number() });
export type OAuthState = z.infer<typeof OAuthStateSchema>;

function stateMac(body: string): string {
  return createHmac("sha256", appSecret()).update(`google-state:${body}`).digest("base64url");
}

export function sealState(state: OAuthState): string {
  const body = Buffer.from(JSON.stringify(state)).toString("base64url");
  return `${body}.${stateMac(body)}`;
}

export function openState(value: string | null, userId: string, nowMs = Date.now()): OAuthState | null {
  if (!value) return null;
  const [body, mac] = value.split(".");
  if (!body || !mac || !safeEqual(mac, stateMac(body))) return null;
  const parsed = OAuthStateSchema.safeParse(JSON.parse(Buffer.from(body, "base64url").toString("utf8")));
  if (!parsed.success) return null;
  const state = parsed.data;
  return state.userId === userId && state.exp > nowMs ? state : null;
}

export function authorizationUrl(cfg: GoogleOAuthConfig, scope: string, state: string, loginHint?: string, options: { offline?: boolean; challenge?: string; identity?: boolean } = {}): string {
  const params = new URLSearchParams({
    client_id: cfg.clientId,
    redirect_uri: cfg.redirectUri,
    response_type: "code",
    scope: options.identity === false ? scope : `openid email ${scope}`,
    access_type: options.offline === false ? "online" : "offline",
    prompt: "consent",
    include_granted_scopes: "false",
    state,
  });
  if (loginHint) params.set("login_hint", loginHint);
  if (options.challenge) {
    params.set("code_challenge", options.challenge);
    params.set("code_challenge_method", "S256");
  }
  return `${AUTH_URL}?${params}`;
}

export const TokenResponseSchema = z.object({
  access_token: z.string(),
  expires_in: z.number(),
  refresh_token: z.string().optional(),
  scope: z.string(),
  id_token: z.string().optional(),
});
export type TokenResponse = z.infer<typeof TokenResponseSchema>;

const IdTokenClaims = z.object({ email: z.string().optional() });

export const TOKEN_TIMEOUT_MS = 10_000;

export async function tokenRequest(body: Record<string, string>, fetchImpl: typeof fetch, budget?: AbortSignal): Promise<TokenResponse> {
  const timeout = AbortSignal.timeout(TOKEN_TIMEOUT_MS);
  const res = await fetchImpl(TOKEN_URL, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(body), signal: budget ? AbortSignal.any([timeout, budget]) : timeout });
  if (!res.ok) {
    const text = await res.text();
    const message = `Google sign in failed: ${res.status}`;
    throw res.status === 400 && text.includes("invalid_grant") ? new GoogleAuthorizationError(res.status, message) : new Error(message);
  }
  return TokenResponseSchema.parse(await res.json());
}

export async function exchangeCode(cfg: GoogleOAuthConfig, code: string, fetchImpl: typeof fetch = fetch) {
  const tokens = await tokenRequest({ code, client_id: cfg.clientId, client_secret: cfg.clientSecret, redirect_uri: cfg.redirectUri, grant_type: "authorization_code" }, fetchImpl);
  if (!tokens.refresh_token) throw new Error("Google did not return a refresh token. Remove the app's access at myaccount.google.com/permissions and connect again.");
  const email = tokens.id_token ? IdTokenClaims.parse(JSON.parse(Buffer.from(tokens.id_token.split(".")[1], "base64url").toString("utf8"))).email : undefined;
  return { refreshToken: tokens.refresh_token, scope: tokens.scope, email };
}

const REVOKE_URL = "https://oauth2.googleapis.com/revoke";
const REVOKE_TIMEOUT_MS = 10_000;

export type Revoked = "revoked" | "unreachable";

export async function revokeToken(token: string, fetchImpl: typeof fetch = fetch): Promise<Revoked> {
  let res: Response;
  try {
    res = await fetchImpl(REVOKE_URL, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ token }), signal: AbortSignal.timeout(REVOKE_TIMEOUT_MS) });
  } catch (e) {
    if (e instanceof Error) return "unreachable";
    throw e;
  }
  if (res.ok) return "revoked";
  return res.status === 400 && (await res.text()).includes("invalid_token") ? "revoked" : "unreachable";
}

export function accessTokenSource(cfg: GoogleOAuthConfig, refreshToken: string, fetchImpl: typeof fetch = fetch, now = () => Date.now(), budget?: AbortSignal) {
  let cached: { token: string; expiresAt: number } | null = null;
  return async (): Promise<string> => {
    if (cached && cached.expiresAt - 60_000 > now()) return cached.token;
    const r = await tokenRequest({ refresh_token: refreshToken, client_id: cfg.clientId, client_secret: cfg.clientSecret, grant_type: "refresh_token" }, fetchImpl, budget);
    cached = { token: r.access_token, expiresAt: now() + r.expires_in * 1000 };
    return cached.token;
  };
}
