import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";

const root = process.cwd();
const VercelConfig = z.object({ git: z.object({ deploymentEnabled: z.object({ "*": z.literal(false), "**": z.literal(false), production: z.literal(true) }).strict() }) }).passthrough();

describe("deploys happen only when the owner asks", () => {
  it("vercel.json deploys only the production branch, so other pushes never spend the daily deployment limit", () => {
    const config: unknown = JSON.parse(readFileSync(path.join(root, "vercel.json"), "utf8"));
    expect(VercelConfig.safeParse(config).success).toBe(true);
    expect(Object.keys(z.record(z.string(), z.unknown()).parse(config))).not.toContain("ignoreCommand");
  });

  it("deploy-prod runs only by hand, from main, with the confirmation text", () => {
    const workflow = readFileSync(path.join(root, ".github", "workflows", "deploy-prod.yml"), "utf8");
    const triggers = workflow.slice(workflow.indexOf("\non:\n") + 5, workflow.indexOf("\npermissions:"));
    expect(triggers.match(/^ {2}\S+:/gm)).toEqual(["  workflow_dispatch:"]);
    expect(workflow).toContain("inputs.confirm == 'deploy production' && github.ref == 'refs/heads/main'");
    expect(workflow).toContain(':refs/heads/production"');
  });

  it("deploy-on-merge deploys only main, waits on the production-batch environment's timer (no runner held) so merges batch, and skips merges that do not change the app", () => {
    const workflow = readFileSync(path.join(root, ".github", "workflows", "deploy-on-merge.yml"), "utf8");
    const triggers = workflow.slice(workflow.indexOf("\non:\n") + 5, workflow.indexOf("\npermissions:"));
    expect(triggers.trim()).toBe("push:\n    branches: [main]");
    expect(workflow).toContain("cancel-in-progress: true");
    expect(workflow).not.toMatch(/\bsleep\b/);
    expect(workflow).toMatch(/^ {4}environment: production-batch$/m);
    expect(workflow).toContain('if [ "$age" -lt 840 ]; then');
    expect(workflow).toContain("node tools/ci/deploy-needed.mjs");
    expect(workflow).toContain("git diff --name-only --no-renames origin/production");
    expect(workflow).toContain('"${head}:refs/heads/production"');
    expect(workflow.match(/^\s*environment:.*$/gm)).toEqual(["    environment: production-batch"]);
  });

  it("prod-smoke runs on Vercel's own success status for the production commit, not on GitHub deployment records", () => {
    const workflow = readFileSync(path.join(root, ".github", "workflows", "prod-smoke.yml"), "utf8");
    const triggers = workflow.slice(workflow.indexOf("\non:\n") + 5, workflow.indexOf("\npermissions:"));
    expect(triggers.trim()).toBe("status:\n  workflow_dispatch:");
    expect(workflow).toContain("github.event.context == 'Vercel' && github.event.state == 'success' && contains(github.event.branches.*.name, 'production')");
    expect(workflow).not.toContain("deployment_status");
  });

  it.each([
    [["src/app/page.tsx"], "yes"],
    [["docs/UX.md", "e2e/38-nav.spec.ts", "src/app/trips/[tripId]/nav.test.ts"], "no"],
    [[".github/workflows/ci.yml", "tools/dashboard.mjs"], "no"],
    [[], "no"],
  ])("deploy-needed answers for %j", (paths, answer) => {
    const out = execFileSync("node", [path.join(root, "tools", "ci", "deploy-needed.mjs")], { input: paths.join("\n"), encoding: "utf8" });
    expect(out.trim()).toBe(answer);
  });

  it("no other workflow deploys", () => {
    for (const file of ["ci.yml", "release.yml", "merge-gate.yml", "security.yml", "perf.yml", "mutation.yml", "prod-smoke.yml"]) {
      const workflow = readFileSync(path.join(root, ".github", "workflows", file), "utf8");
      expect(workflow, file).not.toMatch(/vercel(@[\d.]+)? deploy|VERCEL_TOKEN|DEPLOY_HOOK|refs\/heads\/production/);
    }
  });
});
