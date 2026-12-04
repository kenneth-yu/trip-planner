import { readFileSync } from "node:fs";
import { decide } from "./ci/changed-paths-lib.mjs";

export const CONFIG = JSON.parse(readFileSync(new URL("./merge-gate-config.json", import.meta.url), "utf8"));

export const REQUIRED_CHECKS = CONFIG.requiredChecks;

const compile = (patterns) => patterns.map((pattern) => new RegExp(pattern));
const DOCS_ONLY = compile(CONFIG.docsOnly);
const OWNER_ONLY = compile(CONFIG.ownerOnly);
const WORKFLOW_FILES = compile(CONFIG.workflowFiles);
const SEMVER_PATHS = compile(CONFIG.semver.paths);
const SEMVER_EXCLUDE = compile(CONFIG.semver.exclude);
const MAPPING = Object.fromEntries(Object.entries(CONFIG.reviewers).map(([key, rule]) => [key, { paths: compile(rule.paths), exclude: compile(rule.exclude) }]));

export class GateDataError extends Error {
  constructor(message) {
    super(message);
    this.name = "GateDataError";
  }
}

const VOCABULARY = {
  approve: { positive: "approve", conditional: "approve with changes", negative: "send back" },
  clear: { positive: "clear", conditional: "clear with fixes", negative: "blocked" },
};

