import { describe, expect, it } from "vitest";
import { buildInput, changesApp, checksFor, evaluate, riskTier, tierLine, GateDataError, isDocsOnly, isIntegrationPath, isReplyTo, codeCommits, commitsAfter, parseVerdict, pushStart, REPLY_FORMAT, REQUIRED_CHECKS, requiredReviewers, semverOf, touchesOwnerOnly, touchesWorkflowFiles, isWorkflowRefusal, WORKFLOW_REASON } from "../../tools/merge-gate-lib.mjs";

const T = (minute: number) => `2026-11-27T10:${String(minute).padStart(2, "0")}:00Z`;
const ME = "kenneth-yu";
const REPO = "kenneth-yu/trip-planner";

interface Run {
  id: number;
  name: string;
  status: string;
  conclusion: string | null;
  appSlug: string;
}

interface Comment {
  author: string;
  authorType: string;
  body: string;
  createdAt: string;
  updatedAt: string;
}

interface Commit {
  sha: string;
  parents: string[];
}

const greenRuns: Run[] = REQUIRED_CHECKS.map((name: string, index: number) => ({ id: 100 + index, name, status: "completed", conclusion: "success", appSlug: "github-actions" }));

const say = (minute: number, body: string, author = ME, authorType = "User"): Comment => ({ author, authorType, body, createdAt: T(minute), updatedAt: T(minute) });
const editedAt = (comment: Comment, minute: number): Comment => ({ ...comment, updatedAt: T(minute) });

const sha = (letter: string) => letter.repeat(40);
const at = (letter: string) => ` at ${sha(letter)}`;

const reviews: Comment[] = [
  say(10, `## QA review\n\nVerdict: approve${at("a")}\n`),
  say(11, `## Security review\n\nVerdict: clear${at("a")}\n`),
  say(12, `## Architect review\n\nVerdict: approve${at("a")}\n`),
];

const commit = (letter: string, parents: string[] = ["p"]): Commit => ({ sha: sha(letter), parents });
const chain = (...letters: string[]): Commit[] => letters.map((letter, i) => commit(letter, i === 0 ? ["p"] : [sha(letters[i - 1] ?? "")]));

const noLabels: string[] = [];
const noTimes: number[] = [];

function pull(overrides: Record<string, unknown> = {}) {
  const files = [{ filename: "src/server/repo/trip-repo.ts" }];
  return {
    reviewerLogin: ME,
    labels: noLabels,
    body: "Summary\n\nSemver: patch\n",
    files,
    changedFiles: files.length,
    comments: reviews,
    commits: [commit("a")],
    checkRuns: greenRuns,
    behindBy: 0,
    verifiedMerges: new Set<string>(),
    lastCodePushedAt: Date.parse(T(5)),
    lines: 20,
    riskRaisedAt: noTimes,
    ...overrides,
  };
}

describe("verdict parsing", () => {
  it.each([
    ["## QA review\n\nVerdict: approve", "qa", "positive"],
    ["## QA review\n\n**Verdict: approve with changes**", "qa", "conditional"],
    ["## Security review\n\n**Verdict: clear with fixes (2 medium, 3 low).**", "security", "conditional"],
    ["## Security review (re-review, head 040686c)\n\n**Verdict: clear**", "security", "positive"],
    ["## Product review\n\nVerdict: send back", "product", "negative"],
    ["## UX review (lead)\n\nVerdict: approve", "ux", "positive"],
    ["## Security review\n\nVerdict: blocked", "security", "negative"],
  ])("reads %j", (body, reviewer, outcome) => {
    expect(parseVerdict(body)).toMatchObject({ reviewer, outcome });
  });

  it.each([
    ["QA with the security words", "## QA review\n\nVerdict: clear"],
    ["security with the QA words", "## Security review\n\nVerdict: approve"],
    ["non standard words", "## QA review\n\nVerdict: ready with fixes"],
    ["verdict not on the first body line", "## QA review\n\nSummary\n\nVerdict: approve"],
    ["prose that starts with a standard word", "## QA review\n\nVerdict: approved by nobody"],
    ["no verdict line", "## QA review\n\nLooks fine"],
  ])("does not treat %s as positive", (_name, body) => {
    expect(parseVerdict(body)?.outcome).toBe("unknown");
  });

  it("needs the standard heading as the first line", () => {
    expect(parseVerdict("Some text\n## QA review\n\nVerdict: approve")).toBeNull();
    expect(parseVerdict("QA review\n\nVerdict: approve")).toBeNull();
    expect(parseVerdict("## UX review\n\nVerdict: approve")).toBeNull();
    expect(parseVerdict("## UX review (phone)\n\nVerdict: approve")).toBeNull();
    expect(parseVerdict("Applied: everything")).toBeNull();
  });

  it("reads the reviewed commit from the verdict line", () => {
    expect(parseVerdict(`## QA review\n\nVerdict: approve at ${"0123456789abcdef".repeat(2)}01234567`)?.reviewedSha).toBe("0123456789abcdef".repeat(2) + "01234567");
    expect(parseVerdict("## QA review\n\n**Verdict: approve at 0123abc** and more")?.reviewedSha).toBe("0123abc");
    expect(parseVerdict("## QA review\n\nVerdict: approve")?.reviewedSha).toBeNull();
    expect(parseVerdict("## QA review\n\nVerdict: approve at abc")?.reviewedSha).toBeNull();
    expect(parseVerdict("## QA review\n\nVerdict: approve at ZZZZZZZZ")?.reviewedSha).toBeNull();
  });

  it("strips control characters from the verdict text", () => {
    expect(parseVerdict("## QA review\n\nVerdict: send back \u001b[31mred")?.text).toBe("send back [31mred");
  });
});

describe("replies", () => {
  it.each([
    ["qa", "QA: Applied 1 and 2, Declined 3."],
    ["security", "- Security: Applied 1."],
    ["product", "**Product**: declined, out of scope"],
    ["ux", "UX: Applied all"],
  ])("accepts a reply that names %s", (reviewer, body) => {
    expect(isReplyTo(reviewer, body)).toBe(true);
  });

  it("does not let a reply to one reviewer answer another", () => {
    expect(isReplyTo("qa", "Security: Applied the fixes.")).toBe(false);
    expect(isReplyTo("security", "QA: Applied 1.")).toBe(false);
  });

  it.each(["Applied: all", "Nothing was applied.", "QA: nothing to do", "## QA review\n\nVerdict: approve\nQA: Applied"])("rejects %j", (body) => {
    expect(isReplyTo("qa", body)).toBe(false);
  });
});

describe("integration owned paths", () => {
  it.each([
    "drizzle/0008_x.sql",
    "drizzle.config.ts",
    "src/server/db/schema.ts",
    "src/app/trips/[tripId]/nav.tsx",
    "src/app/trips/[tripId]/layout.tsx",
    "src/proxy.ts",
    "package.json",
    "package-lock.json",
    "next.config.ts",
    "eslint.config.mjs",
    "vitest.config.mts",
    "playwright.config.ts",
    ".github/workflows/ci.yml",
    ".claude/agents/engineer.md",
    ".gitleaks.toml",
    "CLAUDE.md",
    "docs/PIPELINE.md",
    "tools/merge-gate.mjs",
    "tools/merge-gate-lib.mjs",
  ])("%s is integration owned", (path) => {
    expect(isIntegrationPath(path)).toBe(true);
  });

  it("leaves ordinary code and the security doc alone", () => {
    expect(isIntegrationPath("src/server/seed.ts")).toBe(false);
    expect(isIntegrationPath("src/app/page.tsx")).toBe(false);
    expect(isIntegrationPath("docs/SECURITY.md")).toBe(false);
    expect(isIntegrationPath("tools/pipeline-metrics.mjs")).toBe(false);
  });
});

