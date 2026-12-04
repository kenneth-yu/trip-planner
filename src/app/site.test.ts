import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { PRODUCTION_ORIGIN as SMOKE_ORIGIN } from "../../tools/ci/prod-smoke-lib.mjs";
import nextConfig from "../../next.config";
import { APP_NAME, PRODUCTION_ORIGIN, retiredHostRedirects } from "@/domain/site";

function hostMatches(pattern: string, host: string): boolean {
  return new RegExp(`^${pattern}$`).test(host);
}

describe("the site", () => {
  it("is called Seecha and lives at seecha.grimdots.com, the address prod-smoke checks", () => {
    expect(APP_NAME).toBe("Seecha");
    expect(PRODUCTION_ORIGIN).toBe("https://seecha.grimdots.com");
    expect(SMOKE_ORIGIN).toBe(PRODUCTION_ORIGIN);
  });

  it("sends every path on the old vercel.app alias to the same path on seecha.grimdots.com with a 308", async () => {
    const redirects = await nextConfig.redirects?.();
    expect(redirects).toEqual(retiredHostRedirects());
    expect(redirects).toEqual([
      { source: "/:path*", has: [{ type: "host", value: "trip-planner-lilac-six.vercel.app" }], destination: "https://seecha.grimdots.com/:path*", permanent: true },
    ]);
  });

  it.each(["seecha.grimdots.com", "localhost", "127.0.0.1", "trip-planner-git-wp-61-seecha-kenneth-yu.vercel.app", "trip-planner-abc123-kenneth-yu.vercel.app", "trip-planner-lilac-six.vercel.app.evil.com", "a-trip-planner-lilac-six.vercel.app"])(
    "leaves %s alone",
    (host) => {
      for (const rule of retiredHostRedirects()) expect(rule.has.some((h) => hostMatches(h.value, host))).toBe(false);
    },
  );
});

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "fixtures" ? [] : sourceFiles(full);
    return /\.(ts|tsx|css)$/.test(entry.name) && !entry.name.includes(".test.") ? [full] : [];
  });
}

describe("Chinese in the app", () => {
  it("appears only as 時差 in the sign in screen's footer line, never in the name, wordmark or anywhere else", () => {
    const src = path.join(import.meta.dirname, "..");
    const found = sourceFiles(src).flatMap((file) => (readFileSync(file, "utf8").match(/\p{Script=Han}+/gu) ?? []).map((text) => `${path.relative(src, file)}: ${text}`));
    expect(found).toEqual(["app/sign-in/sign-in-screen.tsx: 時差"]);
  });
});