const REVIEWERS = [
  { key: "qa", label: "QA", heading: /^##\s+QA review(\s+re-review)?(\s*\(.*\))?\s*$/i, words: VOCABULARY.approve },
  { key: "security", label: "Security", heading: /^##\s+Security review(\s+re-review)?(\s*\(.*\))?\s*$/i, words: VOCABULARY.clear },
  { key: "product", label: "Product", heading: /^##\s+Product review(\s+re-review)?(\s*\(.*\))?\s*$/i, words: VOCABULARY.approve },
  { key: "ux", label: "UX lead", heading: /^##\s+UX review\s*\(lead\)(\s+re-review)?(\s*\(.*\))?\s*$/i, words: VOCABULARY.approve },
  { key: "architect", label: "Architect", heading: /^##\s+Architect review(\s+re-review)?(\s*\(.*\))?\s*$/i, words: VOCABULARY.approve },
];

export function isIntegrationPath(path) {
  return MAPPING.architect.paths.some((pattern) => pattern.test(path));
}

export function isDocsOnly(paths) {
  return paths.length > 0 && paths.every((path) => DOCS_ONLY.some((pattern) => pattern.test(path)));
}

const TIERS = {
  low: compile(CONFIG.tiers.low),
  lowNeedsUx: compile(CONFIG.tiers.lowNeedsUx),
  high: compile(CONFIG.tiers.high),
  knownTopLevel: new Set(CONFIG.tiers.knownTopLevel),
};
const SMALL_CHANGE_EXEMPT = Object.entries(CONFIG.reviewers.architect.smallChangeExempt ?? {}).map(([pattern, most]) => ({ pattern: new RegExp(pattern), most }));
export const RISK_LABEL = CONFIG.riskLabel;
export const TIER_ORDER = ["docs", "low", "normal", "high"];
export const SMOKE_SPECS = CONFIG.tiers.smoke;

const matchesAny = (patterns, path) => patterns.some((pattern) => pattern.test(path));
const mappedTo = (key, path) => matchesAny(MAPPING[key].paths, path) && !matchesAny(MAPPING[key].exclude, path);

function tierOfPath(path) {
  const top = path.split("/")[0];
  if (!TIERS.knownTopLevel.has(top)) return { tier: "high", why: `${path} is under a new top-level path that is not mapped yet` };
  if (matchesAny(TIERS.high, path)) return { tier: "high", why: `${path} is a high-risk path` };
  if (DOCS_ONLY.some((pattern) => pattern.test(path))) return { tier: "docs", why: "" };
  if (matchesAny(TIERS.low, path) && !matchesAny(MAPPING.security.paths, path)) return { tier: "low", why: "" };
  return { tier: "normal", why: `${path} is app or tooling code` };
}

const NO_LABELS = CONFIG.holdLabels.filter(() => false);

export function riskTier(paths, { labels = NO_LABELS, raised = false } = {}) {
  if (!Array.isArray(paths) || paths.length === 0) return { tier: "high", why: "the changed paths are not known" };
  let result = { tier: "docs", why: "only documentation changed" };
  for (const path of paths) {
    const next = tierOfPath(path);
    if (TIER_ORDER.indexOf(next.tier) > TIER_ORDER.indexOf(result.tier)) result = next;
  }
  if (result.tier === "low") result = { tier: "low", why: "only tests, end to end specs, assets or CSS changed" };
  if (result.tier !== "high" && (raised || labels.includes(RISK_LABEL))) result = { tier: "high", why: `the ${RISK_LABEL} label raised it` };
  return result;
}

function exemptSmallChange(path, files) {
  const rule = SMALL_CHANGE_EXEMPT.find((r) => r.pattern.test(path));
  if (!rule) return false;
  const file = (files ?? []).find((f) => f.filename === path);
  if (!file || !Number.isInteger(file.additions) || !Number.isInteger(file.deletions)) return false;
  return file.additions + file.deletions <= rule.most && file.previousFilename === undefined;
}

export function requiredReviewers(paths, context = {}) {
  const tier = context.tier ?? riskTier(paths, context).tier;
  if (tier === "docs") return [];
  const byPath = (key) => paths.some((path) => mappedTo(key, path));
  if (tier === "low") return ["qa", ...(paths.some((path) => matchesAny(TIERS.lowNeedsUx, path)) ? ["ux"] : [])];
  const roles = new Set(["qa"]);
  if (byPath("product")) roles.add("product");
  if (byPath("ux")) roles.add("ux");
  if (tier === "high") {
    roles.add("security");
    roles.add("architect");
  } else {
    if (byPath("security")) roles.add("security");
    if (paths.some((path) => mappedTo("architect", path) && !exemptSmallChange(path, context.files))) roles.add("architect");
    const lines = context.lines;
    if (!Number.isInteger(lines) || lines >= CONFIG.tiers.sizeForArchitect) roles.add("architect");
  }
  return Object.keys(MAPPING).filter((key) => roles.has(key));
}

export function checksFor(tier, paths = []) {
  if (tier === "docs") return "gitleaks; test and static are skipped, and postgres and prod-build pass without running";
  if (tier === "low") {
    return paths.some((path) => path.startsWith("e2e/"))
      ? "test and static (lint and types), gitleaks, and the full prod-build with every e2e spec, because e2e/ changed, and the bundle budget; postgres passes without running"
      : `test and static (lint and types), gitleaks, and prod-build with the e2e smoke set (${SMOKE_SPECS.map((s) => s.replace(/^e2e\//, "")).join(", ")}) and the bundle budget; postgres passes without running`;
  }
  if (tier === "normal") return "test and static (lint and types), postgres when something that can reach the database changed, prod-build with every e2e spec and the bundle budget, gitleaks, and perf (not required) when client or bundle code changed";
  return "everything, with no path skips: test and static (lint and types), postgres, prod-build with every e2e spec and the bundle budget, gitleaks, and perf (not required) for any client or bundle change";
}

const ROLE_LABELS = { qa: "QA", security: "Security", product: "Product", ux: "UX", architect: "Architect" };

export function tierLine(tier, reviewers, paths) {
  const required = reviewers.length > 0 ? reviewers.map((key) => ROLE_LABELS[key]).join(", ") : "none";
  return `Risk: ${tier.tier}. Required: ${required}. Checks: ${checksFor(tier.tier, paths)}.`;
}

export function reviewDepth(tier) {
  return {
    docs: "No review needed.",
    low: "Light review: read the diff, check CI, and run locally only what the change touches, such as the changed e2e spec once. No full local suite.",
    normal: "Standard review: as before, with the local e2e for the changed area plus a11y.",
    high: "Deep review: as before, plus an explicit attack pass (hidden-item leaks, a stranger's access) written in the Security verdict.",
  }[tier.tier];
}

export function touchesWorkflowFiles(paths) {
  return paths.some((path) => WORKFLOW_FILES.some((pattern) => pattern.test(path)));
}

export const WORKFLOW_REASON = "The pull request touches workflow files: needs the owner to merge.";

export function isWorkflowRefusal(text) {
  return /\.github\/workflows/i.test(text) || /\bworkflows?\b[^\n]*\bscope\b|\bscope\b[^\n]*\bworkflows?\b/i.test(text);
}

export function touchesOwnerOnly(paths) {
  return paths.some((path) => OWNER_ONLY.some((pattern) => pattern.test(path)));
}

export function changesApp(paths) {
  return paths.some((path) => SEMVER_PATHS.some((p) => p.test(path)) && !SEMVER_EXCLUDE.some((p) => p.test(path)));
}

function outsideCodeFences(text) {
  let fenced = false;
  const kept = [];
  for (const line of (text ?? "").split("\n")) {
    if (/^\s*(```|~~~)/.test(line)) {
      fenced = !fenced;
      continue;
    }
    if (!fenced) kept.push(line);
  }
  return kept;
}

export function semverOf(body) {
  const declared = outsideCodeFences(body).map((line) => line.trim()).filter((line) => /^semver:/i.test(line));
  if (declared.length !== 1) return { level: null, problem: declared.length === 0 ? "has no Semver line" : "has more than one Semver line" };
  const match = declared[0].match(/^semver:\s*(major|minor|patch)\s*$/i);
  return match ? { level: match[1].toLowerCase(), problem: null } : { level: null, problem: "has a Semver line that is not major, minor or patch" };
}

function lines(body) {
  return body.split("\n").map((line) => line.trim());
}

export function parseVerdict(body) {
  const [heading, ...rest] = lines(body).filter((line) => line.length > 0);
  const reviewer = REVIEWERS.find((r) => heading && r.heading.test(heading));
  if (!reviewer) return null;
  const first = (rest[0] ?? "").replace(/\*/g, "").trim().toLowerCase();
  const match = first.match(/^verdict:\s*(.*)$/);
  const text = match ? match[1] : "";
  const word = [reviewer.words.conditional, reviewer.words.negative, reviewer.words.positive].find((w) => text === w || text.startsWith(`${w} `) || text.startsWith(`${w}.`) || text.startsWith(`${w}(`) || text.startsWith(`${w},`));
  let outcome = "unknown";
  if (word === reviewer.words.positive) outcome = "positive";
  else if (word === reviewer.words.conditional) outcome = "conditional";
  else if (word === reviewer.words.negative) outcome = "negative";
  const reviewed = text.match(/\bat\s+([0-9a-f]{7,40})\b/);
  return { reviewer: reviewer.key, label: reviewer.label, outcome, reviewedSha: reviewed ? reviewed[1] : null, text: text.replace(/[^\x20-\x7e]/g, "").slice(0, 80) };
}

const NAMES = { qa: /^qa\b/i, security: /^security\b/i, product: /^product\b/i, ux: /^ux\b/i, architect: /^architect\b/i };

const ANSWER = /\b(applied|declined)\b/i;

export const REPLY_FORMAT = "Name the role, then Applied or Declined, on one line or on two lines in a row, for example \"QA: Applied 1 and 2, Declined 3.\"";

export function isReplyTo(reviewer, body) {
  if (parseVerdict(body)) return false;
  const plain = lines(body)
    .filter((line) => line.length > 0)
    .map((line) => line.replace(/^[-*\d.)\s]+/, "").replace(/\*/g, ""));
  return plain.some((line, index) => {
    if (!NAMES[reviewer].test(line)) return false;
    if (ANSWER.test(line)) return true;
    const next = plain[index + 1];
    return next !== undefined && /^(applied|declined)\b/i.test(next);
  });
}

export const DECISION_CHECK = "changes";

export function skipIsChosen(checkRuns, paths, changedFiles, raised = true) {
  const decision = latestRuns(checkRuns).get(DECISION_CHECK);
  if (!decision || decision.status !== "completed" || decision.conclusion !== "success") return false;
  return decide({ files: paths, total: changedFiles, raised }).code === false;
}

function latestRuns(checkRuns) {
  const latest = new Map();
  for (const run of checkRuns) {
    if (run.appSlug !== "github-actions") continue;
    const seen = latest.get(run.name);
    if (!seen || run.id > seen.id) latest.set(run.name, run);
  }
  return latest;
}

function reasonsForChecks(input, paths) {
  const latest = latestRuns(input.checkRuns);
  const raised = (input.riskRaisedAt ?? []).length > 0 || (input.labels ?? []).includes(RISK_LABEL);
  const skipChosen = skipIsChosen(input.checkRuns, paths, input.changedFiles, raised);
  const head = headOf(input).slice(0, 7);
  const reasons = [];
  for (const name of REQUIRED_CHECKS) {
    const run = latest.get(name);
    if (!run) reasons.push(`Required check "${name}" has not reported on the head.`);
    else if (run.status === "completed" && run.conclusion === "skipped") {
      if (!(skipChosen && CONFIG.skippableWithoutCode.includes(name))) reasons.push(`CI did not run ${name} on ${head}; push or re-run CI.`);
    } else if (run.status !== "completed" || run.conclusion !== "success") reasons.push(`Required check "${name}" is not green (${run.status === "completed" ? run.conclusion : run.status}).`);
  }
  return reasons;
}

function isVerifiedMerge(commit, verifiedMerges) {
  return commit.parents.length === 2 && verifiedMerges.has(commit.sha);
}

function reachableFrom(parents, start) {
  const seen = new Set();
  const stack = [start];
  while (stack.length > 0) {
    const sha = stack.pop();
    if (seen.has(sha) || !parents.has(sha)) continue;
    seen.add(sha);
    stack.push(...parents.get(sha));
  }
  return seen;
}

export function headOf(input) {
  return input.head ?? input.commits[input.commits.length - 1]?.sha ?? "";
}

export function commitsAfter(commits, reviewedSha, headSha) {
  const parents = new Map(commits.map((c) => [c.sha, c.parents]));
  const fromHead = reachableFrom(parents, headSha);
  if (!fromHead.has(reviewedSha)) return null;
  const fromReviewed = reachableFrom(parents, reviewedSha);
  return commits.filter((c) => fromHead.has(c.sha) && !fromReviewed.has(c.sha));
}

export function codeCommits(commits, verifiedMerges) {
  return commits.filter((commit) => !isVerifiedMerge(commit, verifiedMerges));
}

export function pushStart(commits, verifiedMerges, runsFor) {
  const code = codeCommits(commits, verifiedMerges);
  if (code.length === 0) return null;
  const parents = new Map(commits.map((c) => [c.sha, c.parents]));
  const candidates = commits
    .map((commit) => ({ commit, ancestors: reachableFrom(parents, commit.sha) }))
    .filter(({ ancestors }) => code.every((c) => ancestors.has(c.sha)))
    .sort((a, b) => a.ancestors.size - b.ancestors.size);
  for (const { commit } of candidates) {
    const starts = runsFor(commit.sha)
      .map((run) => Date.parse(run.started_at))
      .filter((value) => Number.isFinite(value));
    if (starts.length > 0) return Math.min(...starts);
  }
  return null;
}

function reasonsForVerdicts(input, reviewers) {
  const needed = new Set(reviewers);
  const required = REVIEWERS.filter((r) => needed.has(r.key));
  const trusted = input.comments
    .filter((c) => c.author === input.reviewerLogin && c.authorType !== "Bot")
    .map((c) => ({ ...c, time: Date.parse(c.updatedAt) }))
    .sort((a, b) => a.time - b.time);
  const head = headOf(input);
  const reasons = [];
  for (const reviewer of required) {
    const verdicts = trusted.map((comment) => ({ comment, verdict: parseVerdict(comment.body) })).filter((x) => x.verdict && x.verdict.reviewer === reviewer.key);
    const latest = verdicts[verdicts.length - 1];
    if (!latest) {
      reasons.push(`No ${reviewer.label} review verdict on the pull request.`);
      continue;
    }
    const { comment, verdict } = latest;
    if (verdict.outcome === "negative" || verdict.outcome === "unknown") {
      reasons.push(`The latest ${reviewer.label} verdict is not positive ("${verdict.text || "no verdict line"}").`);
      continue;
    }
    if (!verdict.reviewedSha) {
      reasons.push(`The ${reviewer.label} verdict does not name the commit it reviewed. Use "Verdict: <word> at <sha>".`);
      continue;
    }
    const reviewed = input.commits.find((c) => c.sha.startsWith(verdict.reviewedSha));
    const after = reviewed ? commitsAfter(input.commits, reviewed.sha, head) : null;
    if (!after) {
      reasons.push(`The ${reviewer.label} verdict names a commit that is not in this pull request.`);
      continue;
    }
    const codeAfter = codeCommits(after, input.verifiedMerges);
    if (verdict.outcome === "positive") {
      if (codeAfter.length > 0) reasons.push(`The ${reviewer.label} verdict is older than the head: it reviewed ${verdict.reviewedSha.slice(0, 7)} and code was pushed after it, or a merge changed the pull request's own diff.`);
      continue;
    }
    const reply = trusted.find((c) => c.time > comment.time && isReplyTo(reviewer.key, c.body));
    if (!reply) {
      reasons.push(`The latest ${reviewer.label} verdict asks for changes ("${verdict.text}") and no reply naming ${reviewer.label} with Applied or Declined follows it. ${REPLY_FORMAT}`);
      continue;
    }
    if (codeAfter.length > 0) {
      if (typeof input.lastCodePushedAt !== "number" || !Number.isFinite(input.lastCodePushedAt)) {
        reasons.push(`Could not tell when the latest code was pushed, so the ${reviewer.label} reply cannot be checked.`);
      } else if (reply.time <= input.lastCodePushedAt) {
        reasons.push(`The ${reviewer.label} verdict is older than the head: code was pushed after the Applied/Declined reply.`);
      }
    }
  }
  return reasons;
}

export function evaluate(input) {
  const paths = input.files.flatMap((f) => [f.filename, f.previousFilename].filter((p) => typeof p === "string"));
  const reasons = [];
  const labels = input.labels ?? [];
  const held = CONFIG.holdLabels.filter((label) => labels.includes(label));
  if (held.length > 0) reasons.push(`The pull request carries the ${held.map((l) => `"${l}"`).join(" and ")} label.`);
  const ownerOnly = touchesOwnerOnly(paths);
  if (ownerOnly) reasons.push("The pull request touches .claude/ or CLAUDE.md, which only the owner may merge.");
  const workflowFiles = touchesWorkflowFiles(paths);
  if (workflowFiles) reasons.push(WORKFLOW_REASON);
  const checkReasons = reasonsForChecks(input, paths);
  reasons.push(...checkReasons);
  if (input.files.length !== input.changedFiles) reasons.push(`Only ${input.files.length} of ${input.changedFiles} changed files could be read, so the reviewers it needs cannot be worked out.`);
  const raisedAt = input.riskRaisedAt ?? [];
  const tier = riskTier(paths, { labels, raised: raisedAt.length > 0 });
  const reviewers = requiredReviewers(paths, { tier: tier.tier, files: input.files, lines: input.lines });
  if (raisedAt.length > 0 || labels.includes(RISK_LABEL)) {
    const ciStarts = input.checkRuns.filter((r) => r.appSlug === "github-actions" && r.name === "changes").map((r) => Date.parse(r.startedAt ?? ""));
    const ciStart = ciStarts.length > 0 ? Math.max(...ciStarts) : Number.NaN;
    if (!Number.isFinite(ciStart) || Math.max(...raisedAt) > ciStart) reasons.push(`The ${RISK_LABEL} label was added after CI last decided what to run on the head. Re-run the ci workflow so it runs everything, with no path skips.`);
  }
  reasons.push(...reasonsForVerdicts(input, reviewers));
  if (changesApp(paths)) {
    const semver = semverOf(input.body);
    if (semver.problem) reasons.push(`The pull request body ${semver.problem}. A pull request that changes the app needs exactly one line "Semver: major", "Semver: minor" or "Semver: patch".`);
  }
  const behindKnown = Number.isInteger(input.behindBy);
  if (!behindKnown) reasons.push("Could not tell whether the branch is behind main.");
  return { ok: reasons.length === 0, approved: reasons.every((reason) => checkReasons.includes(reason)), reasons, behind: behindKnown && input.behindBy > 0, tier, reviewers, needsOwner: ownerOnly || workflowFiles, held: held.length > 0 };
}

function need(condition, message) {
  if (!condition) throw new GateDataError(message);
}

export const HOLD_LABELS = CONFIG.holdLabels;

export function buildInput(raw, reviewerLogin, repo) {
  const { pr, files, comments, commits, checkRuns, checkRunsTotal, compare, riskRaisedAt } = raw;
  need(pr && typeof pr === "object", "The pull request could not be read.");
  need(typeof pr.head?.sha === "string" && /^[0-9a-f]{40}$/.test(pr.head.sha), "The head commit id is missing or malformed.");
  need(pr.state === "open" && pr.base?.ref === "main", "The pull request is not an open pull request against main.");
  need(typeof pr.draft === "boolean", "Whether the pull request is a draft is missing.");
  need(pr.draft === false, "The pull request is a draft.");
  need(typeof repo === "string" && pr.head?.repo?.full_name === repo, "The pull request does not come from this repository.");
  need(Number.isInteger(pr.changed_files), "The changed file count is missing.");
  need(Number.isInteger(pr.commits), "The commit count is missing.");
  need(Array.isArray(pr.labels), "The labels are missing.");
  need(Array.isArray(files) && files.every((f) => typeof f.filename === "string"), "The changed files could not be listed.");
  need(files.length === pr.changed_files, `Only ${files.length} of ${pr.changed_files} changed files could be listed.`);
  need(Array.isArray(commits) && commits.every((c) => typeof c.sha === "string" && Array.isArray(c.parents)), "The commits could not be listed.");
  need(commits.length === pr.commits, `Only ${commits.length} of ${pr.commits} commits could be listed.`);
  need(commits.length > 0 && commits[commits.length - 1].sha === pr.head.sha, "The last listed commit is not the head, so the commit list is not current.");
  need(Array.isArray(comments) && comments.every((c) => typeof c.user?.login === "string" && typeof c.updated_at === "string" && typeof c.body === "string"), "The comments could not be read.");
  need(Array.isArray(checkRuns) && Number.isInteger(checkRunsTotal) && checkRuns.length === checkRunsTotal, "The check runs could not all be read.");
  need(Number.isInteger(compare?.behind_by), "How far the branch is behind main could not be read.");
  need(Array.isArray(riskRaisedAt) && riskRaisedAt.every((t) => typeof t === "string" && Number.isFinite(Date.parse(t))), `When the ${RISK_LABEL} label was added could not be read.`);
  need(typeof reviewerLogin === "string" && reviewerLogin.length > 0, "The trusted reviewer account is not known.");
  return {
    reviewerLogin,
    head: pr.head.sha,
    labels: pr.labels.map((l) => l.name),
    body: pr.body ?? "",
    files: files.map((f) => ({ filename: f.filename, previousFilename: f.previous_filename, additions: f.additions, deletions: f.deletions })),
    lines: Number.isInteger(pr.additions) && Number.isInteger(pr.deletions) ? pr.additions + pr.deletions : null,
    riskRaisedAt: riskRaisedAt.map((t) => Date.parse(t)),
    changedFiles: pr.changed_files,
    comments: comments.map((c) => ({ author: c.user.login, authorType: c.user.type, body: c.body, updatedAt: c.updated_at })),
    commits: commits.map((c) => ({ sha: c.sha, parents: c.parents.map((p) => p.sha) })),
    checkRuns: checkRuns.map((r) => ({ id: r.id, name: r.name, status: r.status, conclusion: r.conclusion, appSlug: r.app ? r.app.slug : "", startedAt: r.started_at })),
    behindBy: compare.behind_by,
    verifiedMerges: raw.verifiedMerges ?? new Set(),
    lastCodePushedAt: raw.lastCodePushedAt ?? null,
  };
}
