import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

const read = (name: string) => readFileSync(path.join(process.cwd(), ".github", "workflows", name), "utf8");

function jobConditions(text: string): { job: string; condition: string }[] {
  const found: { job: string; condition: string }[] = [];
  let job = "";
  for (const line of text.split("\n")) {
    const header = line.match(/^ {2}([a-z][a-z-]*):\s*$/);
    if (header) job = header[1] ?? "";
    const condition = line.match(/^ {4}if:\s*(.*)$/);
    if (condition && job) found.push({ job, condition: condition[1] ?? "" });
  }
  return found;
}

describe("the checks that can be started by hand on a branch", () => {
  it.each(["ci.yml", "security.yml"])("%s can be dispatched", (name) => {
    expect(read(name)).toMatch(/^ {2}workflow_dispatch:/m);
  });

  it.each(["ci.yml", "security.yml"])("%s: every job that is skipped for pull request reasons runs for any other event", (name) => {
    const conditions = jobConditions(read(name)).filter((c) => /pull_request/.test(c.condition));
    expect(conditions.length).toBeGreaterThan(0);
    for (const { job, condition } of conditions) {
      expect(condition, `${name} job ${job}`).toContain("github.event_name != 'pull_request' ||");
      expect(condition, `${name} job ${job}`).not.toContain("github.event_name == 'push'");
    }
  });

  it("the merge gate workflow hands the gate token to the script and holds no more than it needs", () => {
    const text = read("merge-gate.yml");
    expect(text).toContain("GATE_TOKEN: ${{ secrets.GATE_TOKEN }}");
    expect(text).toMatch(/permissions:\n {2}contents: read\n {2}pull-requests: write\n/);
    expect(text).not.toMatch(/actions: write|contents: write/);
  });

  it("the merge gate queues only the runs whose job will run: concurrency is on the job, not the workflow", () => {
    const text = read("merge-gate.yml");
    expect(text).not.toMatch(/^concurrency:/m);
    expect(text).toMatch(/^ {4}concurrency:\n {6}group: merge-gate\n {6}cancel-in-progress: false\n/m);
  });

  it("the merge gate does not run on every push, and event runs wait briefly for a burst to settle while staying inside one billed minute", () => {
    const text = read("merge-gate.yml");
    expect(text).not.toContain("synchronize");
    expect(text).toMatch(/if: github\.event_name != 'schedule' && github\.event_name != 'workflow_dispatch'\n {8}run: sleep 15/);
  });

  it("the merge gate wakes only for what can change a merge: a successful ci run of a pull request, a verdict or reply, and an hourly backstop; no pull_request_target, which GitHub now refuses at startup on public repositories", () => {
    const text = read("merge-gate.yml");
    expect(text).toContain("workflows: [ci]");
    expect(text).not.toContain("pull_request_target");
    expect(text).toContain('- cron: "41 * * * *"');
    expect(text).toContain("github.event.workflow_run.event == 'pull_request' && github.event.workflow_run.conclusion != 'cancelled' && github.event.workflow_run.conclusion != 'skipped'");
    expect(text).toContain("github.event.comment.user.type != 'Bot' && github.event.comment.user.login == github.repository_owner");
  });
});

