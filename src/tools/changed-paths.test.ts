import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { codeChanged, decide, isDocsPath, LISTING_CAP, postgresNeeded } from "../../tools/ci/changed-paths-lib.mjs";

describe("docs only paths", () => {
  it.each(["README.md", "CLAUDE.md", "docs/UX.md", "docs/deep/notes.md"])("%s is documentation", (file) => {
    expect(isDocsPath(file)).toBe(true);
  });

  it.each(["docs/STATECHARTS.md", "src/server/notes.md", "e2e/readme.md", "src/server/a.ts", "docs/diagram.png", "tools/x.mjs", "public/readme.md", ".pipeline/status.md", ".pipeline/agents/reviewer.json", ".pipeline/scratch/a.json"])("%s is code", (file) => {
    expect(isDocsPath(file)).toBe(false);
  });
});

describe("whether code changed", () => {
  it("is false only when every listed file is documentation", () => {
    expect(codeChanged({ files: ["docs/UX.md", "README.md"], total: 2 })).toBe(false);
    expect(codeChanged({ files: ["docs/UX.md", "src/a.ts"], total: 2 })).toBe(true);
  });

  it("fails closed when the listing is missing, empty or its size is unknown", () => {
    expect(codeChanged({ files: [], total: 0 })).toBe(true);
    expect(codeChanged({ files: undefined, total: 3 })).toBe(true);
    expect(codeChanged({ files: ["docs/UX.md"], total: Number.NaN })).toBe(true);
    expect(codeChanged({ files: ["docs/UX.md"], total: undefined })).toBe(true);
  });

  it("counts a listing at the API's file cap as code", () => {
    expect(codeChanged({ files: ["docs/UX.md"], total: LISTING_CAP })).toBe(true);
    expect(codeChanged({ files: ["docs/UX.md"], total: LISTING_CAP - 1 })).toBe(false);
  });

  it("counts a code file renamed to Markdown or into the pipeline notes as code, because the old name is listed", () => {
    expect(codeChanged({ files: ["docs/old.md", "src/server/old.ts"], total: 1 })).toBe(true);
    expect(codeChanged({ files: [".pipeline/moved.md", "src/server/old.ts"], total: 1 })).toBe(true);
  });
});

describe("whether the Postgres run is needed", () => {
  it.each(["src/server/repo/items.ts", "src/server/db/schema.ts", "src/server/services/a.ts", "src/server/services/a.test.ts", "src/app/trips/[tripId]/ideas/page.tsx", "src/app/x/actions.ts", "src/proxy.ts", "drizzle/0001.sql", "drizzle.config.ts", "scripts/migrate.ts", "package.json", "package-lock.json", "vitest.config.mts", "src/testing/clock.ts", "src/fixtures/december-trip.json", ".github/workflows/ci.yml", "tools/ci/changed-paths.mjs", "tools/review-server.mjs", "src/tools/review-server.test.ts", "somewhere/new.ts"])("%s needs it, because it can reach the database or the test harness", (file) => {
    expect(postgresNeeded({ files: ["docs/UX.md", file], total: 2 })).toBe(true);
  });

  it.each(["docs/UX.md", ".pipeline/status.md", "e2e/a.spec.ts", "public/icon.png", "src/app/x/page.module.css", "perf/serve.ts", "src/domain/time/zone.ts", "src/domain/time/zone.test.ts", "src/lint/copy.test.ts", "tools/dashboard-lib.mjs", "tools/merge-gate-lib.mjs", ".github/workflows/perf.yml", ".github/pull_request_template.md", "lighthouserc.json", "playwright.config.ts", ".gitleaks.toml"])("%s does not, because it cannot reach the database", (file) => {
    expect(postgresNeeded({ files: [file], total: 1 })).toBe(false);
  });

  it("fails closed when the listing is missing or capped", () => {
    expect(postgresNeeded({ files: [], total: 0 })).toBe(true);
    expect(postgresNeeded({ files: ["e2e/a.spec.ts"], total: LISTING_CAP })).toBe(true);
    expect(postgresNeeded({ files: ["e2e/a.spec.ts"], total: undefined })).toBe(true);
  });
});

