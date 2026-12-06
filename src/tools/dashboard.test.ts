import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { agentState, gateNote, deployStatus, GATE_MARKER, DEPLOY_WAIT_MIN, isLocalHost, packageIdOf, packageRows, parseCwds, parsePlan, parseProcesses, parseWorktrees, processesIn, prStage, readyToDeploy, summarizeChecks, summarizeVerdicts, toolOf } from "../../tools/dashboard-lib.mjs";

const NOW = Date.parse("2026-12-04T12:00:00Z");
const OWNER = "kenneth-yu";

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
      { name: "postgres", status: "COMPLETED", conclusion: "FAILURE", completedAt: "2026-12-04T10:00:00Z" },
      { name: "postgres", status: "COMPLETED", conclusion: "SUCCESS", completedAt: "2026-12-04T11:00:00Z" },
      { name: "test", status: "IN_PROGRESS", conclusion: "", startedAt: "2026-12-04T11:00:00Z" },
      { context: "Vercel", state: "FAILURE" },
      { name: "measure", status: "COMPLETED", conclusion: "SKIPPED" },
    ]);
    expect(checks.required.find((c: { name: string }) => c.name === "postgres")?.state).toBe("pass");
    expect(checks.required.find((c: { name: string }) => c.name === "test")?.state).toBe("running");
    expect(checks.failingOther).toEqual([]);
    expect(checks.overall).toBe("running");
  });

  it("marks a verdict fresh only when it names the head commit, and lists the reviewers the paths need", () => {
    const comments = [
      { author: { login: OWNER }, body: "## QA review\n\nVerdict: approve at abc1234", createdAt: "2026-12-04T10:00:00Z" },
      { author: { login: OWNER }, body: "## Product review\n\nVerdict: send back at 0000000", createdAt: "2026-12-04T10:00:00Z" },
    ];
    const verdicts = summarizeVerdicts(comments, "abc1234ffff", ["src/app/trips/[tripId]/nav.tsx"], OWNER);
    const qa = verdicts.find((v) => v.role === "qa");
    const product = verdicts.find((v) => v.role === "product");
    expect(qa).toMatchObject({ outcome: "positive", fresh: true, required: true });
    expect(product).toMatchObject({ outcome: "negative", fresh: false });
    expect(verdicts.find((v) => v.role === "ux")).toMatchObject({ outcome: "none", required: true });
  });

  it("shows the verdict the merge gate counts: the latest by creation time, from the owner only", () => {
    const comments = [
      { author: { login: OWNER }, body: "## QA review\n\nVerdict: send back at abc1234", createdAt: "2026-12-04T11:00:00Z", updatedAt: "2026-12-04T11:00:00Z" },
      { author: { login: OWNER }, body: "## QA review\n\nVerdict: approve at abc1234", createdAt: "2026-12-04T10:00:00Z", updatedAt: "2026-12-04T12:00:00Z" },
      { author: { login: "someone-else" }, body: "## QA review\n\nVerdict: approve at abc1234", createdAt: "2026-12-04T13:00:00Z" },
      { author: { login: "someone-else" }, body: "## Security review\n\nVerdict: clear at abc1234", createdAt: "2026-12-04T13:00:00Z" },
    ];
    const verdicts = summarizeVerdicts(comments, "abc1234ffff", ["src/app/trips/[tripId]/nav.tsx"], OWNER);
    expect(verdicts.find((v) => v.role === "qa")).toMatchObject({ outcome: "negative", at: "2026-12-04T11:00:00Z" });
    expect(verdicts.find((v) => v.role === "security")).toBeUndefined();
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

  it("lists app changes merged to main that production does not have yet", () => {
    const merged = [
      { number: 4, mergeSha: "d", changesApp: true },
      { number: 3, mergeSha: "c", changesApp: false },
      { number: 2, mergeSha: "b", changesApp: true },
      { number: 1, mergeSha: "a", changesApp: true },
    ];
    const ahead = new Set(["c", "d"]);
    expect(readyToDeploy(merged, ahead).map((m: { number: number }) => m.number)).toEqual([4]);
    expect(readyToDeploy(merged, new Set()).length).toBe(0);
    expect(readyToDeploy(merged, null).map((m: { number: number }) => m.number)).toEqual([4, 2, 1]);
  });

  it("falls back to the production commit's date when the compare listing was cut short", () => {
    const merged = [
      { number: 3, mergeSha: "c", mergedAt: "2026-12-04T10:00:00Z", changesApp: true },
      { number: 2, mergeSha: "b", mergedAt: "2026-12-03T10:00:00Z", changesApp: true },
    ];
    expect(readyToDeploy(merged, null, "2026-12-03T12:00:00Z").map((m: { number: number }) => m.number)).toEqual([3]);
  });
});

describe("deploy status (deploy-on-merge waits 15 minutes)", () => {
  const started = (minAgo: number) => new Date(NOW - minAgo * 60000).toISOString();
  const waiting = (minAgo: number) => ({ status: "in_progress", conclusion: "", createdAt: started(minAgo) });
  const done = { status: "completed", conclusion: "success", createdAt: started(120) };

  it("shows the minutes left in the wait, rounded up, when app changes are pending", () => {
    expect(deployStatus({ needed: true, onMergeRuns: [waiting(4), done], manualRuns: [], nowMs: NOW })).toEqual({ state: "waiting", minutes: 11 });
    expect(deployStatus({ needed: true, onMergeRuns: [waiting(14.5)], manualRuns: [], nowMs: NOW })).toEqual({ state: "waiting", minutes: 1 });
  });

  it("says deploying once the wait is over, and for a manual deploy-prod run", () => {
    expect(deployStatus({ needed: true, onMergeRuns: [waiting(16)], manualRuns: [], nowMs: NOW }).state).toBe("deploying");
    expect(deployStatus({ needed: false, onMergeRuns: [], manualRuns: [waiting(1)], nowMs: NOW }).state).toBe("deploying");
  });

  it("does not promise a deploy when the waiting run will find no app change", () => {
    expect(deployStatus({ needed: false, onMergeRuns: [waiting(2)], manualRuns: [], nowMs: NOW }).state).toBe("current");
  });

  it("flags app changes that no run is waiting to deploy", () => {
    expect(deployStatus({ needed: true, onMergeRuns: [done], manualRuns: [], nowMs: NOW }).state).toBe("pending");
  });
});

describe("deploy wait and local host", () => {
  it("the dashboard's wait matches the age deploy-on-merge requires before it deploys", () => {
    const workflow = readFileSync(path.join(process.cwd(), ".github", "workflows", "deploy-on-merge.yml"), "utf8");
    expect(workflow).toContain(`-lt ${(DEPLOY_WAIT_MIN - 1) * 60} ]`);
  });

  it("answers only requests addressed to this machine on its own port, so a rebound DNS name cannot read the state", () => {
    expect(isLocalHost("localhost:8790", 8790)).toBe(true);
    expect(isLocalHost("127.0.0.1:8790", 8790)).toBe(true);
    expect(isLocalHost("[::1]:8790", 8790)).toBe(true);
    expect(isLocalHost("evil.example:8790", 8790)).toBe(false);
    expect(isLocalHost("localhost.evil.example:8790", 8790)).toBe(false);
    expect(isLocalHost("localhost", 8790)).toBe(false);
    expect(isLocalHost(undefined, 8790)).toBe(false);
  });
});
