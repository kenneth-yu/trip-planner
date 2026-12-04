import { describe, expect, it } from "vitest";
import { agentState, gateNote, GATE_MARKER, packageIdOf, packageRows, parseCwds, parsePlan, parseProcesses, parseWorktrees, processesIn, prStage, readyToDeploy, summarizeChecks, summarizeVerdicts, toolOf } from "../../tools/dashboard-lib.mjs";

const NOW = Date.parse("2026-12-04T12:00:00Z");

describe("plan parsing", () => {
  it("reads wave packages from headings and later ones from bullets, once each", () => {
    const plan = ["### WP-38: the way around, with All trips", "text", "- **WP-33: schema.org reservations from an email (domain).** more", "### WP-38: repeated", "- **WP-36: transfer ownership.** x"].join("\n");
    expect(parsePlan(plan)).toEqual([
      { id: "WP-38", title: "the way around, with All trips", later: false },
      { id: "WP-33", title: "schema.org reservations from an email", later: true },
      { id: "WP-36", title: "transfer ownership", later: true },
    ]);
  });

  it("maps branches to packages", () => {
    expect(packageIdOf("wp/38-nav")).toBe("WP-38");
    expect(packageIdOf("wp/28b-day-view")).toBe("WP-28b");
    expect(packageIdOf("infra/dashboard")).toBeNull();
    expect(packageIdOf(null)).toBeNull();
  });
});

describe("local state", () => {
  it("reads worktrees from porcelain output", () => {
    const text = ["worktree /a", "HEAD 1111", "branch refs/heads/main", "", "worktree /a/.claude/worktrees/x", "HEAD 2222", "branch refs/heads/wp/39-ideas", "locked", ""].join("\n");
    expect(parseWorktrees(text)).toEqual([
      { path: "/a", head: "1111", branch: "main", locked: false },
      { path: "/a/.claude/worktrees/x", head: "2222", branch: "wp/39-ideas", locked: true },
    ]);
  });

  it("finds the dev tools running inside a worktree by their working directory", () => {
    const processes = parseProcesses(["PID", "  10  55.0  204800 node /m/node_modules/.bin/vitest run", "  11   1.0   1024 node /m/node_modules/.bin/next build", "  12   0.0   1024 /usr/bin/ssh-agent"].join("\n"));
    const cwds = parseCwds(["p10", "fcwd", "n/a/wt", "p11", "fcwd", "n/a/other", "p12", "n/a/wt/sub"].join("\n"));
    const inside = processesIn("/a/wt", processes, cwds);
    expect(inside.map((p: { pid: number }) => p.pid)).toEqual([10]);
    expect(toolOf(inside[0].command)).toBe("tests");
  });

  it("gives a process to the deepest worktree, since agent worktrees live inside the main checkout", () => {
    const processes = parseProcesses(["PID", "  20  90.0  4096 node /m/node_modules/.bin/eslint ."].join("\n"));
    const cwds = parseCwds(["p20", "n/m/.claude/worktrees/agent-1"].join("\n"));
    const all = ["/m", "/m/.claude/worktrees/agent-1"];
    expect(processesIn("/m", processes, cwds, all)).toEqual([]);
    expect(processesIn("/m/.claude/worktrees/agent-1", processes, cwds, all).map((p: { pid: number }) => p.pid)).toEqual([20]);
  });

  it("calls an agent working while a tool runs or a file changed in the last three minutes", () => {
    expect(agentState({ processes: ["tests"], lastChangeMs: null, nowMs: NOW, pr: null })).toBe("working");
    expect(agentState({ processes: [], lastChangeMs: NOW - 60_000, nowMs: NOW, pr: null })).toBe("working");
    expect(agentState({ processes: [], lastChangeMs: NOW - 10 * 60_000, nowMs: NOW, pr: { number: 1 } })).toBe("pr open");
    expect(agentState({ processes: [], lastChangeMs: null, nowMs: NOW, pr: null })).toBe("idle");
  });
});

