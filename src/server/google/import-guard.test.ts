import { describe, expect, it } from "vitest";
import { fakeGoogleActive, importIsRateLimited } from "./import-guard";

const e2e = { GOOGLE_IMPORT_FAKE: "1", DEV_SIGN_IN: "1" };

describe("the fake Google for the end to end tests", () => {
  it("is on only with the flag, dev sign in, no production deployment and no real Google configuration", () => {
    expect(fakeGoogleActive(e2e)).toBe(true);
    expect(fakeGoogleActive({ ...e2e, VERCEL_ENV: "preview" })).toBe(true);
    expect(fakeGoogleActive({})).toBe(false);
    expect(fakeGoogleActive({ GOOGLE_IMPORT_FAKE: "1" })).toBe(false);
    expect(fakeGoogleActive({ DEV_SIGN_IN: "1" })).toBe(false);
    expect(fakeGoogleActive({ ...e2e, GOOGLE_IMPORT_FAKE: "true" })).toBe(false);
    expect(fakeGoogleActive({ ...e2e, VERCEL_ENV: "production" })).toBe(false);
    expect(fakeGoogleActive({ ...e2e, GOOGLE_CLIENT_ID: "client", GOOGLE_CLIENT_SECRET: "secret" })).toBe(false);
  });

  it("agrees with the app that one of the two Google settings alone is not a configuration", () => {
    expect(fakeGoogleActive({ ...e2e, GOOGLE_CLIENT_ID: "client" })).toBe(true);
    expect(fakeGoogleActive({ ...e2e, GOOGLE_CLIENT_ID: "client", GOOGLE_CLIENT_SECRET: "secret" })).toBe(false);
  });
});

describe("the import guard", () => {
  const tripPage = "/trips/00000000-0000-4000-8300-000000000001/import/google";

  it("is open, for any environment, on the connect and callback routes and the import page where its action posts, because a rate rule covers them", () => {
    for (const method of ["GET", "POST"]) {
      for (const path of ["/api/google/import/connect", "/api/google/import/callback", tripPage, `${tripPage}/`]) expect(importIsRateLimited(method, path), `${method} ${path}`).toBe(true);
    }
  });

  it("does not open anything the rule does not name", () => {
    for (const path of ["/api/google/connect", "/api/google/callback", "/api/google/import/other", "/trips/x/import", "/trips/x/import/google/extra", "/trips/x/y/import/google"]) {
      expect(importIsRateLimited("GET", path), path).toBe(false);
    }
  });

  it("no longer opens for the fake Google alone: with the flags set and no rule it stays shut", () => {
    expect(fakeGoogleActive(e2e)).toBe(true);
    expect(importIsRateLimited("GET", "/trips/x/import/other")).toBe(false);
  });
});
