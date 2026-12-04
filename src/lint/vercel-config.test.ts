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

  it("no other workflow deploys", () => {
    for (const file of ["ci.yml", "release.yml", "merge-gate.yml", "security.yml", "perf.yml", "mutation.yml", "prod-smoke.yml"]) {
      const workflow = readFileSync(path.join(root, ".github", "workflows", file), "utf8");
      expect(workflow, file).not.toMatch(/vercel(@[\d.]+)? deploy|VERCEL_TOKEN|DEPLOY_HOOK|refs\/heads\/production/);
    }
  });
});
