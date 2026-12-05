import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { DEFAULT_TOKEN, GATE_TOKEN, makeHarness, type Route } from "./fake-gh";

const REPO = "kenneth-yu/trip-planner";
const REPO_BASE = `repos/${REPO}`;
const tool = path.join(process.cwd(), "tools", "merge-gate.mjs");
const lines = (items: unknown[]) => items.map((item) => JSON.stringify(item)).join("\n") + (items.length > 0 ? "\n" : "");
const headOf = (number: number) => String(number).repeat(40).slice(0, 40).replace(/./g, (_c, i) => "abcdef"[(i + number) % 6]);
const actions = { GATE_OWNER: "kenneth-yu", GITHUB_ACTIONS: "true", GH_TOKEN: DEFAULT_TOKEN, GATE_TOKEN };
const REQUIRED = ["static", "test", "postgres", "prod-build", "gitleaks"];

interface Options {
  number: number;
  files?: string[];
  body?: string;
  behindBy?: number | null;
  checkRunsTotal?: number;
  comments?: unknown[];
  mergeFails?: boolean;
  mergeFailMessage?: string;
  headRef?: string;
  deleteFails?: boolean;
  head?: string;
  commitList?: Array<{ sha: string; parents: string[] }>;
  failingCheck?: boolean;
  runningCheck?: boolean;
}

function routesFor(options: Options): Route[] {
  const { number } = options;
  const head = options.head ?? headOf(number);
  const files = options.files ?? ["docs/UX.md"];
  const checks = REQUIRED.map((name, index) => ({
    id: index + 1,
    name,
    status: name === "test" && options.runningCheck ? "in_progress" : "completed",
    conclusion: name === "test" && options.runningCheck ? null : name === "test" && options.failingCheck ? "failure" : "success",
    started_at: "2026-11-27T10:00:00Z",
    app: { slug: "github-actions" },
  }));
  const base = `repos/${REPO}`;
  const pr = {
    state: "open",
    base: { ref: "main" },
    head: { sha: head, ref: options.headRef ?? `wp/${number}`, repo: { full_name: REPO } },
    draft: false,
    changed_files: files.length,
    commits: options.commitList?.length ?? 1,
    labels: [],
    body: options.body ?? "",
    merge_commit_sha: "c".repeat(40),
  };
  return [
    { match: `-X POST ${base}/issues/${number}/comments`, out: "{}" },
    { match: `-X PATCH ${base}/issues/comments`, out: "{}" },
    { match: `-X PUT ${base}/pulls/${number}/update-branch`, out: "{}" },
    { match: `-X POST ${base}/issues/${number}/labels`, out: "[]" },
    { match: `-X PUT ${base}/pulls/${number}/merge`, ...(options.mergeFails ? { fail: "gh: refused (HTTP 405)", failBody: JSON.stringify({ message: options.mergeFailMessage ?? 'Required status check "test" is expected.', status: "405" }) } : { out: "{}" }) },
    { match: `-X DELETE ${base}/git/refs/heads/`, ...(options.deleteFails ? { fail: "gh: Reference does not exist (HTTP 422)" } : { out: "" }) },
    { match: "workflow run", out: "" },
    { match: `${base}/pulls?base=`, out: "" },
    { match: `${base}/commits/${head}/check-runs?per_page=100`, out: lines([{ total: options.checkRunsTotal ?? checks.length, runs: checks }]) },
    { match: `${base}/compare/main...${head}`, out: JSON.stringify(options.behindBy === null ? {} : { behind_by: options.behindBy ?? 0, status: "ahead" }) },
    { match: `${base}/pulls/${number}/files`, out: lines(files.map((filename) => ({ filename }))) },
    { match: `${base}/issues/${number}/comments`, out: lines(options.comments ?? []) },
    { match: `${base}/pulls/${number}/commits`, out: lines((options.commitList ?? [{ sha: head, parents: ["d".repeat(40)] }]).map((c) => ({ sha: c.sha, parents: c.parents.map((sha) => ({ sha })) }))) },
    { match: `${base}/pulls/${number} `, out: JSON.stringify(pr) },
    { match: `${base}/pulls/${number}`, out: JSON.stringify(pr) },
  ];
}

const budget = (remaining: number) => ({ match: "api rate_limit", out: JSON.stringify({ resources: { core: { limit: 1000, remaining, reset: 1795900000 } } }) });

const listed = (...numbers: number[]) => numbers.map((n) => `${JSON.stringify({ number: n, labels: [] })}\n`).join("");

function sweep(numbers: number[], perPull: Options[], listing = numbers) {
  const harness = makeHarness({ pullRefs: numbers });
  harness.setRoutes([budget(900), { match: "pulls?state=open", out: listed(...listing) }, ...perPull.flatMap(routesFor)]);
  const result = harness.run(process.execPath, [tool, "--sweep"], actions);
  return { result, calls: harness.calls() };
}

const verdict = (word: string, name: string, head: string) => ({ user: { login: "kenneth-yu", type: "User" }, updated_at: "2026-11-27T10:05:00Z", body: `## ${name} review\n\nVerdict: ${word} at ${head}` });