describe("pull requests", () => {
  it("takes the newest run of each check, ignores Vercel, and fails on any failing check", () => {
    const checks = summarizeChecks([
      { name: "static", status: "COMPLETED", conclusion: "FAILURE", completedAt: "2026-12-04T10:00:00Z" },
      { name: "static", status: "COMPLETED", conclusion: "SUCCESS", completedAt: "2026-12-04T11:00:00Z" },
      { name: "test", status: "IN_PROGRESS", conclusion: "", startedAt: "2026-12-04T11:00:00Z" },
      { context: "Vercel", state: "FAILURE" },
      { name: "measure", status: "COMPLETED", conclusion: "SKIPPED" },
    ]);
    expect(checks.required.find((c: { name: string }) => c.name === "static")?.state).toBe("pass");
    expect(checks.required.find((c: { name: string }) => c.name === "test")?.state).toBe("running");
    expect(checks.failingOther).toEqual([]);
    expect(checks.overall).toBe("running");
  });

  it("marks a verdict fresh only when it names the head commit, and lists the reviewers the paths need", () => {
    const comments = [
      { body: "## QA review\n\nVerdict: approve at abc1234", createdAt: "2026-12-04T10:00:00Z" },
      { body: "## Product review\n\nVerdict: send back at 0000000", createdAt: "2026-12-04T10:00:00Z" },
    ];
    const verdicts = summarizeVerdicts(comments, "abc1234ffff", ["src/app/trips/[tripId]/nav.tsx"]);
    const qa = verdicts.find((v) => v.role === "qa");
    const product = verdicts.find((v) => v.role === "product");
    expect(qa).toMatchObject({ outcome: "positive", fresh: true, required: true });
    expect(product).toMatchObject({ outcome: "negative", fresh: false });
    expect(verdicts.find((v) => v.role === "ux")).toMatchObject({ outcome: "none", required: true });
  });

  it("gives a stage from draft, CI, labels and fresh verdicts", () => {
    const green = { required: [], failingOther: [], overall: "pass" };
    const approved = [{ role: "qa", required: true, fresh: true, outcome: "positive" }];
    expect(prStage({ isDraft: true, labels: [] }, green, approved)).toBe("building");
    expect(prStage({ isDraft: false, labels: [] }, { ...green, overall: "fail" }, approved)).toBe("ci failing");
    expect(prStage({ isDraft: false, labels: ["needs-owner"] }, green, approved)).toBe("coordinator merges");
    expect(prStage({ isDraft: false, labels: [] }, green, [{ ...approved[0], fresh: false }])).toBe("in review");
    expect(prStage({ isDraft: false, labels: [] }, green, approved)).toBe("ready to merge");
    expect(prStage({ isDraft: false, labels: [] }, green, [{ ...approved[0], outcome: "negative" }])).toBe("sent back");
  });

  it("reads what the merge gate says is missing", () => {
    const comments = [{ body: "other" }, { body: `${GATE_MARKER}\n## Merge gate\n\n- No QA review verdict on the pull request.\n- Required check \`test\` is not green.` }];
    expect(gateNote(comments)).toEqual(["No QA review verdict on the pull request.", "Required check test is not green."]);
    expect(gateNote([{ body: "nothing" }])).toBeNull();
  });
});

describe("packages and deploys", () => {
  it("follows a package from planned to building to its pull request to merged", () => {
    const plan = [
      { id: "WP-38", title: "nav", later: false },
      { id: "WP-39", title: "ideas", later: false },
      { id: "WP-40", title: "phone", later: false },
      { id: "WP-33", title: "email", later: true },
      { id: "WP-41", title: "inbox", later: false },
    ];
    const prsByBranch = new Map([["wp/39-ideas-actions", { number: 121, stage: "in review" }]]);
    const merged = [{ number: 119, title: "WP-38: nav", headRefName: "wp/38-nav", mergedAt: "2026-12-04T11:00:00Z" }];
    const rows = packageRows(plan, { prsByBranch, merged, branches: ["wp/41-inbox-actions", "wp/39-ideas-actions"] });
    expect(rows.map((r: { id: string; stage: string; pr: number | null }) => [r.id, r.stage, r.pr])).toEqual([
      ["WP-38", "merged", 119],
      ["WP-39", "in review", 121],
      ["WP-40", "planned", null],
      ["WP-33", "later", null],
      ["WP-41", "building", null],
    ]);
  });

  it("counts only app changes merged after the last production deploy", () => {
    const merged = [
      { number: 3, mergedAt: "2026-12-04T10:00:00Z", changesApp: true },
      { number: 2, mergedAt: "2026-12-03T10:00:00Z", changesApp: false },
      { number: 1, mergedAt: "2026-11-28T10:00:00Z", changesApp: true },
    ];
    expect(readyToDeploy(merged, "2026-11-29T00:00:00Z").map((m: { number: number }) => m.number)).toEqual([3]);
    expect(readyToDeploy(merged, null).map((m: { number: number }) => m.number)).toEqual([3, 1]);
  });
});