describe("CI spends runner time only where it can change a merge", () => {
  it("ci, perf and gitleaks do not run on pushes to main; ci and gitleaks run nightly on main as a safety net", () => {
    for (const name of ["ci.yml", "perf.yml", "security.yml"]) expect(read(name), name).not.toMatch(/^ {2}push:/m);
    expect(read("security.yml")).toMatch(/^ {2}schedule:\n {4}- cron: "53 2 \* \* \*"/m);
    expect(read("ci.yml")).toMatch(/^ {2}schedule:\n {4}- cron: "37 2 \* \* \*"/m);
    expect(read("perf.yml")).toMatch(/^ {2}schedule:\n {4}- cron: "17 3 \* \* \*"/m);
  });

  it("a draft run reports postgres and prod-build under another name, so a draft run never stands in for the full checks", () => {
    const text = read("ci.yml");
    expect(text).toContain("name: ${{ needs.changes.outputs.draft != 'false' && 'postgres (draft, runs when ready)' || 'postgres' }}");
    expect(text).toContain("name: ${{ needs.changes.outputs.draft != 'false' && 'prod-build (draft, runs when ready)' || 'prod-build' }}");
  });

  it("decides draft from the pull request as it is when the run starts, not from the event, so a push marked ready seconds later still runs everything", () => {
    const text = read("ci.yml");
    const changes = text.slice(text.indexOf("\n  changes:\n"), text.indexOf("\n  test:\n"));
    expect(changes).toContain("      pull-requests: read\n");
    expect(changes).toContain("      draft: ${{ steps.draft.outputs.draft }}\n");
    expect(changes).toContain('draft="$(gh api "repos/${GH_REPO}/pulls/${PR}" --jq .draft)" || {');
    expect(changes).toMatch(/case "\$draft" in true\|false\) ;; \*\) [^\n]*exit 1 ;; esac/);
    const decisions = text.replace("EVENT_DRAFT: ${{ github.event.pull_request.draft }}", "");
    expect(decisions).not.toContain("github.event.pull_request.draft");
    for (const job of ["postgres", "prod-build"]) {
      const start = text.indexOf(`\n  ${job}:\n`);
      const condition = text.slice(start).match(/^ {4}if: (.*)$/m)?.[1] ?? "";
      expect(condition, job).toContain("needs.changes.result == 'success' && needs.changes.outputs.draft == 'false'");
    }
  });

  it("keeps a check named static, which the main ruleset requires, and it can only pass when test passed", () => {
    const text = read("ci.yml");
    const job = text.slice(text.indexOf("\n  static:\n"), text.indexOf("\n  postgres:\n"));
    expect(job).toContain("    name: static\n");
    expect(job).toContain("    needs: test\n");
    expect(job).toContain("if: ${{ !cancelled() && needs.test.result != 'skipped' }}");
    expect(job).toContain("TEST_RESULT: ${{ needs.test.result }}");
    expect(job).toMatch(/if \[ "\$TEST_RESULT" != "success" \]; then\n[^\n]*\n\s+exit 1/);
    expect(job).not.toContain("continue-on-error");
  });

  it("the test job runs the static checks too, so a required check covers them", () => {
    const text = read("ci.yml");
    const test = text.slice(text.indexOf("\n  test:\n"), text.indexOf("\n  static:\n"));
    for (const step of ["npm run lint", "npm run typecheck", "npm run docs:statecharts:check", "npm audit --omit=dev --audit-level=high", "npx drizzle-kit check", "branch-current.sh", "npm run test:coverage"]) expect(test, step).toContain(step);
  });

  it("postgres and prod-build skip their work, not the job, when nothing they cover changed, so they still report passed under their own names", () => {
    const text = read("ci.yml");
    expect(text).toContain("node tools/ci/changed-paths.mjs postgres");
    for (const job of ["postgres", "prod-build"]) {
      const start = text.indexOf(`\n  ${job}:\n`);
      const end = text.indexOf("\n\n  ", start + 1);
      const block = text.slice(start, end < 0 ? undefined : end);
      const condition = block.match(/^ {4}if: (.*)$/m)?.[1] ?? "";
      expect(condition, job).not.toMatch(/needs\.changes\.outputs\.(code|postgres)/);
      expect(block, job).toMatch(/Report passed without running/);
      const steps = block.slice(block.indexOf("    steps:\n")).split(/\n {6}- /).slice(2);
      for (const step of steps) expect(step, `${job}: ${step.split("\n")[0]}`).toMatch(/if: (env\.RUN == 'true'|failure\(\)|\$\{\{ !cancelled\(\) && steps\.build\.outcome == 'success' \}\})/);
    }
    expect(text).toContain("needs.changes.outputs.postgres != 'false'");
  });

  it("perf starts only for pull requests that touch client, server or bundle code, by a path filter that costs no runner, and test files other than perf tests do not count", () => {
    const text = read("perf.yml");
    const paths = text.slice(text.indexOf("    paths:\n"), text.indexOf("  schedule:")).split("\n").map((line) => line.trim().replace(/^- "|"$/g, "")).filter((line) => line.length > 0 && line !== "paths:");
    for (const path of ["src/app/**", "src/server/**", "src/domain/**", "next.config.*", "package-lock.json", ".github/workflows/perf.yml"]) expect(paths, path).toContain(path);
    expect(paths.indexOf("!**/*.test.ts")).toBeGreaterThan(paths.indexOf("src/app/**"));
    expect(paths.indexOf("perf/**")).toBeGreaterThan(paths.indexOf("!**/*.test.ts"));
    expect(paths.indexOf("**/*.perf.test.ts")).toBeGreaterThan(paths.indexOf("!**/*.test.ts"));
    expect(text).not.toMatch(/^ {2}gate:/m);
    expect(text).toContain("(github.event.action != 'labeled' || github.event.label.name == 'perf')");
  });

  it("mutation testing runs weekly", () => {
    expect(read("mutation.yml")).toContain('- cron: "47 4 * * 0"');
  });
});