describe("merge-gate.mjs against a fake GitHub", () => {
  it("merges a passing pull request with its head sha pinned, then starts the release and main workflows", () => {
    const { result, calls } = sweep([7], [{ number: 7 }]);
    expect(result.status).toBe(0);
    expect(calls.find((c) => c.includes("/pulls/7/merge"))).toBe(`api -X PUT repos/${REPO}/pulls/7/merge -f merge_method=merge -f sha=${headOf(7)} [gate]`);
    expect(calls).toContain(`api -X DELETE repos/${REPO}/git/refs/heads/wp/7 [gate]`);
    expect(calls.filter((c) => c.endsWith(" [gate]"))).toEqual([
      `api -X PUT repos/${REPO}/pulls/7/merge -f merge_method=merge -f sha=${headOf(7)} [gate]`,
      `api -X DELETE repos/${REPO}/git/refs/heads/wp/7 [gate]`,
    ]);
    expect(calls.some((c) => c.startsWith("workflow run"))).toBe(false);
  });

  it("writes the validated Semver level into the merge commit for a pull request that changes the app", () => {
    const head = headOf(7);
    const comments = [verdict("approve", "QA", head), verdict("clear", "Security", head), verdict("approve", "Product", head)];
    const { calls } = sweep([7], [{ number: 7, files: ["src/server/services/a.ts"], body: "Notes\n\nSemver: minor\n", comments }]);
    expect(calls.find((c) => c.includes("/pulls/7/merge"))).toBe(`api -X PUT repos/${REPO}/pulls/7/merge -f merge_method=merge -f sha=${head} -f commit_message=Semver: minor [gate]`);
  });

  it("does not merge, and says why, when a pull request that changes the app has no Semver line", () => {
    const head = headOf(7);
    const comments = [verdict("approve", "QA", head), verdict("clear", "Security", head), verdict("approve", "Product", head)];
    const { calls } = sweep([7], [{ number: 7, files: ["src/server/services/a.ts"], body: "no version", comments }]);
    expect(calls.some((c) => c.includes("/merge -f merge_method"))).toBe(false);
    expect(calls.some((c) => c.includes(`-X POST repos/${REPO}/issues/7/comments`) && c.includes("Semver"))).toBe(true);
  });

  it("updates a passing branch that is behind main with the gate token, and merges nothing", () => {
    const { result, calls } = sweep([7], [{ number: 7, behindBy: 2 }]);
    expect(result.status).toBe(0);
    expect(calls).toContain(`api -X PUT repos/${REPO}/pulls/7/update-branch -f expected_head_sha=${headOf(7)} [gate]`);
    expect(calls.some((c) => c.startsWith("workflow run"))).toBe(false);
    expect(calls.some((c) => c.includes("/pulls/7/merge"))).toBe(false);
  });

  it("uses the gate token only to update a branch and to merge, never for reading, comments or labels", () => {
    const { calls } = sweep([7, 8], [{ number: 7, behindBy: 1 }, { number: 8, checkRunsTotal: 40 }]);
    const asGate = calls.filter((c) => c.endsWith(" [gate]"));
    expect(asGate).toHaveLength(1);
    expect(asGate[0]).toContain("update-branch");
  });

  it.each([
    ["update the branch", { behindBy: 1 }],
    ["merge", {}],
  ])("fails closed with a clear comment, and does not fall back to the workflow token, when GATE_TOKEN is missing and the gate must %s", (_name, options) => {
    const harness = makeHarness({ pullRefs: [7] });
    harness.setRoutes([{ match: "pulls?state=open", out: listed(7) }, ...routesFor({ number: 7, ...options })]);
    const result = harness.run(process.execPath, [tool, "--sweep"], { ...actions, GATE_TOKEN: "" });
    expect(result.status).toBe(1);
    const calls = harness.calls();
    expect(calls.some((c) => c.includes("update-branch") || c.includes("/pulls/7/merge") || c.startsWith("workflow run"))).toBe(false);
    expect(calls.some((c) => c.includes(`-X POST repos/${REPO}/issues/7/comments`) && c.includes("GATE_TOKEN secret is not set") && c.includes("does not fall back"))).toBe(true);
  });

  it("stops a sweep at the first missing token, without looking at the second pull request", () => {
    const harness = makeHarness({ pullRefs: [7, 8] });
    harness.setRoutes([{ match: "pulls?state=open", out: listed(7, 8) }, ...routesFor({ number: 7 }), ...routesFor({ number: 8 })]);
    const result = harness.run(process.execPath, [tool, "--sweep"], { ...actions, GATE_TOKEN: "" });
    expect(result.status).toBe(1);
    const calls = harness.calls();
    expect(calls.filter((c) => c.includes(`-X POST repos/${REPO}/issues/7/comments`) && c.includes("GATE_TOKEN secret is not set"))).toHaveLength(1);
    expect(calls.some((c) => c.includes("-X") && /\/(issues|pulls)\/8\//.test(c))).toBe(false);
  });

  it("exits 1 for a single pull request when GATE_TOKEN is missing", () => {
    const harness = makeHarness({ pullRefs: [7] });
    harness.setRoutes(routesFor({ number: 7 }));
    const result = harness.run(process.execPath, [tool, "7"], { ...actions, GATE_TOKEN: "" });
    expect(result.status).toBe(1);
    expect(harness.calls().some((c) => c.includes("/pulls/7/merge") || c.includes("update-branch"))).toBe(false);
  });

  describe("spending as little of GitHub's API budget as it can", () => {
    it("reads a pull request with six calls, and says how many each one took and what is left of the budget", () => {
      const { result, calls } = sweep([7], [{ number: 7 }]);
      const reads = calls.filter((c) => c.startsWith("api") && !c.includes("-X") && !c.includes("pulls?state=open") && !c.includes("pulls?base=") && !c.includes("rate_limit"));
      expect(reads).toHaveLength(6);
      expect(result.stdout).toContain("#7: 6 API calls");
      expect(result.stdout).toContain("#7: 3 API calls to merge");
      expect(result.stdout).toContain("Rate budget: 900 of 1000 calls left, resets at 2026-");
      expect(result.stdout).toContain("This run made 10.");
    });

    it("asks for whole pages", () => {
      const { calls } = sweep([7], [{ number: 7 }]);
      for (const part of ["/files", "/comments", "/commits", "/check-runs"]) expect(calls.filter((c) => c.includes(part) && !c.includes("-X")).every((c) => c.includes("per_page=100"))).toBe(true);
    });

    it("reads the comments of a blocked pull request once, and writes its own comment from that read", () => {
      const { calls } = sweep([7], [{ number: 7, files: ["src/server/services/a.ts"], body: "no version" }]);
      expect(calls.filter((c) => c.includes("/issues/7/comments") && !c.includes("-X"))).toHaveLength(1);
      expect(calls.filter((c) => c.includes(`-X POST repos/${REPO}/issues/7/comments`) || c.includes("-X PATCH"))).toHaveLength(1);
    });

    it("skips a pull request that carries a hold label, without reading it", () => {
      const harness = makeHarness({ pullRefs: [7, 8] });
      harness.setRoutes([budget(900), { match: "pulls?state=open", out: `${JSON.stringify({ number: 7, labels: ["needs-owner"] })}\n${JSON.stringify({ number: 8, labels: [] })}\n` }, ...routesFor({ number: 7 }), ...routesFor({ number: 8 })]);
      const result = harness.run(process.execPath, [tool, "--sweep"], actions);
      expect(result.stdout).toContain("#7: skipped, it carries the needs-owner label");
      expect(harness.calls().some((c) => c.includes("/pulls/7") || c.includes("issues/7"))).toBe(false);
      expect(harness.calls().some((c) => c.includes("/pulls/8/merge"))).toBe(true);
    });

    it("does nothing, and says so as a warning, when too little of the budget is left", () => {
      const harness = makeHarness({ pullRefs: [7] });
      harness.setRoutes([budget(40), { match: "pulls?state=open", out: listed(7) }, ...routesFor({ number: 7 })]);
      const result = harness.run(process.execPath, [tool, "--sweep"], actions);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("::warning::Merge gate skipped: 40 API calls left");
      expect(harness.calls().some((c) => c.includes("/pulls/7"))).toBe(false);
    });

    it("stops the run, with no further writes, when the limit is hit on a comment write", () => {
      const limited = routesFor({ number: 7, files: ["src/server/services/a.ts"], body: "no version" }).map((route) => (route.match === `-X POST ${REPO_BASE}/issues/7/comments` ? { match: route.match, fail: "gh: API rate limit exceeded for installation. (HTTP 403)" } : route));
      const harness = makeHarness({ pullRefs: [7, 8] });
      harness.setRoutes([budget(900), { match: "pulls?state=open", out: listed(7, 8) }, ...limited, ...routesFor({ number: 8 })]);
      const result = harness.run(process.execPath, [tool, "--sweep"], actions);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain("GitHub's API rate limit is used up");
      const calls = harness.calls();
      expect(calls.filter((c) => c.includes("-X POST") && c.includes("/comments"))).toHaveLength(1);
      expect(calls.some((c) => c.includes("/pulls/8"))).toBe(false);
    });

    it("stops the run when the limit is hit while refusing a merge, while deleting the merged branch, or while saying the token is missing", () => {
      const limit = "gh: API rate limit exceeded for installation. (HTTP 403)";
      const cases: Array<[string, Options, string, Record<string, string>]> = [
        ["a refused merge's comment", { number: 7, mergeFails: true }, `-X POST ${REPO_BASE}/issues/7/comments`, {}],
        ["the branch delete", { number: 7 }, `-X DELETE ${REPO_BASE}/git/refs/heads/`, {}],
        ["the missing token comment", { number: 7 }, `-X POST ${REPO_BASE}/issues/7/comments`, { GATE_TOKEN: "" }],
      ];
      for (const [, options, failing, env] of cases) {
        const routes = routesFor(options).map((route) => (route.match === failing ? { match: route.match, fail: limit } : route));
        const harness = makeHarness({ pullRefs: [7, 8] });
        harness.setRoutes([budget(900), { match: "pulls?state=open", out: listed(7, 8) }, ...routes, ...routesFor({ number: 8 })]);
        const result = harness.run(process.execPath, [tool, "--sweep"], { ...actions, ...env });
        expect(result.status).toBe(1);
        expect(result.stderr).toContain("GitHub's API rate limit is used up");
        expect(harness.calls().some((c) => c.includes("-X") && /\/(issues|pulls)\/8\//.test(c))).toBe(false);
      }
    });

    it("stops at the first rate limit answer: no merge, no comment on any pull request, and a failed run", () => {
      const limited = routesFor({ number: 7 }).map((route) => (route.match === `${REPO_BASE}/pulls/7 ` || route.match === `${REPO_BASE}/pulls/7` ? { match: route.match, fail: "gh: API rate limit exceeded for installation. (HTTP 403)" } : route));
      const harness = makeHarness({ pullRefs: [7, 8] });
      harness.setRoutes([budget(900), { match: "pulls?state=open", out: listed(7, 8) }, ...limited, ...routesFor({ number: 8 })]);
      const result = harness.run(process.execPath, [tool, "--sweep"], actions);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain("GitHub's API rate limit is used up");
      const calls = harness.calls();
      expect(calls.some((c) => c.includes("-X POST") || c.includes("-X PUT") || c.includes("-X PATCH") || c.includes("/pulls/8"))).toBe(false);
    });
  });

  describe("pull requests stacked on the branch that merges", () => {
    const stackedList = (branch: string, numbers: number[]): Route => ({ match: `${REPO_BASE}/pulls?base=${encodeURIComponent(branch)}&state=open`, out: numbers.map((n) => `${n}\n`).join("") });

    it("moves a pull request stacked on the branch onto main, and only then deletes the branch", () => {
      const harness = makeHarness({ pullRefs: [7] });
      harness.setRoutes([budget(900), { match: "pulls?state=open", out: listed(7) }, stackedList("wp/7", [12]), { match: `-X PATCH ${REPO_BASE}/pulls/12`, out: "{}" }, ...routesFor({ number: 7 })]);
      const result = harness.run(process.execPath, [tool, "--sweep"], actions);
      const calls = harness.calls();
      const moved = calls.findIndex((c) => c.startsWith(`api -X PATCH repos/${REPO}/pulls/12 -f base=main`));
      const deleted = calls.findIndex((c) => c.includes("-X DELETE") && c.includes("heads/wp/7"));
      expect(moved).toBeGreaterThan(-1);
      expect(deleted).toBeGreaterThan(moved);
      expect(calls[moved]).toBe(`api -X PATCH repos/${REPO}/pulls/12 -f base=main`);
      expect(calls.filter((c) => c.endsWith(" [gate]")).map((c) => c.split(" ")[3])).toEqual([`repos/${REPO}/pulls/7/merge`, `repos/${REPO}/git/refs/heads/wp/7`]);
      expect(result.stdout).toContain("#12: moved onto main, because the branch it was stacked on merged");
    });

    it("moves every stacked pull request, and deletes the branch as before when none is stacked", () => {
      const many = makeHarness({ pullRefs: [7] });
      many.setRoutes([budget(900), { match: "pulls?state=open", out: listed(7) }, stackedList("wp/7", [12, 13]), { match: `-X PATCH ${REPO_BASE}/pulls/`, out: "{}" }, ...routesFor({ number: 7 })]);
      many.run(process.execPath, [tool, "--sweep"], actions);
      expect(many.calls().filter((c) => c.includes("-X PATCH") && c.includes("base=main"))).toHaveLength(2);
      const { calls } = sweep([7], [{ number: 7 }]);
      expect(calls.some((c) => c.includes("-X PATCH") && c.includes("base="))).toBe(false);
      expect(calls).toContain(`api -X DELETE repos/${REPO}/git/refs/heads/wp/7 [gate]`);
    });

    it("keeps the branch, and says why in the gate comment, when a stacked pull request cannot be moved", () => {
      const harness = makeHarness({ pullRefs: [7] });
      harness.setRoutes([budget(900), { match: "pulls?state=open", out: listed(7) }, stackedList("wp/7", [12, 13]), { match: `-X PATCH ${REPO_BASE}/pulls/12`, fail: "gh: Validation Failed (HTTP 422)" }, { match: `-X PATCH ${REPO_BASE}/pulls/13`, out: "{}" }, ...routesFor({ number: 7 })]);
      const result = harness.run(process.execPath, [tool, "--sweep"], actions);
      const calls = harness.calls();
      expect(calls.some((c) => c.includes("-X DELETE"))).toBe(false);
      expect(result.stdout).toContain("#7: merged. The branch `wp/7` was kept: #12 could not be moved onto main.");
      expect(calls.some((c) => c.includes(`-X POST repos/${REPO}/issues/7/comments`) && c.includes("was kept: #12 could not be moved onto main"))).toBe(true);
      expect(calls.some((c) => c.includes("pulls/13") && c.includes("base=main"))).toBe(true);
    });

    it("keeps the branch when the stacked pull requests cannot even be listed", () => {
      const harness = makeHarness({ pullRefs: [7] });
      harness.setRoutes([budget(900), { match: "pulls?state=open", out: listed(7) }, { match: `${REPO_BASE}/pulls?base=`, fail: "gh: Bad gateway (HTTP 502)" }, ...routesFor({ number: 7 })]);
      const result = harness.run(process.execPath, [tool, "--sweep"], actions);
      expect(harness.calls().some((c) => c.includes("-X DELETE"))).toBe(false);
      expect(result.stdout).toContain("the pull requests stacked on it could not be listed");
    });

    it("does not look for stacked pull requests when the branch is not deleted at all", () => {
      const { calls } = sweep([7], [{ number: 7, headRef: "main" }]);
      expect(calls.some((c) => c.includes("pulls?base="))).toBe(false);
    });

    it("stops the run when the limit is hit while moving a stacked pull request", () => {
      const harness = makeHarness({ pullRefs: [7] });
      harness.setRoutes([budget(900), { match: "pulls?state=open", out: listed(7) }, stackedList("wp/7", [12]), { match: `-X PATCH ${REPO_BASE}/pulls/12`, fail: "gh: API rate limit exceeded for installation. (HTTP 403)" }, ...routesFor({ number: 7 })]);
      const result = harness.run(process.execPath, [tool, "--sweep"], actions);
      expect(result.status).toBe(1);
      expect(harness.calls().some((c) => c.includes("-X DELETE"))).toBe(false);
      expect(result.stderr.split("\n")).toContain("GitHub's API rate limit is used up (gh: API rate limit exceeded for installation. (HTTP 403)). The run stopped there; whatever was not done is tried again on the next run.");
    });

    it("stops the run when the limit is hit while listing the stacked pull requests, with nothing deleted", () => {
      const harness = makeHarness({ pullRefs: [7] });
      harness.setRoutes([budget(900), { match: "pulls?state=open", out: listed(7) }, { match: `${REPO_BASE}/pulls?base=`, fail: "gh: API rate limit exceeded for installation. (HTTP 403)" }, ...routesFor({ number: 7 })]);
      const result = harness.run(process.execPath, [tool, "--sweep"], actions);
      expect(result.status).toBe(1);
      expect(harness.calls().some((c) => c.includes("-X DELETE") || c.includes("-X PATCH"))).toBe(false);
      expect(result.stderr.split("\n")).toContain("GitHub's API rate limit is used up (gh: API rate limit exceeded for installation. (HTTP 403)). The run stopped there; whatever was not done is tried again on the next run.");
    });
  });

  it("takes the gate token out of the environment, so no gh call sees it", () => {
    const { calls } = sweep([7, 8], [{ number: 7, behindBy: 1 }, { number: 8 }]);
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.filter((c) => c.includes("[leak]"))).toEqual([]);
  });

  it("never prints either token, in its output or in what it posts", () => {
    const harness = makeHarness({ pullRefs: [7, 8] });
    harness.setRoutes([{ match: "pulls?state=open", out: listed(7, 8) }, ...routesFor({ number: 7, mergeFails: true }), ...routesFor({ number: 8, behindBy: 1 })]);
    const result = harness.run(process.execPath, [tool, "--sweep"], actions);
    const everything = `${result.stdout}${result.stderr}${harness.calls().join("\n")}`;
    expect(everything).not.toContain(GATE_TOKEN);
    expect(everything).not.toContain(DEFAULT_TOKEN);
  });

  describe("deleting the branch after a merge", () => {
    const deletes = (calls: string[]) => calls.filter((c) => c.includes("-X DELETE"));

    it("deletes an ordinary branch with each segment encoded", () => {
      const { calls } = sweep([7], [{ number: 7, headRef: "wp/20-google.import_x" }]);
      expect(deletes(calls)).toEqual([`api -X DELETE repos/${REPO}/git/refs/heads/wp/20-google.import_x [gate]`]);
    });

    it.each(["main#x", "wp/9#x", "wp/7%2F..", "wp/../main", "wp//x", "wp/x?y", "wp/x y", "wp/\u00e9"])("never deletes anything for the branch name %s", (headRef) => {
      const { calls, result } = sweep([7], [{ number: 7, headRef }]);
      expect(deletes(calls)).toEqual([]);
      expect(calls.some((c) => c.includes("/pulls/7/merge"))).toBe(true);
      expect(result.stdout).toContain("the branch was not deleted because");
    });

    it("never deletes main", () => {
      const { calls, result } = sweep([7], [{ number: 7, headRef: "main" }]);
      expect(deletes(calls)).toEqual([]);
      expect(result.stdout).toContain("it is the base branch");
    });

    it("still records the merge and starts the release when the delete fails", () => {
      const { calls, result } = sweep([7], [{ number: 7, deleteFails: true }]);
      expect(deletes(calls)).toHaveLength(1);
      expect(result.stdout).toContain("#7: merged, but the branch could not be deleted");
      expect(result.stdout).toContain("#7: merged\n");
      expect(calls.some((c) => c.includes("/pulls/7/merge"))).toBe(true);
      expect(calls.some((c) => c.includes("issues/7/comments") && c.includes("refused"))).toBe(false);
    });
  });

  it("reports a head sha that changed under it (409) without a retry, and goes on", () => {
    const { calls } = sweep([7, 8], [{ number: 7, mergeFails: true, mergeFailMessage: "Head branch was modified. Review and try the merge again." }, { number: 8 }]);
    expect(calls.filter((c) => c.includes("/pulls/7/merge"))).toHaveLength(1);
    expect(calls.some((c) => c.includes("issues/7/comments") && c.includes("`Head branch was modified. Review and try the merge again.`"))).toBe(true);
    expect(calls.some((c) => c.includes("/pulls/8/merge"))).toBe(true);
  });

  it("puts GitHub's refusal text in a code span with backticks and line breaks removed, so links and mentions cannot render", () => {
    const evil = "[click](https://evil.example) @someone `x`\nline two";
    const { calls } = sweep([7], [{ number: 7, mergeFails: true, mergeFailMessage: evil }]);
    const comment = calls.find((c) => c.includes("issues/7/comments") && c.includes("refused to merge")) ?? "";
    expect(comment).toContain("`[click](https://evil.example) @someone x line two`");
    expect(comment).not.toMatch(/``/);
  });

  it("goes on to the next pull request when a merge is refused, and comments on the one that failed", () => {
    const { calls } = sweep([7, 8], [{ number: 7, mergeFails: true }, { number: 8 }]);
    expect(calls.some((c) => c.includes("/pulls/7/merge"))).toBe(true);
    expect(calls.some((c) => c.includes(`-X POST repos/${REPO}/issues/7/comments`) && c.includes("refused to merge: `Required status check \"test\" is expected.`"))).toBe(true);
    expect(calls.some((c) => c.includes("/pulls/8/merge"))).toBe(true);
  });

  it("labels a pull request that touches workflow files needs-owner, comments, and never updates or merges it", () => {
    for (const behindBy of [0, 2]) {
      const { calls } = sweep([7], [{ number: 7, files: [".github/workflows/ci.yml"], behindBy }]);
      expect(calls.some((c) => c.includes("update-branch") || c.includes("/pulls/7/merge"))).toBe(false);
      expect(calls.some((c) => c.includes(`-X POST repos/${REPO}/issues/7/labels`) && c.includes("labels[]=needs-owner"))).toBe(true);
      expect(calls.some((c) => c.includes(`-X POST repos/${REPO}/issues/7/comments`) && c.includes("touches workflow files: needs the owner to merge"))).toBe(true);
    }
  });

  it("treats GitHub's refusal over workflow permissions as needs-owner, once, without a retry", () => {
    const { calls } = sweep([7], [{ number: 7, mergeFails: true, mergeFailMessage: "refusing to allow a Personal Access Token to create or update workflow `.github/workflows/ci.yml` without `workflow` scope" }]);
    expect(calls.filter((c) => c.includes("/pulls/7/merge"))).toHaveLength(1);
    expect(calls.some((c) => c.includes(`-X POST repos/${REPO}/issues/7/labels`) && c.includes("labels[]=needs-owner"))).toBe(true);
    expect(calls.some((c) => c.includes(`-X POST repos/${REPO}/issues/7/comments`) && c.includes("touches workflow files: needs the owner to merge") && !c.includes("Someone needs to look at it"))).toBe(true);
  });

  it("treats a workflow-scope refusal on update-branch as needs-owner, once, without a retry", () => {
    const message = "refusing to allow a Personal Access Token to create or update workflow `.github/workflows/ci.yml` without `workflow` scope";
    const refusing = routesFor({ number: 7, behindBy: 1 }).map((route) => (route.match.includes("update-branch") ? { match: route.match, fail: "gh: refused (HTTP 422)", failBody: JSON.stringify({ message }) } : route));
    const harness = makeHarness({ pullRefs: [7] });
    harness.setRoutes([{ match: "pulls?state=open", out: listed(7) }, ...refusing]);
    const result = harness.run(process.execPath, [tool, "--sweep"], actions);
    const calls = harness.calls();
    expect(result.status).toBe(0);
    expect(calls.filter((c) => c.includes("update-branch"))).toHaveLength(1);
    expect(calls.some((c) => c.includes(`-X POST repos/${REPO}/issues/7/labels`) && c.includes("labels[]=needs-owner"))).toBe(true);
    expect(calls.some((c) => c.includes(`-X POST repos/${REPO}/issues/7/comments`) && c.includes("touches workflow files: needs the owner to merge") && !c.includes("Someone needs to look at it"))).toBe(true);
  });

  it("still applies the needs-owner label when the comment cannot be written", () => {
    const message = "refusing to allow a Personal Access Token to create or update workflow `.github/workflows/ci.yml` without `workflow` scope";
    const routes = routesFor({ number: 7, mergeFails: true, mergeFailMessage: message }).map((route) => (route.match.startsWith("-X POST") && route.match.includes("issues/7/comments") ? { match: route.match, fail: "gh: forbidden (HTTP 403)" } : route));
    const harness = makeHarness({ pullRefs: [7] });
    harness.setRoutes([{ match: "pulls?state=open", out: listed(7) }, ...routes]);
    harness.run(process.execPath, [tool, "--sweep"], actions);
    const calls = harness.calls();
    expect(calls.some((c) => c.includes(`-X POST repos/${REPO}/issues/7/labels`) && c.includes("labels[]=needs-owner"))).toBe(true);
  });

  it("does not try a pull request again once it carries the needs-owner label", () => {
    const harness = makeHarness({ pullRefs: [7] });
    const routes = routesFor({ number: 7 }).map((route) => (route.match === `${REPO_BASE}/pulls/7 ` || route.match === `${REPO_BASE}/pulls/7` ? { match: route.match, out: route.out?.replace('"labels":[]', '"labels":[{"name":"needs-owner"}]') } : route));
    harness.setRoutes([{ match: "pulls?state=open", out: listed(7) }, ...routes]);
    harness.run(process.execPath, [tool, "--sweep"], actions);
    expect(harness.calls().some((c) => c.includes("/pulls/7/merge") || c.includes("update-branch"))).toBe(false);
  });

  it("goes on to the next pull request when update-branch is refused", () => {
    const failing = routesFor({ number: 7, behindBy: 1 }).map((route) => (route.match.includes("update-branch") ? { match: route.match, fail: "422 Unprocessable" } : route));
    const harness = makeHarness({ pullRefs: [7, 8] });
    harness.setRoutes([{ match: "pulls?state=open", out: listed(7, 8) }, ...failing, ...routesFor({ number: 8 })]);
    harness.run(process.execPath, [tool, "--sweep"], actions);
    const calls = harness.calls();
    expect(calls.some((c) => c.includes("issues/7/comments") && c.includes("update the branch"))).toBe(true);
    expect(calls.some((c) => c.includes("/pulls/8/merge"))).toBe(true);
  });

  it.each([
    ["the check runs are cut short", { checkRunsTotal: 40 }],
    ["the compare result has no behind_by", { behindBy: null }],
  ])("merges nothing when %s, and says so in its comment", (_name, damage) => {
    const { calls } = sweep([7], [{ number: 7, ...damage }]);
    expect(calls.some((c) => c.includes("/merge -f merge_method") || c.includes("update-branch"))).toBe(false);
    expect(calls.some((c) => c.includes(`-X POST repos/${REPO}/issues/7/comments`) && c.includes("could not read everything"))).toBe(true);
  });

  it("merges nothing when the open pull requests cannot be listed", () => {
    const harness = makeHarness();
    harness.setRoutes([{ match: "pulls?state=open", fail: "HTTP 502" }]);
    const result = harness.run(process.execPath, [tool, "--sweep"], actions);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("could not be listed");
    expect(harness.calls().some((c) => c.includes("/merge -f merge_method"))).toBe(false);
  });

  it("finds its own comment by author and marker, and edits it in place", () => {
    const harness = makeHarness({ pullRefs: [7] });
    const mine = [
      { id: 11, body: "<!-- merge-gate -->\nforged by someone", user: { login: "someone-else", type: "User" }, updated_at: "2026-11-27T10:00:00Z" },
      { id: 12, body: "<!-- merge-gate -->\nold text", user: { login: "github-actions[bot]", type: "Bot" }, updated_at: "2026-11-27T10:00:00Z" },
    ];
    const routes = routesFor({ number: 7, checkRunsTotal: 40, comments: mine });
    harness.setRoutes([{ match: "pulls?state=open", out: listed(7) }, ...routes]);
    harness.run(process.execPath, [tool, "--sweep"], actions);
    const calls = harness.calls();
    expect(calls.some((c) => c.startsWith(`api -X PATCH repos/${REPO}/issues/comments/12`))).toBe(true);
    expect(calls.some((c) => c.includes("issues/comments/11"))).toBe(false);
  });
});

const OWNER = { login: "kenneth-yu", type: "User" };
const noRuns: Route = { match: `${REPO_BASE}/commits/`, out: lines([{ total: 0, runs: [] }]) };
const verdictComment = (id: number, reviewer: string, word: string, sha: string) => ({ id, body: `## ${reviewer} review\n\nVerdict: ${word} at ${sha}\n`, user: OWNER, updated_at: "2026-11-27T10:05:00Z" });

describe("updating approved pull requests that are behind main, one at a time", () => {
  const approved = (number: number, extra: Partial<Options> = {}): Options => ({ number, behindBy: 2, ...extra });

  it("merges the first one that is green and up to date, then updates only the next one in line, in the same run", () => {
    const harness = makeHarness({ pullRefs: [7, 8, 9, 10, 11] });
    harness.setRoutes([
      budget(900),
      { match: "pulls?state=open", out: listed(7, 8, 9, 10, 11) },
      ...routesFor(approved(7, { behindBy: 0 })),
      ...routesFor(approved(8)),
      ...routesFor(approved(9, { failingCheck: true })),
      ...routesFor(approved(10, { runningCheck: true })),
      ...routesFor(approved(11, { behindBy: 0 })),
    ]);
    const result = harness.run(process.execPath, [tool, "--sweep"], actions);
    const calls = harness.calls();
    expect(result.status).toBe(0);
    expect(calls.filter((c) => c.includes("/merge -f merge_method"))).toHaveLength(1);
    expect(calls.some((c) => c.includes("/pulls/7/merge"))).toBe(true);
    expect(calls.some((c) => c.includes("/pulls/11/merge"))).toBe(false);
    expect(calls.filter((c) => c.includes("/update-branch")).map((c) => c.match(/pulls\/(\d+)\//)?.[1])).toEqual(["10"]);
    const merged = calls.findIndex((c) => c.includes("/pulls/7/merge"));
    expect(calls.findIndex((c) => c.includes("/pulls/10/update-branch"))).toBeGreaterThan(merged);
    expect(result.stdout).toContain("Updating #10 first; #8, #9 wait for it, because the gate updates one pull request at a time.");
  });

  it("updates nothing while an approved pull request's checks are running, when nothing merged", () => {
    const harness = makeHarness({ pullRefs: [8, 10] });
    harness.setRoutes([budget(900), { match: "pulls?state=open", out: listed(8, 10) }, ...routesFor(approved(8)), ...routesFor(approved(10, { behindBy: 0, runningCheck: true }))]);
    const result = harness.run(process.execPath, [tool, "--sweep"], actions);
    expect(result.status).toBe(0);
    expect(harness.calls().some((c) => c.includes("update-branch"))).toBe(false);
    expect(result.stdout).toContain("Updating nothing: the checks of #10 are running, and the gate updates one pull request at a time.");
  });

  it("updates a green behind pull request before one whose checks failed, whatever their numbers", () => {
    const harness = makeHarness({ pullRefs: [8, 9] });
    harness.setRoutes([budget(900), { match: "pulls?state=open", out: listed(8, 9) }, ...routesFor(approved(8, { failingCheck: true })), ...routesFor(approved(9))]);
    harness.run(process.execPath, [tool, "--sweep"], actions);
    expect(harness.calls().filter((c) => c.includes("/update-branch")).map((c) => c.match(/pulls\/(\d+)\//)?.[1])).toEqual(["9"]);
  });

  it("does not update a pull request whose checks are already running, so nothing is updated twice", () => {
    const harness = makeHarness({ pullRefs: [10] });
    harness.setRoutes([budget(900), { match: "pulls?state=open", out: listed(10) }, ...routesFor(approved(10, { runningCheck: true }))]);
    const result = harness.run(process.execPath, [tool, "--sweep"], actions);
    expect(harness.calls().some((c) => c.includes("update-branch"))).toBe(false);
    expect(result.stdout).toContain("#10: behind main, but its checks are running, so it is not updated again");
  });

  it("does not update a pull request that still lacks a review, however green it is", () => {
    const harness = makeHarness({ pullRefs: [12] });
    harness.setRoutes([budget(900), { match: "pulls?state=open", out: listed(12) }, ...routesFor(approved(12, { files: ["src/server/services/a.ts"], body: "Semver: patch" }))]);
    const result = harness.run(process.execPath, [tool, "--sweep"], actions);
    const calls = harness.calls();
    expect(calls.some((c) => c.includes("update-branch"))).toBe(false);
    expect(calls.some((c) => c.includes("issues/12/comments") && c.includes("No QA review verdict"))).toBe(true);
    expect(result.stdout).toContain("#12: blocked, and 2 commits behind main");
  });

  it("stops updating when the token is missing and says so once", () => {
    const harness = makeHarness({ pullRefs: [8, 9] });
    harness.setRoutes([budget(900), { match: "pulls?state=open", out: listed(8, 9) }, ...routesFor(approved(8)), ...routesFor(approved(9))]);
    const result = harness.run(process.execPath, [tool, "--sweep"], { ...actions, GATE_TOKEN: "" });
    expect(result.status).toBe(1);
    const calls = harness.calls();
    expect(calls.some((c) => c.includes("update-branch"))).toBe(false);
    expect(calls.filter((c) => c.includes("-X POST") && c.includes("/comments") && c.includes("GATE_TOKEN secret is not set"))).toHaveLength(1);
    expect(result.stdout.match(/GATE_TOKEN secret is not set/g)).toHaveLength(1);
  });

  it("says on a dry run that it would update an approved pull request whose checks failed, and writes nothing", () => {
    const harness = makeHarness({ pullRefs: [9] });
    harness.setRoutes([budget(900), { match: "pulls?state=open", out: listed(9) }, ...routesFor(approved(9, { failingCheck: true }))]);
    const result = harness.run(process.execPath, [tool, "--sweep", "--dry-run"], actions);
    expect(result.stdout).toContain("#9: approved, but the branch is behind main and its checks have not passed, so it is updated to run them again");
    expect(harness.calls().some((c) => c.includes("-X"))).toBe(false);
  });

  it("blocks, and says why, a pull request that is not behind main and whose checks failed", () => {
    const harness = makeHarness({ pullRefs: [9] });
    harness.setRoutes([budget(900), { match: "pulls?state=open", out: listed(9) }, ...routesFor({ number: 9, failingCheck: true })]);
    const result = harness.run(process.execPath, [tool, "--sweep", "--dry-run"], actions);
    expect(result.stdout).toContain("#9: blocked");
    expect(result.stdout).toContain('Required check "test" is not green (failure).');
  });

  it("only reads, and prints what it would do, on a dry run", () => {
    const harness = makeHarness({ pullRefs: [7, 8] });
    harness.setRoutes([budget(900), { match: "pulls?state=open", out: listed(7, 8) }, ...routesFor(approved(7, { behindBy: 0 })), ...routesFor(approved(8))]);
    const result = harness.run(process.execPath, [tool, "--sweep", "--dry-run"], actions);
    expect(result.stdout).toContain("#7: passes at");
    expect(result.stdout).toContain("#8: passes, but the branch is behind main");
    expect(harness.calls().some((c) => c.includes("-X"))).toBe(false);
  });
});

describe("verdicts that carry over a merge of main, with a real git history", () => {
  let tick = 0;
  const git = (cwd: string, ...args: string[]) => {
    tick += 10;
    const when = new Date(Date.UTC(2026, 10, 1, 0, 0, 0) + tick * 1000).toISOString();
    return execFileSync("git", ["-c", "user.email=t@example.invalid", "-c", "user.name=T", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8", stdio: "pipe", env: { ...process.env, GIT_AUTHOR_DATE: when, GIT_COMMITTER_DATE: when } }).trim();
  };

  type Kind = "plain" | "conflict" | "foreign" | "conflict-plus-code" | "plain-plus-code" | "identical" | "code" | "nearby" | "relocate";

  function build(kind: Kind) {
    const harness = makeHarness({ pullRefs: [7] });
    const cwd = harness.cwd;
    const shared = (lines: Record<number, string>) => ["a", "b", "c", "d", "e", "f", "g"].map((line, index) => lines[index] ?? line).join("\n") + "\n";
    const auth = (read: boolean, remove: boolean) =>
      ["export function readTrip(trip, user) {", ...(read ? ["  assertOwner(trip, user);"] : []), "  return trip;", "}", "", "export function deleteTrip(trip, user) {", ...(remove ? ["  assertOwner(trip, user);"] : []), "  return drop(trip);", "}", ""].join("\n");
    if (kind === "relocate") {
      writeFileSync(path.join(cwd, "auth.ts"), auth(true, true));
      git(cwd, "add", "-A");
      git(cwd, "commit", "-qm", "auth");
      git(cwd, "push", "-q", "origin", "HEAD:main");
    }
    if (kind === "nearby") {
      writeFileSync(path.join(cwd, "shared.txt"), shared({}));
      git(cwd, "add", "-A");
      git(cwd, "commit", "-qm", "shared file");
      git(cwd, "push", "-q", "origin", "HEAD:main");
    }
    const base = git(cwd, "rev-parse", "HEAD");
    git(cwd, "checkout", "-q", "-b", "pr");
    const conflicting = kind === "conflict" || kind === "conflict-plus-code";
    if (kind === "nearby") writeFileSync(path.join(cwd, "shared.txt"), shared({ 1: "b from the pull request" }));
    else if (kind === "relocate") writeFileSync(path.join(cwd, "auth.ts"), auth(false, true));
    else writeFileSync(path.join(cwd, conflicting ? "README.md" : "feature.txt"), kind === "identical" ? "same on both sides\n" : "from the pull request\n");
    git(cwd, "add", "-A");
    git(cwd, "commit", "-qm", "code");
    const code = git(cwd, "rev-parse", "HEAD");
    if (kind === "foreign") {
      git(cwd, "checkout", "-q", "-b", "elsewhere", base);
      writeFileSync(path.join(cwd, "elsewhere.txt"), "x\n");
      git(cwd, "add", "-A");
      git(cwd, "commit", "-qm", "elsewhere");
      git(cwd, "checkout", "-q", "pr");
      git(cwd, "merge", "-q", "--no-ff", "-m", "merge elsewhere", "elsewhere");
    }
    git(cwd, "checkout", "-q", "main");
    if (kind === "nearby") writeFileSync(path.join(cwd, "shared.txt"), shared({ 4: "e from main" }));
    else writeFileSync(path.join(cwd, conflicting ? "README.md" : kind === "identical" ? "feature.txt" : "other.txt"), kind === "identical" ? "same on both sides\n" : "from main\n");
    git(cwd, "add", "-A");
    git(cwd, "commit", "-qm", "main moves");
    git(cwd, "push", "-q", "origin", "main");
    git(cwd, "checkout", "-q", "pr");
    if (conflicting) {
      try {
        git(cwd, "merge", "--no-ff", "-m", "merge main", "main");
      } catch (error) {
        if (!(error instanceof Error)) throw error;
      }
      writeFileSync(path.join(cwd, "README.md"), "resolved by hand\n");
      if (kind === "conflict-plus-code") writeFileSync(path.join(cwd, "smuggled.ts"), "export const unrelated = true;\n");
      git(cwd, "add", "-A");
      git(cwd, "commit", "-qm", "merge main");
    } else if (kind === "relocate") {
      git(cwd, "merge", "-q", "--no-commit", "--no-ff", "main");
      writeFileSync(path.join(cwd, "auth.ts"), auth(true, false));
      git(cwd, "add", "-A");
      git(cwd, "commit", "-qm", "Merge main into pr");
    } else if (kind === "plain-plus-code") {
      git(cwd, "merge", "-q", "--no-commit", "--no-ff", "main");
      writeFileSync(path.join(cwd, "smuggled.ts"), "export const unrelated = true;\n");
      git(cwd, "add", "-A");
      git(cwd, "commit", "-qm", "merge main");
    } else if (kind === "plain" || kind === "identical" || kind === "nearby") {
      git(cwd, "merge", "-q", "--no-ff", "-m", "merge main", "main");
    } else if (kind === "code") {
      writeFileSync(path.join(cwd, "feature.txt"), "from the pull request, changed after the review\n");
      git(cwd, "add", "-A");
      git(cwd, "commit", "-qm", "more code");
    }
    const head = git(cwd, "rev-parse", "HEAD");
    git(cwd, "push", "-q", "-f", "origin", `${head}:refs/pull/7/head`);
    const parentsOf = (sha: string) => git(cwd, "rev-list", "--parents", "-n", "1", sha).split(" ").slice(1);
    const commitList = git(cwd, "rev-list", "--topo-order", "--reverse", `main..${head}`).split("\n").map((sha) => ({ sha, parents: parentsOf(sha) }));
    return { harness, code, head, commitList };
  }

  const run = (kind: Kind, comments: (code: string, head: string) => unknown[]) => {
    const { harness, code, head, commitList } = build(kind);
    harness.setRoutes([budget(900), { match: "pulls?state=open", out: listed(7) }, ...routesFor({ number: 7, head, commitList, files: ["src/server/services/a.ts"], body: "Semver: patch", comments: comments(code, head) }), noRuns]);
    return harness.run(process.execPath, [tool, "7", "--dry-run"], actions);
  };

  const threeReviews = (code: string) => [verdictComment(1, "QA", "approve", code), verdictComment(2, "Security", "clear", code), verdictComment(3, "Product", "approve", code)];

  it("carries every verdict over a plain merge of main, as git sees it", () => {
    const result = run("plain", threeReviews);
    expect(result.stdout).toContain("#7: passes at");
  });

  it("carries every verdict over a clean merge of main that changed lines next to the pull request's own, because its own added and removed lines are the same", () => {
    expect(run("nearby", threeReviews).stdout).toContain("#7: passes at");
  });

  it("re-stales every verdict after a merge that resolved a conflict by hand, because the own diff changed; a fresh Architect verdict alone is not enough", () => {
    const withArchitect = (code: string, head: string) => [...threeReviews(code), verdictComment(4, "Architect", "approve", head)];
    for (const comments of [threeReviews, withArchitect]) {
      const result = run("conflict", comments);
      expect(result.stdout).toContain("#7: blocked");
      expect(result.stdout).toContain("The QA verdict is older than the head");
      expect(result.stdout).toContain("The Security verdict is older than the head");
      expect(result.stdout).toContain("The Product verdict is older than the head");
    }
  });

  it("re-stales the verdicts after a clean merge when main already landed the same change, because the own diff is no longer the one reviewed", () => {
    const result = run("identical", threeReviews);
    expect(result.stdout).toContain("#7: blocked");
    expect(result.stdout).toContain("The QA verdict is older than the head");
  });

  it("re-stales the verdicts after a normal code push", () => {
    const result = run("code", threeReviews);
    expect(result.stdout).toContain("#7: blocked");
    expect(result.stdout).toContain("The QA verdict is older than the head");
  });

  it("does not carry any verdict over a merge that resolves a conflict and also adds an unrelated file, even with a fresh Architect verdict", () => {
    const withArchitect = (code: string, head: string) => [...threeReviews(code), verdictComment(4, "Architect", "approve", head)];
    for (const comments of [threeReviews, withArchitect]) {
      const result = run("conflict-plus-code", comments);
      expect(result.stdout).toContain("#7: blocked");
      expect(result.stdout).toContain("The QA verdict is older than the head");
      expect(result.stdout).toContain("The Security verdict is older than the head");
      expect(result.stdout).toContain("The Product verdict is older than the head");
    }
  });

  it("does not carry any verdict over a merge of main with a fix folded into it", () => {
    const result = run("plain-plus-code", threeReviews);
    expect(result.stdout).toContain("#7: blocked");
    expect(result.stdout).toContain("The QA verdict is older than the head");
  });

  it("does not carry any verdict over a merge that moves a removed check to another function, even though the added and removed lines are the same", () => {
    const result = run("relocate", threeReviews);
    expect(result.stdout).toContain("#7: blocked");
    expect(result.stdout).toContain("The QA verdict is older than the head");
    expect(result.stdout).toContain("The Security verdict is older than the head");
    expect(result.stdout).toContain("The Product verdict is older than the head");
  });

  it("does not carry verdicts over a merge of something other than main", () => {
    const result = run("foreign", threeReviews);
    expect(result.stdout).toContain("#7: blocked");
    expect(result.stdout).toContain("code was pushed after it");
  });

  it("makes no GitHub call to check a merge: it asks git", () => {
    const { harness, code, head, commitList } = build("plain");
    harness.setRoutes([budget(900), ...routesFor({ number: 7, head, commitList, files: ["src/server/services/a.ts"], body: "Semver: patch", comments: threeReviews(code) }), noRuns]);
    harness.run(process.execPath, [tool, "7", "--dry-run"], actions);
    expect(harness.calls().some((c) => c.includes("/compare/") && !c.includes("compare/main..."))).toBe(false);
  });
});
