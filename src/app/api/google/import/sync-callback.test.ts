import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { IMPORT_SCOPE } from "@/server/google/calendar-api";
import { IMPORT_FLOW_COOKIE, startImportFlow } from "@/server/google/import-oauth";
import { connectProblemText } from "@/app/trips/[tripId]/import/gmail/messages";
import { GMAIL_COPY } from "@/app/trips/[tripId]/import/gmail/copy";
import { nowMs } from "@/testing/clock";

const TRIP = "00000000-0000-4000-8300-000000000001";
const USER = { id: "00000000-0000-4000-8000-0000000000a1", email: "kenny@example.test", homeZone: "America/New_York" };

const state = vi.hoisted(() => {
  const held: { cookies: Map<string, string>; first: string | Error; connected: string[] } = { cookies: new Map(), first: "on", connected: [] };
  return held;
});

class Redirected extends Error {
  constructor(readonly to: string) {
    super(to);
  }
}

vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Redirected(to);
  },
  unstable_rethrow: (e: unknown) => {
    if (e instanceof Redirected) throw e;
  },
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    set: (name: string, value: string) => state.cookies.set(name, value),
    get: (name: string) => (state.cookies.has(name) ? { name, value: state.cookies.get(name) } : undefined),
    delete: (target: { name: string }) => state.cookies.delete(target.name),
  }),
}));
vi.mock("@/server/app-context", () => ({ appUrl: () => "https://trips.test" }));
vi.mock("@/server/auth/session", () => ({ currentUser: async () => USER }));
vi.mock("@/server/web", () => ({ loadTripPage: async () => ({ ctx: {}, user: USER, requester: { kind: "member", userId: USER.id, homeZone: USER.homeZone } }) }));
vi.mock("@/server/google/import-guard", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/google/import-guard")>()),
  importIsRateLimited: () => true,
}));
vi.mock("@/server/services/gmail-sync-service", () => ({
  connectGmailSync: async (_ctx: unknown, _trip: string, _requester: unknown, token: string) => void state.connected.push(token),
  firstGmailCheck: async () => {
    if (state.first instanceof Error) throw state.first;
    return state.first;
  },
}));

import { GET as callback } from "./callback/route";

beforeAll(() => {
  process.env.SESSION_SECRET = "test-secret-test-secret-test-secret-0123";
  process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
  process.env.GOOGLE_CLIENT_ID = "client";
  process.env.GOOGLE_CLIENT_SECRET = "secret";
});

beforeEach(() => {
  state.cookies.clear();
  state.connected.length = 0;
  state.first = "on";
  vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ access_token: "ya29.sync", expires_in: 3599, scope: IMPORT_SCOPE, refresh_token: "refresh-token-callback" }), { status: 200 }));
});

async function landing(): Promise<string> {
  const flow = startImportFlow(USER.id, TRIP, nowMs(), "sync");
  state.cookies.set(IMPORT_FLOW_COOKIE, flow.cookie.value);
  try {
    await callback(new Request(`https://trips.test/api/google/import/callback?code=c&state=${flow.state}`));
  } catch (e) {
    if (e instanceof Redirected) return e.to;
    throw e;
  }
  throw new Error("expected a redirect");
}

const page = `/trips/${TRIP}/import`;

describe("the sync callback's first check", () => {
  it("lands on the import page with nothing to say when the first check reads", async () => {
    expect(await landing()).toBe(page);
    expect(state.connected).toEqual(["refresh-token-callback"]);
  });

  it("says Google can't be reached when the first check could not reach it or ran out of time, with sync still on", async () => {
    state.first = "unreachable";
    expect(await landing()).toBe(`${page}?gmail=unreachable`);
    expect(state.connected).toHaveLength(1);
    expect(connectProblemText("unreachable")).toBe(GMAIL_COPY.unreachable);
  });

  it("says there are more than 500 bookings when the first check finds too many", async () => {
    state.first = "too_many";
    expect(await landing()).toBe(`${page}?gmail=too_many`);
    expect(connectProblemText("too_many")).toBe(GMAIL_COPY.tooMany);
  });

  it("says the first check didn't finish, not that Google can't be reached, when it fails for another reason", async () => {
    state.first = "unfinished";
    expect(await landing()).toBe(`${page}?gmail=unfinished`);
    expect(connectProblemText("unfinished")).toBe("Gmail sync is on, but the first check didn't finish. Seecha will try again next time you open the trip.");
  });

  it("still lands on a page the person can retry from if the first check throws past its own guard", async () => {
    state.first = new TypeError("unexpected");
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(await landing()).toBe(`${page}?gmail=failed`);
    vi.restoreAllMocks();
  });

  it("gives the route a function time limit", async () => {
    expect((await import("./callback/route")).maxDuration).toBe(60);
  });
});