describe("merge gate", () => {
  it("passes when checks are green, the branch has main, and every verdict is positive", () => {
    expect(evaluate(pull())).toMatchObject({ ok: true, reasons: [], behind: false, needsOwner: false, held: false });
  });

  describe("who may give a verdict", () => {
    it("ignores verdicts from a bot, a stranger or the wrong account", () => {
      const forged = reviews.map((c) => ({ ...c, author: "vercel[bot]", authorType: "Bot" }));
      expect(evaluate(pull({ comments: forged })).reasons).toEqual(["No QA review verdict on the pull request.", "No Security review verdict on the pull request.", "No Architect review verdict on the pull request."]);
      const stranger = reviews.map((c) => ({ ...c, author: "someone-else" }));
      expect(evaluate(pull({ comments: stranger })).ok).toBe(false);
      const botWithMyName = reviews.map((c) => ({ ...c, authorType: "Bot" }));
      expect(evaluate(pull({ comments: botWithMyName })).ok).toBe(false);
    });

    it("does not let a forged send back from a stranger block, and does not let a forged approve unblock", () => {
      const forged = [say(30, "## QA review\n\nVerdict: send back", "someone-else"), ...reviews];
      expect(evaluate(pull({ comments: forged })).ok).toBe(true);
      const withSendBack = [...reviews.slice(1), say(10, "## QA review\n\nVerdict: send back"), say(20, "## QA review\n\nVerdict: approve", "someone-else")];
      expect(evaluate(pull({ comments: withSendBack })).reasons[0]).toMatch(/latest QA verdict is not positive/);
    });

    it("needs the heading on the first line", () => {
      const comments = [say(10, "Looks good\n## QA review\n\nVerdict: approve"), ...reviews.slice(1)];
      expect(evaluate(pull({ comments })).reasons).toEqual(["No QA review verdict on the pull request."]);
    });

    it("orders verdicts by creation time, so editing an older verdict never makes it the latest", () => {
      const edited = [...reviews, editedAt(say(5, `## QA review\n\nVerdict: send back${at("a")}`), 40)];
      expect(evaluate(pull({ comments: edited })).ok).toBe(true);
    });

    it("keeps a newer send back as the latest when an older positive verdict is edited after it", () => {
      const comments = [editedAt(reviews[0], 40), say(20, `## QA review\n\nVerdict: send back${at("a")}`), reviews[1], reviews[2]];
      expect(evaluate(pull({ comments })).reasons).toEqual([`The latest QA verdict is not positive ("send back at ${sha("a")}").`]);
    });

    it("reads the latest verdict's current text, so editing it from send back to approve passes", () => {
      const sentBack = say(20, `## QA review\n\nVerdict: send back${at("a")}`);
      const before = [reviews[0], sentBack, reviews[1], reviews[2]];
      expect(evaluate(pull({ comments: before })).ok).toBe(false);
      const approved = { ...editedAt(sentBack, 40), body: `## QA review\n\nVerdict: approve${at("a")}` };
      expect(evaluate(pull({ comments: [reviews[0], approved, reviews[1], reviews[2]] })).ok).toBe(true);
    });
  });

  describe("required checks", () => {
    it("names a required check that is red, pending or missing", () => {
      const runs = greenRuns.filter((r) => r.name !== "gitleaks" && r.name !== "prod-build").map((r) => (r.name === "test" ? { ...r, conclusion: "failure" } : r.name === "postgres" ? { ...r, status: "in_progress", conclusion: null } : r));
      const text = evaluate(pull({ checkRuns: runs })).reasons.join("\n");
      expect(text).toMatch(/"gitleaks" has not reported/);
      expect(text).toMatch(/"prod-build" has not reported/);
      expect(text).toMatch(/"test" is not green \(failure\)/);
      expect(text).toMatch(/"postgres" is not green \(in_progress\)/);
    });

    it("counts anything that is not a success or a chosen skip as failing", () => {
      for (const conclusion of ["cancelled", "timed_out", "neutral", "action_required", "stale"]) {
        const bad = greenRuns.map((r) => (r.name === "postgres" ? { ...r, conclusion } : r));
        expect(evaluate(pull({ checkRuns: bad })).reasons).toEqual([`Required check "postgres" is not green (${conclusion}).`]);
      }
    });

    it("requires exactly the checks the main ruleset requires: static, test, postgres, prod-build and gitleaks", () => {
      expect(REQUIRED_CHECKS).toEqual(["static", "test", "postgres", "prod-build", "gitleaks"]);
    });

    describe("a skipped check", () => {
      const heavy = ["static", "test", "postgres", "prod-build"];
      const skippedHeavy = greenRuns.map((r) => (heavy.includes(r.name) ? { ...r, conclusion: "skipped" } : r));
      const changes = (conclusion: string | null, status = "completed") => ({ id: 90, name: "changes", status, conclusion, appSlug: "github-actions" });
      const docsFiles = [{ filename: "docs/PRODUCT.md" }, { filename: "README.md" }];
      const notRun = heavy.map((name) => `CI did not run ${name} on aaaaaaa; push or re-run CI.`);

      it("passes when the changes job on the head succeeded and the change needs no code checks", () => {
        const verdict = evaluate(pull({ files: docsFiles, changedFiles: docsFiles.length, checkRuns: [...skippedHeavy, changes("success")] }));
        expect(verdict.reasons).toEqual([]);
        expect(verdict.ok).toBe(true);
      });

      it("blocks a documentation change raised to High by the risk:high label, because the changes job then runs every check", () => {
        const raisedNow = evaluate(pull({ files: docsFiles, changedFiles: docsFiles.length, labels: ["risk:high"], checkRuns: [...skippedHeavy, changes("success")] }));
        expect(raisedNow.reasons).toEqual(expect.arrayContaining(notRun));
        const raisedBefore = evaluate(pull({ files: docsFiles, changedFiles: docsFiles.length, riskRaisedAt: [Date.parse(T(1))], checkRuns: [...skippedHeavy, changes("success")] }));
        expect(raisedBefore.reasons).toEqual(expect.arrayContaining(notRun));
      });

      it("blocks a skipped check on a change to .pipeline/, which is no longer documentation", () => {
        const pipelineFiles = [{ filename: ".pipeline/agents/reviewer.json" }];
        expect(evaluate(pull({ files: pipelineFiles, changedFiles: 1, checkRuns: [...skippedHeavy, changes("success")] })).reasons).toEqual(expect.arrayContaining(notRun));
      });

      it("blocks when the changes job reported that code changed, as on a run started while the pull request was a draft", () => {
        expect(evaluate(pull({ checkRuns: [...skippedHeavy, changes("success")] })).reasons).toEqual(notRun);
      });

      it("blocks one skipped check among others that ran", () => {
        const one = greenRuns.map((r) => (r.name === "postgres" ? { ...r, conclusion: "skipped" } : r));
        expect(evaluate(pull({ checkRuns: [...one, changes("success")] })).reasons).toEqual(["CI did not run postgres on aaaaaaa; push or re-run CI."]);
      });

      it.each([
        ["missing", []],
        ["skipped", [changes("skipped")]],
        ["failed", [changes("failure")]],
        ["still running", [changes(null, "in_progress")]],
        ["from another app", [{ ...changes("success"), appSlug: "some-app" }]],
      ])("blocks every skipped check when the changes job is %s, even for documentation", (_, extra) => {
        expect(evaluate(pull({ files: docsFiles, changedFiles: docsFiles.length, checkRuns: [...skippedHeavy, ...extra] })).reasons).toEqual(notRun);
      });

      it("uses the newest changes run on the head", () => {
        const rerun = [changes("success"), { ...changes("failure"), id: 95 }];
        expect(evaluate(pull({ files: docsFiles, changedFiles: docsFiles.length, checkRuns: [...skippedHeavy, ...rerun] })).reasons).toEqual(notRun);
      });

      it("never lets a skipped gitleaks pass, because the changes job does not decide it", () => {
        const runs = [...greenRuns.map((r) => (r.name === "gitleaks" ? { ...r, conclusion: "skipped" } : r)), changes("success")];
        expect(evaluate(pull({ files: docsFiles, changedFiles: docsFiles.length, checkRuns: runs })).reasons).toEqual(["CI did not run gitleaks on aaaaaaa; push or re-run CI."]);
      });

      it("blocks when the file listing is incomplete, as the changes job then runs everything", () => {
        expect(evaluate(pull({ files: docsFiles, changedFiles: 5000, checkRuns: [...skippedHeavy, changes("success")] })).reasons).toEqual(expect.arrayContaining(notRun));
      });

      it("passes this workflow's documentation-only shape: test and static skipped, postgres and prod-build passed in one step", () => {
        const shape = greenRuns.map((r) => (r.name === "test" || r.name === "static" ? { ...r, conclusion: "skipped" } : r));
        expect(evaluate(pull({ files: docsFiles, changedFiles: docsFiles.length, checkRuns: [...shape, changes("success")] })).reasons).toEqual([]);
      });

      it("blocks the draft-named skips even for documentation, because they are not reported under the check's name", () => {
        const draftNamed = greenRuns.map((r) => (r.name === "prod-build" || r.name === "postgres" ? { ...r, name: `needs.changes.outputs.draft != 'false' && '${r.name} (draft, runs when ready)' || '${r.name}'`, conclusion: "skipped" } : r));
        expect(evaluate(pull({ files: docsFiles, changedFiles: docsFiles.length, checkRuns: [...draftNamed, changes("success")] })).reasons).toEqual(['Required check "postgres" has not reported on the head.', 'Required check "prod-build" has not reported on the head.']);
      });
    });

    it("does not count a check that a draft run skipped, which GitHub reports under the unevaluated name expression, so a draft run never stands in for the full checks", () => {
      const draftNamed = greenRuns.map((r) => (r.name === "prod-build" || r.name === "postgres" ? { ...r, name: `needs.changes.outputs.draft != 'false' && '${r.name} (draft, runs when ready)' || '${r.name}'`, conclusion: "skipped" } : r));
      const text = evaluate(pull({ checkRuns: draftNamed })).reasons.join("\n");
      expect(text).toMatch(/"postgres" has not reported/);
      expect(text).toMatch(/"prod-build" has not reported/);
    });

    it("uses the newest run of a name, whatever its position in the list", () => {
      const rerun = [{ id: 500, name: "test", status: "completed", conclusion: "success", appSlug: "github-actions" }, { id: 50, name: "test", status: "completed", conclusion: "failure", appSlug: "github-actions" }];
      expect(evaluate(pull({ checkRuns: [...greenRuns.filter((r) => r.name !== "test"), ...rerun] })).ok).toBe(true);
      const regression = [{ id: 50, name: "test", status: "completed", conclusion: "success", appSlug: "github-actions" }, { id: 500, name: "test", status: "completed", conclusion: "failure", appSlug: "github-actions" }];
      expect(evaluate(pull({ checkRuns: [...greenRuns.filter((r) => r.name !== "test"), ...regression] })).reasons).toEqual(['Required check "test" is not green (failure).']);
    });

    it("ignores commit statuses and other apps that share a check name", () => {
      const status = { id: 900, name: "gitleaks", status: "completed", conclusion: "success", appSlug: "some-app" };
      const without = greenRuns.filter((r) => r.name !== "gitleaks");
      expect(evaluate(pull({ checkRuns: [...without, status] })).reasons).toEqual(['Required check "gitleaks" has not reported on the head.']);
      const failing = { id: 900, name: "gitleaks", status: "completed", conclusion: "failure", appSlug: "some-app" };
      expect(evaluate(pull({ checkRuns: [...greenRuns, failing] })).ok).toBe(true);
    });

    it("does not require checks outside the list", () => {
      expect(evaluate(pull({ checkRuns: [...greenRuns, { id: 1, name: "Vercel", status: "completed", conclusion: "failure", appSlug: "vercel" }] })).ok).toBe(true);
    });
  });

  describe("the branch and the file list", () => {
    it("reports a branch behind main as a state, not a failure, so the gate can update it", () => {
      const verdict = evaluate(pull({ behindBy: 3 }));
      expect(verdict).toMatchObject({ ok: true, behind: true, reasons: [] });
    });

    it.each([undefined, null, "0", Number.NaN])("fails closed when behind_by is %j", (behindBy) => {
      const verdict = evaluate(pull({ behindBy }));
      expect(verdict.ok).toBe(false);
      expect(verdict.reasons).toEqual(["Could not tell whether the branch is behind main."]);
    });

    it("refuses when the file list is shorter than the pull request says", () => {
      expect(evaluate(pull({ changedFiles: 120 })).reasons).toEqual(["Only 1 of 120 changed files could be read, so the reviewers it needs cannot be worked out."]);
    });
  });

  describe("integration paths and the owner", () => {
    const architect = (minute: number, word = "approve") => say(minute, `## Architect review\n\nVerdict: ${word}${at("a")}`);

    it("needs an architect verdict, including for the old name of a rename", () => {
      const files = [{ filename: "src/domain/a.ts" }, { filename: "docs/old-name.md", previousFilename: "tsconfig.json" }];
      expect(evaluate(pull({ files, changedFiles: 2, comments: [reviews[0]] })).reasons).toEqual(["No Architect review verdict on the pull request."]);
      expect(evaluate(pull({ files, changedFiles: 2, comments: [reviews[0], architect(13)] })).ok).toBe(true);
      expect(evaluate(pull({ files, changedFiles: 2, comments: [reviews[0], architect(13, "send back")] })).reasons[0]).toMatch(/latest Architect verdict is not positive/);
    });

    it("does not need an architect verdict for an ordinary change", () => {
      expect(requiredReviewers(["src/domain/a.ts"], { lines: 20 })).not.toContain("architect");
    });

    it("never merges .claude or CLAUDE.md, and flags the pull request for the owner", () => {
      for (const filename of [".claude/agents/qa-reviewer.md", "CLAUDE.md"]) {
        const files = [{ filename }];
        const verdict = evaluate(pull({ files, changedFiles: 1, comments: [...reviews, architect(13)] }));
        expect(verdict.ok).toBe(false);
        expect(verdict.needsOwner).toBe(true);
        expect(verdict.reasons).toContain("The pull request touches .claude/ or CLAUDE.md, which only the owner may merge.");
      }
      expect(touchesOwnerOnly(["src/a.ts"])).toBe(false);
    });
  });

  describe("workflow files", () => {
    it("are recognised by their new or old name", () => {
      expect(touchesWorkflowFiles([".github/workflows/ci.yml"])).toBe(true);
      expect(touchesWorkflowFiles(["docs/x.md", ".github/workflows/deep/x.yaml"])).toBe(true);
      expect(touchesWorkflowFiles([".github/CODEOWNERS", "tools/ci/x.mjs", "src/a.ts"])).toBe(false);
    });

    it("always need the owner, however many verdicts and green checks there are", () => {
      const architect = say(13, `## Architect review\n\nVerdict: approve${at("a")}`);
      for (const files of [[{ filename: ".github/workflows/ci.yml" }], [{ filename: "docs/old.md", previousFilename: ".github/workflows/ci.yml" }]]) {
        const verdict = evaluate(pull({ files, changedFiles: files.length, comments: [...reviews, architect] }));
        expect(verdict.ok).toBe(false);
        expect(verdict.needsOwner).toBe(true);
        expect(verdict.reasons).toContain(WORKFLOW_REASON);
      }
      expect(WORKFLOW_REASON).toBe("The pull request touches workflow files: needs the owner to merge.");
    });

    it("recognises the refusal GitHub gives a token without the workflows permission", () => {
      expect(isWorkflowRefusal("refusing to allow a Personal Access Token to create or update workflow `.github/workflows/ci.yml` without `workflow` scope")).toBe(true);
      expect(isWorkflowRefusal("Resource not accessible by personal access token: cannot modify .github/workflows/ci.yml")).toBe(true);
      expect(isWorkflowRefusal("Required status check \"test\" is expected.")).toBe(false);
      expect(isWorkflowRefusal("")).toBe(false);
    });
  });

  describe("labels", () => {
    it.each(["hold", "do-not-merge", "needs-owner"])("stops on the %s label", (label) => {
      const verdict = evaluate(pull({ labels: [label] }));
      expect(verdict.ok).toBe(false);
      expect(verdict.held).toBe(true);
      expect(verdict.reasons[0]).toContain(label);
    });

    it("ignores unrelated labels", () => {
      expect(evaluate(pull({ labels: ["perf", "holding"] })).ok).toBe(true);
    });
  });

  describe("semver", () => {
    it("ignores a Semver line inside a code fence", () => {
      expect(semverOf("```\nSemver: major\n```\nSemver: patch")).toEqual({ level: "patch", problem: null });
      expect(semverOf("~~~\nSemver: major\n~~~")).toEqual({ level: null, problem: "has no Semver line" });
    });

    it.each([["Semver: major", "major"], ["semver: Minor", "minor"], ["Notes\n\nSemver: patch  \n", "patch"]])("reads %j", (body, level) => {
      expect(semverOf(body)).toEqual({ level, problem: null });
    });

    it.each([["", "has no Semver line"], [null, "has no Semver line"], ["Semver: patch\nSemver: minor", "has more than one Semver line"], ["Semver: huge", "has a Semver line that is not major, minor or patch"], ["Semver:", "has a Semver line that is not major, minor or patch"]])("refuses %j", (body, problem) => {
      expect(semverOf(body)).toEqual({ level: null, problem });
    });

    it("is required for a pull request that changes the app and not for tooling, docs or tests", () => {
      expect(changesApp(["src/app/page.tsx"])).toBe(true);
      expect(changesApp(["public/icon.svg", "package.json"])).toBe(true);
      expect(changesApp(["src/server/a.test.ts", "e2e/a.spec.ts", "tools/x.mjs", ".github/workflows/ci.yml", "docs/UX.md"])).toBe(false);
      expect(evaluate(pull({ body: "no version here" })).reasons).toEqual(['The pull request body has no Semver line. A pull request that changes the app needs exactly one line "Semver: major", "Semver: minor" or "Semver: patch".']);
      expect(evaluate(pull({ body: "Semver: patch\nSemver: minor" })).ok).toBe(false);
      const tooling = [{ filename: "tools/x.mjs" }];
      expect(evaluate(pull({ files: tooling, changedFiles: 1, body: "" })).ok).toBe(true);
    });
  });

  describe("which reviewers a pull request needs", () => {
    const high = ["qa", "security", "architect"];
    it.each([
      [["docs/UX.md", "README.md"], []],
      [[".pipeline/status.md"], ["qa"]],
      [["docs/UX.md", ".pipeline/agents/reviewer.json"], ["qa"]],
      [["tools/x.mjs"], ["qa"]],
      [["e2e/a.spec.ts"], ["qa"]],
      [["src/app/trips/x.module.css"], ["qa", "ux"]],
      [["src/app/trips/page.tsx"], ["qa", "product", "ux"]],
      [["src/app/trips/actions.ts"], ["qa", "security", "product"]],
      [["src/server/services/a.ts"], ["qa", "security"]],
      [["src/server/services/sharing-service.ts"], high],
      [["src/server/services/view-link-service.ts"], high],
      [["src/server/services/member-service.ts"], high],
      [["src/server/services/assistant-service.ts"], high],
      [["src/server/services/deletion-service.ts"], high],
      [["src/server/services/export-service.ts"], high],
      [["src/server/repo/trip-repo.ts"], high],
      [["src/server/db/schema.ts"], high],
      [["src/server/import/ics-import.ts"], high],
      [["src/server/crypto/sealed.ts"], high],
      [["src/proxy.ts"], high],
      [["src/server/auth/adapter.ts"], high],
      [["src/server/security/headers.ts"], ["qa", "security"]],
      [["src/domain/a.ts"], ["qa"]],
      [["src/domain/checks/a.ts"], ["qa", "product"]],
      [["src/domain/import/a.ts"], ["qa", "product"]],
      [["src/domain/visibility/project.test.ts"], high],
      [["public/icon.svg"], ["qa", "ux"]],
      [["public/sw.js"], ["qa", "ux"]],
      [["src/app/manifest.ts"], ["qa", "product", "ux"]],
      [["src/app/trips/page.tsx", "src/server/repo/trip-repo.ts"], ["qa", "security", "product", "ux", "architect"]],
      [["package.json"], high],
      [[".github/workflows/ci.yml"], high],
      [["src/server/services/a.test.ts"], ["qa"]],
      [["docs/STATECHARTS.md"], ["qa"]],
      [["docs/PIPELINE.md"], ["qa", "architect"]],
      [["docs/SECURITY.md"], high],
      [["tools/merge-gate-lib.mjs"], high],
      [["next.config.ts"], high],
      [["vercel.json"], high],
    ])("%j needs %j", (paths, expected) => {
      expect([...requiredReviewers(paths, { lines: 20 })].sort()).toEqual([...expected].sort());
    });

    it("treats documentation only as docs only", () => {
      expect(isDocsOnly(["docs/UX.md", "docs/STATECHARTS.md"])).toBe(false);
      expect(isDocsOnly(["src/server/x.md"])).toBe(false);
      expect(isDocsOnly([])).toBe(false);
    });
  });

  describe("reviewers and the head", () => {
    it("needs a verdict from QA, Security and Architect for a high-risk path", () => {
      expect(evaluate(pull({ comments: [] })).reasons).toEqual(["No QA review verdict on the pull request.", "No Security review verdict on the pull request.", "No Architect review verdict on the pull request."]);
    });

    it("uses the latest verdict per reviewer", () => {
      expect(evaluate(pull({ comments: [say(1, "## QA review\n\nVerdict: send back"), ...reviews] })).ok).toBe(true);
      expect(evaluate(pull({ comments: [...reviews, say(20, "## QA review\n\nVerdict: send back")] })).reasons[0]).toMatch(/latest QA verdict is not positive/);
    });

    it("requires the UX lead only when the pull request touches the interface", () => {
      const files = [{ filename: "src/app/trips/page.tsx" }];
      const product = say(13, `## Product review\n\nVerdict: approve${at("a")}`);
      const ux = say(14, `## UX review (lead)\n\nVerdict: approve${at("a")}`);
      expect(evaluate(pull({ files, changedFiles: 1, comments: [reviews[0], product] })).reasons).toEqual(["No UX lead review verdict on the pull request."]);
      expect(evaluate(pull({ files: [{ filename: "src/styles/x.css" }], changedFiles: 1, comments: [reviews[0]] })).reasons).toEqual(["No UX lead review verdict on the pull request."]);
      expect(evaluate(pull({ files, changedFiles: 1, comments: [reviews[0], product, ux] })).ok).toBe(true);
    });

    it("needs the verdict to name the commit it reviewed", () => {
      const comments = [say(10, "## QA review\n\nVerdict: approve"), ...reviews.slice(1)];
      expect(evaluate(pull({ comments })).reasons).toEqual(['The QA verdict does not name the commit it reviewed. Use "Verdict: <word> at <sha>".']);
    });

    it("refuses a verdict that names a commit that is not in the pull request", () => {
      const comments = [say(10, `## QA review\n\nVerdict: approve${at("9")}`), ...reviews.slice(1)];
      expect(evaluate(pull({ comments })).reasons).toEqual(["The QA verdict names a commit that is not in this pull request."]);
    });

    it("refuses a verdict on an earlier commit when code was pushed after it, whatever the dates say", () => {
      const commits = [commit("b"), commit("a", [sha("b")])];
      const stale = reviews.map((c) => ({ ...c, body: c.body.replace(at("a"), at("b")), createdAt: T(50), updatedAt: T(50) }));
      const { reasons } = evaluate(pull({ commits, comments: stale }));
      expect(reasons).toHaveLength(3);
      expect(reasons[0]).toMatch(/QA verdict is older than the head: it reviewed bbbbbbb and code was pushed after it/);
    });

    it("accepts a verdict on an earlier commit when only verified merges of main follow", () => {
      const merge = { sha: sha("m"), parents: [sha("a"), "main-tip"] };
      const comments = reviews;
      expect(evaluate(pull({ commits: [commit("a"), merge], comments, verifiedMerges: new Set([sha("m")]) })).ok).toBe(true);
    });

    it("does not excuse a merge that is not verified, such as one that changes more than merging its parents", () => {
      const evil = { sha: sha("e"), parents: [sha("a"), "main-tip"] };
      expect(evaluate(pull({ commits: [commit("a"), evil], verifiedMerges: new Set() })).ok).toBe(false);
      const fakeParents = { sha: sha("f"), parents: [sha("a")] };
      expect(evaluate(pull({ commits: [commit("a"), fakeParents], verifiedMerges: new Set([sha("f")]) })).ok).toBe(false);
    });

    it("finds the code commits by skipping verified merges", () => {
      const merge = { sha: sha("m"), parents: [sha("a"), "main-tip"] };
      expect(codeCommits([commit("a"), merge], new Set([sha("m")])).map((c: Commit) => c.sha)).toEqual([sha("a")]);
      expect(codeCommits([commit("a"), merge], new Set()).map((c: Commit) => c.sha)).toEqual([sha("a"), sha("m")]);
      expect(codeCommits([merge], new Set([sha("m")]))).toEqual([]);
    });
  });

  describe("which commits came after a verdict: git ancestry, never the position in GitHub's commit list", () => {
    it("is git rev-list <reviewed>..<head> over the pull request's commits", () => {
      const merge = { sha: sha("m"), parents: [sha("b"), "main-tip"] };
      const commits = [...chain("a", "b"), merge, commit("c", [sha("m")])];
      expect(commitsAfter(commits, sha("a"), sha("c"))?.map((c: Commit) => c.sha)).toEqual([sha("b"), sha("m"), sha("c")]);
      expect(commitsAfter(commits, sha("m"), sha("c"))?.map((c: Commit) => c.sha)).toEqual([sha("c")]);
      expect(commitsAfter(commits, sha("c"), sha("c"))).toEqual([]);
    });

    it("is null when the reviewed commit is not an ancestor of the head", () => {
      const commits = [commit("a"), commit("x"), commit("b", [sha("a")])];
      expect(commitsAfter(commits, sha("x"), sha("b"))).toBeNull();
      expect(commitsAfter(commits, sha("z"), sha("b"))).toBeNull();
    });

    it("finds code pushed after the verdict even when GitHub lists it before the reviewed commit (an older author date)", () => {
      const merge = { sha: sha("m"), parents: [sha("c"), "main-tip"] };
      const commits = [commit("c", [sha("b")]), commit("b"), merge];
      const comments = reviews.map((c) => ({ ...c, body: c.body.replace(at("a"), at("b")) }));
      const verdict = evaluate(pull({ commits, comments, verifiedMerges: new Set([sha("m")]) }));
      expect(verdict.ok).toBe(false);
      expect(verdict.reasons).toHaveLength(3);
      expect(verdict.reasons[0]).toMatch(/QA verdict is older than the head: it reviewed bbbbbbb/);
    });

    it("does not stale a verdict because GitHub lists an ancestor of the reviewed commit after it (a later author date)", () => {
      const merge = { sha: sha("m"), parents: [sha("d"), "main-tip"] };
      const commits = [commit("d", [sha("c")]), commit("c"), merge];
      const comments = reviews.map((c) => ({ ...c, body: c.body.replace(at("a"), at("d")) }));
      expect(evaluate(pull({ commits, comments, verifiedMerges: new Set([sha("m")]) })).ok).toBe(true);
    });

    it("checks a reply against code pushed after the verdict by ancestry too", () => {
      const withChanges = [say(10, `## QA review\n\nVerdict: approve with changes${at("b")}`), say(11, `## Security review\n\nVerdict: clear${at("b")}`), say(12, `## Architect review\n\nVerdict: approve${at("e")}`), say(13, "QA: Applied 1.")];
      const merge = { sha: sha("e"), parents: [sha("c"), "main-tip"] };
      const commits = [commit("c", [sha("b")]), commit("b"), merge];
      const verdict = evaluate(pull({ commits, comments: withChanges, verifiedMerges: new Set([sha("e")]), lastCodePushedAt: Date.parse(T(20)) }));
      expect(verdict.reasons).toContain("The QA verdict is older than the head: code was pushed after the Applied/Declined reply.");
    });
  });

  describe("when the last code was pushed", () => {
    const runs = (startedAt: string) => [{ started_at: startedAt }, { started_at: "2026-11-27T12:00:00Z" }];
    const commits = [commit("a"), { sha: sha("m"), parents: [sha("a"), "main-tip"] }, { sha: sha("n"), parents: [sha("m"), "main-tip"] }];
    const asked: string[] = [];
    const lookup = (table: Record<string, Array<{ started_at: string }>>) => (at: string) => {
      asked.push(at);
      return table[at] ?? [];
    };

    it("is the earliest check start of the code commit itself when it ran", () => {
      asked.length = 0;
      expect(pushStart(commits, new Set([sha("m"), sha("n")]), lookup({ [sha("a")]: runs("2026-11-27T10:00:00Z") }))).toBe(Date.parse("2026-11-27T10:00:00Z"));
      expect(asked).toEqual([sha("a")]);
    });

    it("is the checks of the merge commit it was pushed with, when the code commit has no runs of its own", () => {
      asked.length = 0;
      expect(pushStart(commits, new Set([sha("m"), sha("n")]), lookup({ [sha("m")]: runs("2026-11-27T11:00:00Z") }))).toBe(Date.parse("2026-11-27T11:00:00Z"));
      expect(asked).toEqual([sha("a"), sha("m")]);
    });

    it("walks on to the first later commit that has runs, not further, and never back before the code commit", () => {
      asked.length = 0;
      expect(pushStart(commits, new Set([sha("n")]), lookup({ [sha("a")]: runs("2026-11-27T09:00:00Z"), [sha("n")]: runs("2026-11-27T11:30:00Z") }))).toBe(Date.parse("2026-11-27T11:30:00Z"));
      expect(asked).toEqual([sha("m"), sha("n")]);
    });

    it("is null, so the gate fails closed, when no commit from the code commit to the head has runs", () => {
      expect(pushStart(commits, new Set([sha("m"), sha("n")]), () => [])).toBeNull();
      expect(pushStart(commits, new Set([sha("m"), sha("n")]), lookup({ [sha("a")]: [{ started_at: "never" }] }))).toBeNull();
    });

    it("is null when the pull request has no code commit", () => {
      expect(pushStart([{ sha: sha("m"), parents: ["x", "main-tip"] }], new Set([sha("m")]), () => runs("2026-11-27T10:00:00Z"))).toBeNull();
    });

    it("follows ancestry, not the list order: the first commit that contains every code commit", () => {
      asked.length = 0;
      const reordered = [commit("b", [sha("a")]), commit("a")];
      expect(pushStart(reordered, new Set(), lookup({ [sha("a")]: runs("2026-11-27T09:00:00Z"), [sha("b")]: runs("2026-11-27T11:00:00Z") }))).toBe(Date.parse("2026-11-27T11:00:00Z"));
      expect(asked).toEqual([sha("b")]);
    });
  });

  describe("verdicts that carry over a merge of main", () => {
    const plain = { sha: sha("m"), parents: [sha("a"), "main-tip"] };
    const changed = { sha: sha("c"), parents: [sha("a"), "main-tip"] };
    const architectAt = (letter: string, minute = 14) => say(minute, `## Architect review\n\nVerdict: approve${at(letter)}`);
    const withChanges = [say(10, `## QA review\n\nVerdict: approve with changes${at("a")}`), say(11, `## Security review\n\nVerdict: clear${at("a")}`), say(12, `## Architect review\n\nVerdict: approve${at("a")}`), say(13, "QA: Applied 1 and 2.")];

    it("carries every role's verdict over a merge of main that left the pull request's own diff unchanged", () => {
      const verdict = evaluate(pull({ commits: [commit("a"), plain], verifiedMerges: new Set([sha("m")]) }));
      expect(verdict.ok).toBe(true);
    });

    it("re-stales every role's verdict after a merge of main that changed the own diff (a conflict resolution or a fix inside the merge), even with a fresh Architect verdict", () => {
      const commits = [commit("a"), changed];
      for (const [comments, labels] of [
        [reviews, ["QA", "Security", "Architect"]],
        [[...reviews, architectAt("c")], ["QA", "Security"]],
      ] as const) {
        const verdict = evaluate(pull({ commits, comments: [...comments] }));
        expect(verdict.ok).toBe(false);
        expect(verdict.reasons).toEqual(labels.map((label) => `The ${label} verdict is older than the head: it reviewed aaaaaaa and code was pushed after it, or a merge changed the pull request's own diff.`));
      }
    });

    it("still needs a full re-review when code was pushed after the verdict, even next to a merge of main", () => {
      const verdict = evaluate(pull({ commits: [commit("a"), plain, commit("b", [sha("m")])], verifiedMerges: new Set([sha("m")]), comments: [...reviews, architectAt("b")] }));
      expect(verdict.ok).toBe(false);
      expect(verdict.reasons).toHaveLength(2);
      expect(verdict.reasons[0]).toMatch(/older than the head/);
    });

    it("does not treat a merge from somewhere other than main as a merge of main", () => {
      const verdict = evaluate(pull({ commits: [commit("a"), { sha: sha("o"), parents: [sha("a"), sha("z")] }] }));
      expect(verdict.ok).toBe(false);
    });

    it("carries a changes-requested verdict and its reply over a clean merge of main, and not over one that changed the own diff", () => {
      expect(evaluate(pull({ commits: [commit("a"), plain], verifiedMerges: new Set([sha("m")]), comments: withChanges })).ok).toBe(true);
      const restaled = evaluate(pull({ commits: [commit("a"), changed], comments: [...withChanges, architectAt("c", 20)], lastCodePushedAt: Date.parse(T(30)) }));
      expect(restaled.ok).toBe(false);
      expect(restaled.reasons).toContain("The QA verdict is older than the head: code was pushed after the Applied/Declined reply.");
    });

    it("says it is approved, not blocked, so a behind pull request can be updated while its checks are not green", () => {
      const red = greenRuns.map((run, index) => (index === 0 ? { ...run, conclusion: "failure" } : run));
      const verdict = evaluate(pull({ checkRuns: red, behindBy: 2 }));
      expect(verdict.ok).toBe(false);
      expect(verdict.approved).toBe(true);
      expect(verdict.behind).toBe(true);
      expect(evaluate(pull({ checkRuns: red, behindBy: 2, comments: [] })).approved).toBe(false);
    });
  });

  describe("lenient replies", () => {
    it.each([
      ["QA: Applied 1 and 2, Declined 3."],
      ["QA\nApplied 1 and 2"],
      ["QA:\nApplied 1, 2"],
      ["QA:\n\nDeclined 3 because it is out of scope"],
      ["- **QA**:\n- Applied 1"],
      ["Thanks for the review.\nQA: Applied 1 and 2.\nSecurity: Declined 1."],
      ["QA — Declined 2"],
    ])("reads %j as a reply to QA", (body) => {
      expect(isReplyTo("qa", body)).toBe(true);
    });

    it.each([
      ["QA is reviewing it now"],
      ["QA\n\nSecurity: Applied 1"],
      ["Applied 1 and 2"],
      ["QA looked at it. We will see.\nSomeone else: Applied 1"],
      ["## QA review\n\nVerdict: approve\nApplied nothing"],
    ])("does not read %j as a reply to QA", (body) => {
      expect(isReplyTo("qa", body)).toBe(false);
    });

    it("tells the person the exact format when it refuses", () => {
      const comments = [say(10, `## QA review\n\nVerdict: approve with changes${at("a")}`), reviews[1], reviews[2]];
      const reasons = evaluate(pull({ comments })).reasons;
      expect(reasons).toHaveLength(1);
      expect(reasons[0]).toContain('Name the role, then Applied or Declined, on one line or on two lines in a row, for example "QA: Applied 1 and 2, Declined 3."');
    });

    it("passes when the reply is split over two lines", () => {
      const comments = [say(10, `## QA review\n\nVerdict: approve with changes${at("a")}`), reviews[1], reviews[2], say(20, "QA:\nApplied 1, 2")];
      expect(evaluate(pull({ comments })).ok).toBe(true);
    });
  });

  describe("approve with changes", () => {
    const withChanges = [say(10, `## QA review\n\nVerdict: approve with changes${at("a")}`), say(11, `## Security review\n\nVerdict: clear with fixes${at("a")}`), reviews[2]];

    it("needs a reply that names the reviewer it answers", () => {
      expect(evaluate(pull({ comments: withChanges })).reasons).toEqual([
        'The latest QA verdict asks for changes ("approve with changes at aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa") and no reply naming QA with Applied or Declined follows it.'.replace("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", sha("a")) + ` ${REPLY_FORMAT}`,
        'The latest Security verdict asks for changes ("clear with fixes at aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa") and no reply naming Security with Applied or Declined follows it.'.replace("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", sha("a")) + ` ${REPLY_FORMAT}`,
      ]);
      const wrongName = [...withChanges, say(13, "Security: Applied the fixes.")];
      expect(evaluate(pull({ comments: wrongName })).reasons).toHaveLength(1);
      const strangers = [...withChanges, say(13, "QA: Applied all", "someone-else"), say(14, "Nothing was applied.")];
      expect(evaluate(pull({ comments: strangers })).reasons).toHaveLength(2);
    });

    it("passes when the engineer applies the fixes and replies after the code was pushed", () => {
      const product = say(21, `## Architect review\n\nVerdict: approve${at("b")}`);
      const comments = [withChanges[0], withChanges[1], product, say(23, "QA: Applied 1 and 2, Declined 3.\nSecurity: Applied 1.")];
      const commits = chain("a", "b");
      expect(evaluate(pull({ comments, commits, lastCodePushedAt: Date.parse(T(20)) })).ok).toBe(true);
    });

    it("fails when code is pushed after the reply, by GitHub's clock", () => {
      const product = say(21, `## Architect review\n\nVerdict: approve${at("c")}`);
      const comments = [withChanges[0], withChanges[1], product, say(23, "QA: Applied all\nSecurity: Applied all")];
      const commits = chain("a", "b", "c");
      expect(evaluate(pull({ comments, commits, lastCodePushedAt: Date.parse(T(25)) })).reasons).toEqual([
        "The QA verdict is older than the head: code was pushed after the Applied/Declined reply.",
        "The Security verdict is older than the head: code was pushed after the Applied/Declined reply.",
      ]);
    });

    it("fails closed when the time of the latest code push is unknown", () => {
      const product = say(21, `## Architect review\n\nVerdict: approve${at("b")}`);
      const comments = [withChanges[0], withChanges[1], product, say(23, "QA: Applied all\nSecurity: Applied all")];
      const commits = chain("a", "b");
      expect(evaluate(pull({ comments, commits, lastCodePushedAt: null })).reasons[0]).toMatch(/Could not tell when the latest code was pushed/);
    });

    it("needs no time check when the verdict reviewed the latest code", () => {
      const comments = [...withChanges, say(23, "QA: Applied all\nSecurity: Applied all")];
      expect(evaluate(pull({ comments, lastCodePushedAt: null })).ok).toBe(true);
    });

    describe("when the engineer replies, pushes more code and replies again", () => {
      const architect = say(31, `## Architect review\n\nVerdict: approve${at("b")}`);
      const commits = chain("a", "b");
      const pushedAt = Date.parse(T(25));
      const stale = [
        "The QA verdict is older than the head: code was pushed after the Applied/Declined reply.",
        "The Security verdict is older than the head: code was pushed after the Applied/Declined reply.",
      ];

      it("counts the latest reply, posted after the last push", () => {
        const comments = [withChanges[0], withChanges[1], say(15, "QA: Applied 1.\nSecurity: Applied 1."), say(30, "QA: Applied 1 and 2.\nSecurity: Applied 1 and 2."), architect];
        expect(evaluate(pull({ comments, commits, lastCodePushedAt: pushedAt })).ok).toBe(true);
      });

      it("still blocks when the only reply came before the last push", () => {
        const comments = [withChanges[0], withChanges[1], say(15, "QA: Applied 1.\nSecurity: Applied 1."), architect];
        expect(evaluate(pull({ comments, commits, lastCodePushedAt: pushedAt })).reasons).toEqual(stale);
      });

      it("ignores a later reply from an untrusted author", () => {
        const comments = [withChanges[0], withChanges[1], say(15, "QA: Applied 1.\nSecurity: Applied 1."), say(30, "QA: Applied all.\nSecurity: Applied all.", "someone-else"), say(30, "QA: Applied all.\nSecurity: Applied all.", ME, "Bot"), architect];
        expect(evaluate(pull({ comments, commits, lastCodePushedAt: pushedAt })).reasons).toEqual(stale);
      });

      it("counts a later reply that says Declined", () => {
        const comments = [withChanges[0], withChanges[1], say(15, "QA: Applied 1.\nSecurity: Applied 1."), say(30, "QA: Declined 1 and 2.\nSecurity: Declined 1."), architect];
        expect(evaluate(pull({ comments, commits, lastCodePushedAt: pushedAt })).ok).toBe(true);
      });

      it("keeps a reply posted before the push stale when it is edited after the push", () => {
        const comments = [withChanges[0], withChanges[1], editedAt(say(15, "QA: Applied 1.\nSecurity: Applied 1."), 40), architect];
        expect(evaluate(pull({ comments, commits, lastCodePushedAt: pushedAt })).reasons).toEqual(stale);
      });

      it("stays blocked when two replies came before the push and the older one is edited after it", () => {
        const comments = [withChanges[0], withChanges[1], editedAt(say(15, "QA: Applied 1.\nSecurity: Applied 1."), 40), say(18, "QA: Applied 2.\nSecurity: Applied 2."), architect];
        expect(evaluate(pull({ comments, commits, lastCodePushedAt: pushedAt })).reasons).toEqual(stale);
      });
    });

    describe("when one role posts two verdicts with a reply between them", () => {
      const first = say(10, `## QA review\n\nVerdict: approve with changes${at("a")}`);
      const reply = say(12, "QA: Applied 1.");
      const second = say(14, `## QA review\n\nVerdict: approve with changes${at("a")}`);
      const others = [reviews[1], reviews[2]];

      it("does not count the reply to the earlier verdict", () => {
        expect(evaluate(pull({ comments: [first, reply, second, ...others] })).reasons).toEqual([`The latest QA verdict asks for changes ("approve with changes at ${sha("a")}") and no reply naming QA with Applied or Declined follows it. ${REPLY_FORMAT}`]);
      });

      it("counts a reply after the latest verdict", () => {
        expect(evaluate(pull({ comments: [first, reply, second, say(16, "QA: Applied 2."), ...others] })).ok).toBe(true);
      });
    });
  });

  describe("failing closed on missing data", () => {
    const noRaises: string[] = [];
    const base = () => ({
      pr: { head: { sha: "a".repeat(40), ref: "wp/x", repo: { full_name: REPO } }, state: "open", base: { ref: "main" }, draft: false, changed_files: 1, commits: 1, labels: [{ name: "perf" }], body: "Semver: patch" },
      files: [{ filename: "src/a.ts" }],
      comments: [{ user: { login: ME, type: "User" }, created_at: T(1), updated_at: T(1), body: "hello" }],
      commits: [{ sha: sha("a"), parents: [{ sha: "p" }] }],
      checkRuns: [{ id: 1, name: "test", status: "completed", conclusion: "success", app: { slug: "github-actions" } }],
      checkRunsTotal: 1,
      compare: { behind_by: 0 },
      riskRaisedAt: noRaises,
    });

    it("accepts complete data", () => {
      expect(buildInput(base(), ME, REPO)).toMatchObject({ labels: ["perf"], behindBy: 0, changedFiles: 1 });
    });

    it.each([
      ["no pull request", (r: Record<string, unknown>) => (r.pr = undefined)],
      ["no risk label history", (r: Record<string, unknown>) => (r.riskRaisedAt = undefined)],
      ["a risk label time that is not a time", (r: Record<string, unknown>) => (r.riskRaisedAt = ["soon"])],
      ["no head sha", (r: Record<string, unknown>) => (r.pr = { ...base().pr, head: {} })],
      ["a malformed head sha", (r: Record<string, unknown>) => (r.pr = { ...base().pr, head: { sha: "abc" } })],
      ["a draft pull request", (r: Record<string, unknown>) => (r.pr = { ...base().pr, draft: true })],
      ["a pull request from a fork", (r: Record<string, unknown>) => (r.pr = { ...base().pr, head: { sha: "a".repeat(40), ref: "x", repo: { full_name: "someone/fork" } } })],
      ["a pull request with no head repository", (r: Record<string, unknown>) => (r.pr = { ...base().pr, head: { sha: "a".repeat(40), ref: "x" } })],
      ["a commit list that does not end at the head", (r: Record<string, unknown>) => (r.commits = [{ sha: sha("b"), parents: [{ sha: "p" }] }])],
      ["a closed pull request", (r: Record<string, unknown>) => (r.pr = { ...base().pr, state: "closed" })],
      ["another base", (r: Record<string, unknown>) => (r.pr = { ...base().pr, base: { ref: "dev" } })],
      ["no draft flag", (r: Record<string, unknown>) => (r.pr = { ...base().pr, draft: undefined })],
      ["no changed file count", (r: Record<string, unknown>) => (r.pr = { ...base().pr, changed_files: undefined })],
      ["no labels", (r: Record<string, unknown>) => (r.pr = { ...base().pr, labels: undefined })],
      ["files that could not be listed", (r: Record<string, unknown>) => (r.files = undefined)],
      ["a truncated file list", (r: Record<string, unknown>) => (r.pr = { ...base().pr, changed_files: 3000 })],
      ["a file without a name", (r: Record<string, unknown>) => (r.files = [{}])],
      ["a truncated commit list", (r: Record<string, unknown>) => (r.pr = { ...base().pr, commits: 400 })],
      ["comments that could not be read", (r: Record<string, unknown>) => (r.comments = null)],
      ["a comment without an author", (r: Record<string, unknown>) => (r.comments = [{ created_at: T(1), updated_at: T(1), body: "x" }])],
      ["a comment without a creation time", (r: Record<string, unknown>) => (r.comments = [{ user: { login: ME }, updated_at: T(1), body: "x" }])],
      ["a comment whose creation time is not a time", (r: Record<string, unknown>) => (r.comments = [{ user: { login: ME }, created_at: "soon", updated_at: T(1), body: "x" }])],
      ["check runs cut short", (r: Record<string, unknown>) => (r.checkRunsTotal = 40)],
      ["check runs that could not be read", (r: Record<string, unknown>) => (r.checkRuns = undefined)],
      ["no compare result", (r: Record<string, unknown>) => (r.compare = undefined)],
      ["a compare result without behind_by", (r: Record<string, unknown>) => (r.compare = {})],
    ])("refuses %s", (_name, damage) => {
      const raw: Record<string, unknown> = base();
      damage(raw);
      expect(() => buildInput(raw, ME, REPO)).toThrow(GateDataError);
    });

    it("refuses when the trusted account is unknown", () => {
      expect(() => buildInput(base(), "", REPO)).toThrow(GateDataError);
      expect(() => buildInput(base(), undefined, REPO)).toThrow(GateDataError);
    });
  });
});