describe("risk tiers in ci", () => {
  const text = read("ci.yml");
  const job = (name: string, next: string) => text.slice(text.indexOf(`\n  ${name}:\n`), next ? text.indexOf(`\n  ${next}:\n`) : undefined);

  it("the changes job decides the tier with the base branch's script, raises it for good once risk:high was added, and runs everything when it cannot tell", () => {
    const changes = job("changes", "test");
    expect(changes).toContain("ref: ${{ github.event.pull_request.base.sha || github.sha }}");
    expect(changes).toContain("node tools/ci/changed-paths.mjs decide");
    expect(changes).toContain('select(.event == "labeled" and .label.name == "risk:high")');
    expect(changes).toMatch(/else\n\s+raised=true\n/);
    expect(changes).toContain('case "$tier" in docs|low|normal|high) ;; *) tier=high ;; esac');
    expect(changes).toContain('if [ "$tier" = "high" ]; then code=true; postgres=true; fi');
    for (const output of ["tier", "e2e", "specs"]) expect(changes).toContain(`${output}: \${{ steps.decide.outputs.${output} }}`);
  });

  describe("the decide step, run with a fake gh and a fake base script", () => {
    const step = (() => {
      const changes = job("changes", "test");
      const start = changes.indexOf("        run: |\n", changes.indexOf("id: decide"));
      return changes
        .slice(start + "        run: |\n".length)
        .split("\n")
        .map((line) => line.replace(/^ {10}/, ""))
        .join("\n");
    })();

    const runStep = (script: string) => {
      const dir = mkdtempSync(path.join(tmpdir(), "decide-"));
      try {
        mkdirSync(path.join(dir, "bin"));
        mkdirSync(path.join(dir, "tools", "ci"), { recursive: true });
        writeFileSync(path.join(dir, "bin", "gh"), `#!/bin/bash\ncase "$*" in\n  *changed_files*) echo 1 ;;\n  *events*) ;;\n  *) echo docs/PIPELINE.md ;;\nesac\n`, { mode: 0o755 });
        writeFileSync(path.join(dir, "tools", "ci", "changed-paths.mjs"), script);
        const out = path.join(dir, "out");
        writeFileSync(out, "");
        const actionsBashFlags = ["--noprofile", "--norc", "-eo", "pipefail"];
        const result = spawnSync("bash", [...actionsBashFlags, "-c", step], {
          cwd: dir,
          encoding: "utf8",
          env: { NODE_ENV: "development", PATH: `${path.join(dir, "bin")}:${process.env.PATH ?? ""}`, GITHUB_OUTPUT: out, EVENT: "pull_request", PR: "1", GH_REPO: "o/r", GH_TOKEN: "x" },
        });
        return { status: result.status, outputs: readFileSync(out, "utf8") };
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    };

    it("runs everything when decide crashes, and does not fall back to the path-only logic", () => {
      const { status, outputs } = runStep(`process.stderr.write("boom\\n");\nprocess.exit(1);\n`);
      expect(status).toBe(0);
      expect(outputs).toBe("code=true\npostgres=true\ntier=high\ne2e=full\nspecs=\n");
    });

    it("falls back to the WP-66 logic only when the base script reports an unknown mode (exit 2)", () => {
      const legacy = `if (process.argv[2] === "decide") process.exit(2);\nprocess.stdout.write("false\\n");\n`;
      const { status, outputs } = runStep(legacy);
      expect(status).toBe(0);
      expect(outputs).toBe("code=false\npostgres=false\ntier=normal\ne2e=full\nspecs=\n");
    });

    it("uses the decision when decide works", () => {
      const { outputs } = runStep(`process.stdout.write("code=true\\npostgres=false\\ntier=low\\ne2e=smoke\\nspecs=e2e/a11y.spec.ts\\n");\n`);
      expect(outputs).toBe("code=true\npostgres=false\ntier=low\ne2e=smoke\nspecs=e2e/a11y.spec.ts\n");
    });
  });

  it("high tier skips nothing by path, and only low tier runs the e2e smoke set, under the same check names", () => {
    expect(job("postgres", "prod-build")).toContain("needs.changes.outputs.tier == 'high' ||");
    const prodBuild = job("prod-build", "");
    expect(prodBuild).toContain("needs.changes.outputs.tier == 'high' || needs.changes.outputs.code != 'false'");
    expect(prodBuild).toContain("SMOKE: ${{ github.event_name == 'pull_request' && needs.changes.result == 'success' && needs.changes.outputs.tier == 'low' && needs.changes.outputs.e2e == 'smoke' }}");
    expect(prodBuild).toMatch(/if \[ "\$SMOKE" = "true" \] && \[ -n "\$SPECS" \]; then[\s\S]*npx playwright test --project=phone \$SPECS\n\s+else\n\s+npx playwright test --project=phone\n/);
  });

  it("perf ignores stylesheets and images under the source paths it watches", () => {
    const perf = read("perf.yml");
    const paths = perf.slice(perf.indexOf("    paths:\n"), perf.indexOf("  schedule:")).split("\n").map((line) => line.trim().replace(/^- "|"$/g, ""));
    for (const negation of ["!**/*.css", "!**/*.ico", "!**/*.png", "!**/*.svg"]) expect(paths.indexOf(negation), negation).toBeGreaterThan(paths.indexOf("src/app/**"));
  });

  it("perf starts for public/ (the service worker and images too), the fixtures and tsconfig.json: they come after the negations, so no negation drops them", () => {
    const perf = read("perf.yml");
    const paths = perf.slice(perf.indexOf("    paths:\n"), perf.indexOf("  schedule:")).split("\n").map((line) => line.trim().replace(/^- "|"$/g, ""));
    const lastNegation = Math.max(...paths.map((p, i) => (p.startsWith("!") ? i : -1)));
    for (const path of ["public/**", "src/fixtures/**", "tsconfig.json"]) expect(paths.indexOf(path), path).toBeGreaterThan(lastNegation);
  });
});

describe("the bundle budget blocks merges", () => {
  const text = read("ci.yml");
  const prodBuild = text.slice(text.indexOf("\n  prod-build:\n"));
  const step = prodBuild.slice(prodBuild.indexOf("- name: First load JavaScript per route stays inside its budget"));
  const body = step.slice(0, step.indexOf("\n      - ", 1));

  it("runs in prod-build, a required check with no workflow path filter, whenever the build ran", () => {
    expect(read("../../tools/merge-gate-config.json")).toContain('"prod-build"');
    expect(text).not.toMatch(/^ {4}paths:/m);
    expect(body).toContain("if: ${{ !cancelled() && steps.build.outcome == 'success' }}");
    expect(body).toContain("npx tsx scripts/bundle-budget.ts");
  });

  it("fails the job on an overage: no continue-on-error, and the script's exit status is kept", () => {
    expect(body).not.toContain("continue-on-error");
    expect(body).toMatch(/npx tsx scripts\/bundle-budget\.ts > bundle\.md \|\| status=\$\?/);
    expect(body).toMatch(/exit "\$status"/);
  });

  it("prod-build builds for every code change, client code included, in every tier above docs", () => {
    expect(prodBuild).toContain("RUN: ${{ github.event_name != 'pull_request' || needs.changes.result != 'success' || needs.changes.outputs.tier == 'high' || needs.changes.outputs.code != 'false' }}");
  });
});

describe("the hot-path timing budgets", () => {
  const perf = read("perf.yml");

  it("stay out of the required checks: perf is not required, and its timing step does not stop the job early", () => {
    expect(read("../../tools/merge-gate-config.json")).not.toMatch(/"requiredChecks": \[[^\]]*"(perf|measure)"/);
    const hot = perf.slice(perf.indexOf("- name: Hot paths and MCP get_trip"));
    expect(hot.slice(0, hot.indexOf("\n      - ", 1))).toContain("continue-on-error: true");
  });
});