describe("the command line step", () => {
  const tool = path.join(process.cwd(), "tools", "ci", "changed-paths.mjs");
  const run = (mode: string, input: string, env: Record<string, string> = {}) =>
    spawnSync(process.execPath, [tool, mode], { input, env: { NODE_ENV: "development", PATH: process.env.PATH ?? "", ...env }, encoding: "utf8" });

  it("prints the Postgres decision, failing closed on an empty listing", () => {
    expect(run("postgres", "e2e/a.spec.ts\n", { CHANGED_TOTAL: "1" }).stdout.trim()).toBe("false");
    expect(run("postgres", "src/server/repo/a.ts\n", { CHANGED_TOTAL: "1" }).stdout.trim()).toBe("true");
    expect(run("postgres", "", { CHANGED_TOTAL: "" }).stdout.trim()).toBe("true");
  });

  it("prints false for a docs-only pull request and true for a code one", () => {
    expect(run("docs", "docs/UX.md\nREADME.md\n", { CHANGED_TOTAL: "2" }).stdout.trim()).toBe("false");
    expect(run("docs", "docs/UX.md\nsrc/a.ts\n", { CHANGED_TOTAL: "2" }).stdout.trim()).toBe("true");
  });

  it("prints true when the file listing failed (empty input) or the count is missing", () => {
    expect(run("docs", "", { CHANGED_TOTAL: "" }).stdout.trim()).toBe("true");
    expect(run("docs", "docs/UX.md\n", {}).stdout.trim()).toBe("true");
  });

  it("refuses an unknown mode, including the perf mode that the perf workflow's path filter replaced", () => {
    expect(run("other", "").status).toBe(2);
    expect(run("perf", "").status).toBe(2);
  });

  it("prints the risk tier decision, raised unless RISK_RAISED=false", () => {
    const out = run("decide", "src/app/x.module.css\n", { CHANGED_TOTAL: "1", RISK_RAISED: "false" }).stdout;
    expect(out).toBe("code=true\npostgres=false\ntier=low\ne2e=smoke\nspecs=e2e/a11y.spec.ts e2e/pwa.spec.ts e2e/sign-in.spec.ts\n");
    expect(run("decide", "src/app/x.module.css\n", { CHANGED_TOTAL: "1" }).stdout).toContain("tier=high\n");
  });
});

describe("the risk tier decision for ci", () => {
  const of = (files: string[], raised = false) => decide({ files, total: files.length, raised });

  it("runs the smoke set and skips Postgres in the low tier, unless e2e/ changed", () => {
    expect(of(["src/app/x.module.css", "public/icon.svg"])).toEqual({ code: true, postgres: false, tier: "low", e2e: "smoke", specs: ["e2e/a11y.spec.ts", "e2e/pwa.spec.ts", "e2e/sign-in.spec.ts"] });
    expect(of(["e2e/49-check-fixes.spec.ts"])).toEqual({ code: true, postgres: false, tier: "low", e2e: "full", specs: [] });
  });

  it("keeps Postgres for a low-tier test under src/app/, which may use the database test context, and skips it for other low files", () => {
    expect(of(["src/app/trips/[tripId]/share/share.test.ts"])).toMatchObject({ tier: "low", postgres: true });
    expect(of(["src/domain/time/zones.test.ts"])).toMatchObject({ tier: "low", postgres: false });
  });

  it("has no import cycle: the tier rules sit in risk-tier.mjs, which imports neither the gate nor ci", () => {
    const root = path.join(process.cwd(), "tools");
    const source = readFileSync(path.join(root, "risk-tier.mjs"), "utf8");
    expect(source).not.toMatch(/from "\.\/(merge-gate|ci\/)/);
    expect(readFileSync(path.join(root, "ci", "changed-paths-lib.mjs"), "utf8")).toContain('from "../risk-tier.mjs"');
    expect(readFileSync(path.join(root, "ci", "changed-paths-lib.mjs"), "utf8")).not.toContain("merge-gate-lib");
  });

  it("keeps WP-66's path gating in the normal tier", () => {
    expect(of(["src/domain/a.ts"])).toMatchObject({ tier: "normal", postgres: false, e2e: "full" });
    expect(of(["src/app/page.tsx"])).toMatchObject({ tier: "normal", postgres: true, e2e: "full" });
  });

  it("skips nothing by path in the high tier, including a security doc change and paths that cannot reach the database", () => {
    for (const files of [["docs/SECURITY.md"], ["tools/merge-gate-lib.mjs"], [".github/workflows/perf.yml"], ["infra/x.tf"]]) expect(of(files), files[0]).toEqual({ code: true, postgres: true, tier: "high", e2e: "full", specs: [] });
    expect(of(["src/app/x.module.css"], true).tier).toBe("high");
  });

  it("runs everything when the listing cannot be trusted", () => {
    expect(decide({ files: [], total: 0, raised: false })).toMatchObject({ tier: "high", postgres: true, e2e: "full" });
    expect(decide({ files: ["src/app/x.css"], total: Number.NaN, raised: false })).toMatchObject({ tier: "high" });
  });

  it("keeps the docs tier for documentation", () => {
    expect(of(["docs/UX.md"])).toEqual({ code: false, postgres: false, tier: "docs", e2e: "full", specs: [] });
  });

  it("runs CI on a change to tracked .pipeline/ files, such as configs agents run: it is not documentation", () => {
    expect(of([".pipeline/agents/reviewer.json"])).toMatchObject({ code: true, tier: "normal", e2e: "full" });
    expect(of(["docs/UX.md", ".pipeline/status.md"])).toMatchObject({ code: true, tier: "normal" });
  });
});