describe("risk tiers", () => {
  const file = (filename: string, additions: number, deletions: number) => ({ filename, additions, deletions });
  const tierAndReviewers = (files: Array<{ filename: string; additions: number; deletions: number }>, options: { labels?: string[]; raised?: boolean } = {}) => {
    const paths = files.map((f) => f.filename);
    const tier = riskTier(paths, options);
    const lines = files.reduce((sum, f) => sum + f.additions + f.deletions, 0);
    return { tier: tier.tier, reviewers: requiredReviewers(paths, { tier: tier.tier, files, lines }) };
  };

  it("gives #142, the icon swap, Normal with QA, Product and UX: not four roles, because a 8-line layout.tsx change does not need Architect", () => {
    const pr142 = [
      file("docs/DESIGN.md", 6, 1),
      file("e2e/pwa.spec.ts", 1, 1),
      file("public/apple-touch-icon.png", 0, 0),
      file("public/favicon-32.png", 0, 0),
      file("public/favicon.svg", 1, 0),
      file("public/icon-192.png", 0, 0),
      file("public/icon-512.png", 0, 0),
      file("public/icon-maskable-512.png", 0, 0),
      file("public/icon.svg", 1, 1),
      file("public/sw.js", 2, 2),
      file("src/app/favicon.ico", 0, 0),
      file("src/app/layout.test.ts", 8, 2),
      file("src/app/layout.tsx", 7, 1),
      file("src/app/manifest.test.ts", 6, 4),
      file("src/app/offline/service-worker.test.ts", 3, 3),
    ];
    expect(tierAndReviewers(pr142)).toEqual({ tier: "normal", reviewers: ["qa", "product", "ux"] });
  });

  it("still needs Architect for a layout.tsx change over 10 lines, or when its line count is unknown", () => {
    expect(tierAndReviewers([file("src/app/layout.tsx", 9, 2)]).reviewers).toContain("architect");
    expect(requiredReviewers(["src/app/layout.tsx"], { lines: 8 })).toContain("architect");
  });

  it("gives #146, one e2e spec, Low with QA only, and the full prod-build because e2e/ changed", () => {
    const pr146 = [file("e2e/49-check-fixes.spec.ts", 40, 7)];
    expect(tierAndReviewers(pr146)).toEqual({ tier: "low", reviewers: ["qa"] });
    expect(checksFor("low", ["e2e/49-check-fixes.spec.ts"])).toMatch(/full prod-build with every e2e spec, because e2e\/ changed/);
  });

  it("gives #145 High, because the repository and its data loading feed the projection", () => {
    const pr145 = [
      file("docs/ARCHITECTURE.md", 3, 1),
      file("docs/FEATURES.md", 1, 0),
      file("e2e/63-trip-order.spec.ts", 84, 0),
      file("src/app/account/notice.test.ts", 5, 2),
      file("src/app/home.test.ts", 26, 4),
      file("src/app/page.tsx", 3, 3),
      file("src/app/sign-in/sign-in.module.css", 12, 0),
      file("src/app/sign-in/trip-list.tsx", 33, 16),
      file("src/domain/timeline/trip-grid.ts", 24, 7),
      file("src/domain/timeline/trip-order.test.ts", 97, 0),
      file("src/domain/timeline/trip-order.ts", 85, 0),
      file("src/server/repo/trip-repo.ts", 80, 2),
      file("src/server/services/trip-service.ts", 10, 1),
      file("src/server/services/your-trips.test.ts", 48, 0),
    ];
    expect(tierAndReviewers(pr145)).toEqual({ tier: "high", reviewers: ["qa", "security", "product", "ux", "architect"] });
  });

  it("gives a CSS-only change Low with QA and UX, and the e2e smoke set", () => {
    expect(tierAndReviewers([file("src/app/trips/day.module.css", 4, 2)])).toEqual({ tier: "low", reviewers: ["qa", "ux"] });
    expect(checksFor("low", ["src/app/trips/day.module.css"])).toMatch(/e2e smoke set \(a11y.spec.ts, pwa.spec.ts, sign-in.spec.ts\)/);
    for (const tier of ["low", "normal", "high"]) expect(checksFor(tier, ["src/app/trips/day.module.css"]), tier).toContain("prod-build with");
    for (const tier of ["low", "normal", "high"]) expect(checksFor(tier, ["src/app/trips/day.module.css"]), tier).toContain("the bundle budget");
    expect(checksFor("docs", ["docs/UX.md"])).not.toContain("bundle");
  });

  it("gives a docs change that includes SECURITY.md High", () => {
    expect(tierAndReviewers([file("docs/UX.md", 3, 1), file("docs/SECURITY.md", 2, 0)])).toEqual({ tier: "high", reviewers: ["qa", "security", "architect"] });
  });

  it("gives a new top-level directory High until it is mapped", () => {
    expect(tierAndReviewers([file("infra/main.tf", 10, 0)]).tier).toBe("high");
    expect(tierAndReviewers([file("NOTES.md", 1, 0)]).tier).toBe("high");
    expect(riskTier([]).tier).toBe("high");
  });

  it("keeps documentation alone in the docs tier, and unit tests outside the server Low", () => {
    expect(tierAndReviewers([file("docs/UX.md", 3, 1)])).toEqual({ tier: "docs", reviewers: [] });
    expect(tierAndReviewers([file("src/domain/time/zones.test.ts", 3, 1)])).toEqual({ tier: "low", reviewers: ["qa"] });
  });

  it("does not let a test under a server or permission path drop to Low", () => {
    expect(riskTier(["src/server/services/feed-service.test.ts"]).tier).toBe("normal");
    expect(riskTier(["src/domain/visibility/project.property.test.ts"]).tier).toBe("high");
    expect(riskTier(["src/tools/merge-gate.test.ts"]).tier).toBe("high");
  });

  it("puts services in Normal with Security still required by path, and keeps High for the paths that need Architect and no CI skips", () => {
    for (const path of ["src/server/services/trip-service.ts", "src/server/services/idea-service.ts", "src/server/security/rate-limit.ts", "src/app/api/feed/route.ts", "package.json"]) {
      expect(riskTier([path]).tier, path).toBe("normal");
      expect(requiredReviewers([path], { lines: 20 }), path).toContain("security");
    }
    for (const path of ["src/server/services/deletion-service.ts", "src/server/services/export-service.ts", "src/server/repo/activity-repo.ts", "src/server/db/schema.ts", "drizzle/0009_x.sql", "src/server/import/eml.ts", "src/server/auth/session.ts", "src/proxy.ts", "src/instrumentation.ts", "src/domain/visibility/project.ts", "tools/ci/release.mjs", ".github/workflows/ci.yml"]) {
      expect(riskTier([path]).tier, path).toBe("high");
    }
  });

  it("puts every piece of code that decides who sees what or who can do what in High", () => {
    for (const path of [
      "src/domain/visibility/project.ts",
      "src/domain/ideas/ideas.ts",
      "src/domain/state/item-visibility.machine.ts",
      "src/domain/state/invite.machine.ts",
      "src/domain/state/view-link.machine.ts",
      "src/server/services/sharing-service.ts",
      "src/server/services/view-link-service.ts",
      "src/server/services/member-service.ts",
      "src/server/services/assistant-service.ts",
      "src/server/web.ts",
      "src/server/auth/session.ts",
      "src/app/invite/claim.ts",
      "src/app/api/mcp/[[...token]]/route.ts",
      "src/server/services/leaving-codes.ts",
      "src/domain/people/personal.ts",
      "src/domain/people/first-name.ts",
      "src/domain/people/personal.test.ts",
    ]) {
      expect(riskTier([path]).tier, path).toBe("high");
    }
  });

  it("puts the invite, export and import route handlers outside src/app/api in High, with Security and Architect, and Product as before", () => {
    for (const path of ["src/app/invite/accept/route.ts", "src/app/invite/[token]/route.ts", "src/app/account/export/route.ts"]) {
      expect(riskTier([path]).tier, path).toBe("high");
      expect(requiredReviewers([path], { lines: 20 }), path).toEqual(["qa", "security", "product", "architect"]);
    }
    expect(riskTier(["src/app/invite/accept/nested/deeper.ts"]).tier).toBe("high");
    const ics = "src/app/trips/[tripId]/import/ics/route.ts";
    expect(requiredReviewers([ics], { lines: 20 })).toEqual(["qa", "security", "product"]);
  });

  it("maps every route handler under src/app to Security and Product, whatever the folder", () => {
    for (const path of ["src/app/anything/new/route.ts", "src/app/trips/[tripId]/feed/route.ts", "src/app/health/route.ts"]) {
      const reviewers = requiredReviewers([path], { lines: 20 });
      expect(reviewers, path).toContain("security");
      expect(reviewers, path).toContain("product");
    }
    expect(requiredReviewers(["src/app/anything/new/route.test.ts"], { lines: 20 })).toEqual(["qa"]);
  });

  it("maps a route handler to Security and Product whatever its extension", () => {
    for (const path of ["src/app/x/route.js", "src/app/x/route.jsx", "src/app/x/route.tsx", "src/app/x/route.ts"]) {
      const reviewers = requiredReviewers([path], { lines: 20 });
      expect(reviewers, path).toContain("security");
      expect(reviewers, path).toContain("product");
    }
  });

  it("keeps Product on the src/app .ts files that hold user-facing copy and behaviour", () => {
    for (const path of [
      "src/app/trips/[tripId]/activity/describe.ts",
      "src/app/trips/[tripId]/inbox/messages.ts",
      "src/app/trips/[tripId]/connect/calendar-link-text.ts",
      "src/app/trips/[tripId]/import/ics/problems.ts",
      "src/app/offline/offline-html.ts",
      "src/app/account/confirm.ts",
      "src/app/invite/role-words.ts",
      "src/app/trips/[tripId]/inbox/actions.ts",
    ]) {
      expect(requiredReviewers([path], { lines: 20 }), path).toContain("product");
    }
    expect(requiredReviewers(["src/app/trips/[tripId]/activity/describe.test.ts"], { lines: 20 })).toEqual(["qa"]);
  });

  it("keeps the service worker out of Low, because it is code that runs on every request", () => {
    expect(riskTier(["public/sw.js"]).tier).toBe("normal");
  });

  it("lets the risk:high label raise a tier, keeps it raised after the label is taken off, and never lowers one", () => {
    expect(riskTier(["src/app/trips/day.module.css"], { labels: ["risk:high"] }).tier).toBe("high");
    expect(riskTier(["docs/UX.md"], { labels: ["risk:high"] }).tier).toBe("high");
    expect(riskTier(["src/app/trips/day.module.css"], { raised: true }).tier).toBe("high");
    expect(riskTier(["src/server/repo/trip-repo.ts"], { labels: ["low", "risk:low", "risk:normal"] }).tier).toBe("high");
    expect(riskTier(["src/app/trips/day.module.css"], { labels: ["risk:low"] }).tier).toBe("low");
  });

  it("needs Architect for a Normal change of 400 lines or more, and when the size is unknown", () => {
    expect(requiredReviewers(["src/domain/a.ts"], { lines: 399 })).toEqual(["qa"]);
    expect(requiredReviewers(["src/domain/a.ts"], { lines: 400 })).toEqual(["qa", "architect"]);
    expect(requiredReviewers(["src/domain/a.ts"], {})).toEqual(["qa", "architect"]);
  });

  it("writes the tier comment line agents read", () => {
    const tier = riskTier(["src/app/trips/day.module.css"]);
    expect(tierLine(tier, ["qa", "ux"], ["src/app/trips/day.module.css"])).toMatch(/^Risk: low\. Required: QA, UX\. Checks: test and static \(lint and types\), gitleaks, and prod-build with the e2e smoke set/);
    expect(tierLine(riskTier(["docs/UX.md"]), [], ["docs/UX.md"])).toMatch(/^Risk: docs\. Required: none\. Checks: gitleaks;/);
  });

  it("states the checks ci runs, so a docs/PIPELINE.md change, which is Normal but which ci treats as documentation, says test is skipped", () => {
    const paths = ["docs/PIPELINE.md"];
    const tier = riskTier(paths);
    expect(tier.tier).toBe("normal");
    expect(tierLine(tier, ["qa", "architect"], paths)).toMatch(/Checks: gitleaks; test and static are skipped/);
    expect(checksFor("normal", ["docs/PIPELINE.md", "src/domain/a.ts"])).toMatch(/^test and static/);
    expect(checksFor("low", ["src/app/trips/share.test.ts"])).toContain("postgres runs, because a test under src/app/ changed");
    expect(checksFor("high", ["docs/PIPELINE.md"])).toMatch(/^everything, with no path skips/);
  });

  describe("in the gate", () => {
    const changesRun = (startedAt: string) => ({ id: 99, name: "changes", status: "completed", conclusion: "success", appSlug: "github-actions", startedAt });
    const cssPull = (overrides: Record<string, unknown>) => pull({ files: [{ filename: "src/app/x.module.css" }], changedFiles: 1, ...overrides });
    const highReviews = [...reviews, say(13, `## UX review (lead)\n\nVerdict: approve${at("a")}`)];

    it("asks for Security and Architect, and UX by path, on a pull request the label raised", () => {
      const verdict = evaluate(cssPull({ labels: ["risk:high"], riskRaisedAt: [Date.parse(T(1))], checkRuns: [...greenRuns, changesRun(T(2))], comments: [reviews[0]] }));
      expect(verdict.tier.tier).toBe("high");
      expect(verdict.reasons).toEqual(["No Security review verdict on the pull request.", "No UX lead review verdict on the pull request.", "No Architect review verdict on the pull request."]);
      expect(evaluate(cssPull({ labels: ["risk:high"], riskRaisedAt: [Date.parse(T(1))], checkRuns: [...greenRuns, changesRun(T(2))], comments: highReviews })).ok).toBe(true);
    });

    it("blocks when the label was added after CI decided what to run, until CI runs again", () => {
      const raisedLate = evaluate(cssPull({ labels: ["risk:high"], riskRaisedAt: [Date.parse(T(3))], checkRuns: [...greenRuns, changesRun(T(2))], comments: highReviews }));
      expect(raisedLate.ok).toBe(false);
      expect(raisedLate.reasons).toEqual(["The risk:high label was added after CI last decided what to run on the head. Re-run the ci workflow so it runs everything, with no path skips."]);
      expect(evaluate(cssPull({ labels: ["risk:high"], riskRaisedAt: [Date.parse(T(1))], checkRuns: greenRuns, comments: highReviews })).ok).toBe(false);
    });

    it("keeps the tier raised after the label is taken off", () => {
      const verdict = evaluate(cssPull({ labels: [], riskRaisedAt: [Date.parse(T(1))], checkRuns: [...greenRuns, changesRun(T(2))], comments: [reviews[0]] }));
      expect(verdict.tier.tier).toBe("high");
      expect(verdict.ok).toBe(false);
    });
  });
});
