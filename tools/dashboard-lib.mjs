import { latestVerdict, REQUIRED_CHECKS, requiredReviewers, trustedComments } from "./merge-gate-lib.mjs";

export const GATE_MARKER = "<!-- merge-gate -->";
export const ACTIVE_WINDOW_MS = 3 * 60 * 1000;
const IGNORED_CHECKS = /^Vercel\b/;
const ROLE_ORDER = ["qa", "security", "product", "ux", "architect"];
const ROLE_LABEL = { qa: "QA", security: "Security", product: "Product", ux: "UX lead", architect: "Architect" };
const TOOLS = [
  { name: "tests", pattern: /vitest/ },
  { name: "build", pattern: /next build|next-server|next start/ },
  { name: "e2e", pattern: /playwright/ },
  { name: "review server", pattern: /review-server/ },
  { name: "typecheck", pattern: /\btsc\b/ },
  { name: "lint", pattern: /eslint/ },
];

export function parsePlan(text) {
  const seen = new Map();
  for (const line of text.split("\n")) {
    const heading = line.match(/^###\s+(WP-\d+[a-z]?):\s*(.+)$/);
    const bullet = line.match(/^-\s+\*\*(WP-\d+[a-z]?):\s*([^*]+?)\.?\*\*/);
    const found = heading ?? bullet;
    if (!found || seen.has(found[1])) continue;
    seen.set(found[1], { id: found[1], title: found[2].replace(/\s*\(.*\)$/, "").trim(), later: Boolean(bullet) });
  }
  return [...seen.values()];
}

export function packageIdOf(branch) {
  const match = /^wp\/(\d+[a-z]?)-/.exec(branch ?? "");
  return match ? `WP-${match[1]}` : null;
}

export function parseWorktrees(porcelain) {
  const trees = [];
  let current = null;
  for (const line of porcelain.split("\n")) {
    if (line.startsWith("worktree ")) {
      current = { path: line.slice(9), branch: null, head: null, locked: false };
      trees.push(current);
    } else if (current && line.startsWith("HEAD ")) current.head = line.slice(5);
    else if (current && line.startsWith("branch ")) current.branch = line.slice(7).replace(/^refs\/heads\//, "");
    else if (current && line.startsWith("locked")) current.locked = true;
  }
  return trees;
}

export function parseCwds(lsof) {
  const cwds = new Map();
  let pid = null;
  for (const line of lsof.split("\n")) {
    if (line.startsWith("p")) pid = Number(line.slice(1));
    else if (line.startsWith("n") && pid !== null) cwds.set(pid, line.slice(1));
  }
  return cwds;
}

export function parseProcesses(ps) {
  return ps
    .split("\n")
    .slice(1)
    .map((line) => line.trim().match(/^(\d+)\s+([\d.]+)\s+(\d+)\s+(.*)$/))
    .filter((m) => m !== null)
    .map((m) => ({ pid: Number(m[1]), cpu: Number(m[2]), rssKb: Number(m[3]), command: m[4] }));
}

export function toolOf(command) {
  return TOOLS.find((tool) => tool.pattern.test(command))?.name ?? null;
}

export function owningTree(cwd, paths) {
  const inside = paths.filter((p) => cwd === p || cwd.startsWith(`${p}/`));
  return inside.sort((a, b) => b.length - a.length)[0] ?? null;
}

export function processesIn(path, processes, cwds, allPaths = [path]) {
  return processes.filter((p) => {
    const cwd = cwds.get(p.pid);
    return cwd !== undefined && owningTree(cwd, allPaths) === path && toolOf(p.command) !== null;
  });
}

export function agentState({ processes, lastChangeMs, nowMs, pr }) {
  if (processes.length > 0) return "working";
  if (lastChangeMs !== null && nowMs - lastChangeMs < ACTIVE_WINDOW_MS) return "working";
  if (pr) return "pr open";
  return "idle";
}

function checkState(entry) {
  if (entry.status && entry.status !== "COMPLETED") return "running";
  const conclusion = (entry.conclusion ?? entry.state ?? "").toUpperCase();
  if (["SUCCESS", "SKIPPED", "NEUTRAL"].includes(conclusion)) return "pass";
  if (["FAILURE", "ERROR", "TIMED_OUT", "STARTUP_FAILURE", "ACTION_REQUIRED"].includes(conclusion)) return "fail";
  if (conclusion === "CANCELLED") return "cancelled";
  return "running";
}

export function summarizeChecks(rollup) {
  const latest = new Map();
  for (const entry of rollup ?? []) {
    const name = entry.name ?? entry.context;
    if (!name || IGNORED_CHECKS.test(name)) continue;
    const at = entry.completedAt ?? entry.startedAt ?? "";
    const before = latest.get(name);
    if (!before || at >= before.at || before.state === "cancelled") latest.set(name, { at, state: checkState(entry) });
  }
  const required = REQUIRED_CHECKS.map((name) => ({ name, state: latest.get(name)?.state ?? "missing" }));
  const failingOther = [...latest].filter(([name, v]) => !REQUIRED_CHECKS.includes(name) && v.state === "fail").map(([name]) => name);
  let overall = "pass";
  if (required.some((c) => c.state === "fail") || failingOther.length > 0) overall = "fail";
  else if (required.some((c) => c.state === "running")) overall = "running";
  else if (required.some((c) => c.state === "missing")) overall = "waiting";
  return { required, failingOther, overall };
}

export function summarizeVerdicts(comments, headSha, paths, reviewerLogin, context = {}) {
  const needed = new Set(requiredReviewers(paths, context));
  const trusted = trustedComments(
    (comments ?? []).map((c) => ({ author: c.author?.login, body: c.body ?? "", createdAt: c.createdAt })),
    reviewerLogin,
  );
  const latest = new Map();
  for (const role of ROLE_ORDER) {
    const found = latestVerdict(trusted, role);
    if (found) latest.set(role, { ...found.verdict, at: found.comment.createdAt });
  }
  return ROLE_ORDER.filter((role) => needed.has(role) || latest.has(role)).map((role) => {
    const verdict = latest.get(role);
    const fresh = Boolean(verdict?.reviewedSha && headSha && headSha.startsWith(verdict.reviewedSha));
    return { role, label: ROLE_LABEL[role], required: needed.has(role), outcome: verdict?.outcome ?? "none", fresh, at: verdict?.at ?? null };
  });
}

export function gateNote(comments) {
  const gate = [...(comments ?? [])].reverse().find((c) => typeof c.body === "string" && c.body.startsWith(GATE_MARKER));
  if (!gate) return null;
  return gate.body
    .slice(GATE_MARKER.length)
    .split("\n")
    .map((line) => line.replace(/^[-*]\s+/, "").replace(/[*`#]/g, "").trim())
    .filter((line) => line.length > 0 && line !== "Merge gate")
    .slice(0, 6);
}

export function prStage(pr, checks, verdicts) {
  if (pr.isDraft) return "building";
  if (checks.overall === "fail") return "ci failing";
  if (verdicts.some((v) => v.required && v.fresh && v.outcome === "negative")) return "sent back";
  const missing = verdicts.filter((v) => v.required && !(v.fresh && (v.outcome === "positive" || v.outcome === "conditional")));
  if (checks.overall === "running" || checks.overall === "waiting") return missing.length > 0 ? "in review" : "ci running";
  if (missing.length > 0) return "in review";
  return pr.labels.includes("needs-owner") ? "coordinator merges" : "ready to merge";
}

export function packageRows(plan, { prsByBranch, merged, branches }) {
  return plan.map((wp) => {
    const branch = branches.find((b) => packageIdOf(b) === wp.id) ?? null;
    const pr = branch ? prsByBranch.get(branch) ?? null : null;
    const done = merged.find((m) => packageIdOf(m.headRefName) === wp.id || m.title.startsWith(`${wp.id}:`));
    let stage = wp.later ? "later" : "planned";
    if (done) stage = "merged";
    else if (pr) stage = pr.stage;
    else if (branch) stage = "building";
    return { id: wp.id, title: wp.title, stage, pr: pr ? pr.number : done ? done.number : null };
  });
}

export const DEPLOY_WAIT_MIN = 15;

export function readyToDeploy(merged, aheadShas, productionAt = "") {
  return merged.filter((m) => m.changesApp && (aheadShas ? aheadShas.has(m.mergeSha) : !productionAt || m.mergedAt > productionAt));
}

export function isLocalHost(host, port) {
  return typeof host === "string" && [`localhost:${port}`, `127.0.0.1:${port}`, `[::1]:${port}`].includes(host.toLowerCase());
}

export function deployStatus({ needed, onMergeRuns, manualRuns, nowMs }) {
  const active = (r) => r.status !== "completed";
  if (manualRuns.some(active)) return { state: "deploying", minutes: 0 };
  const newest = onMergeRuns.find(active);
  if (needed && newest) {
    const left = Date.parse(newest.createdAt) + DEPLOY_WAIT_MIN * 60000 - nowMs;
    return left > 0 ? { state: "waiting", minutes: Math.max(1, Math.ceil(left / 60000)) } : { state: "deploying", minutes: 0 };
  }
  return { state: needed ? "pending" : "current", minutes: 0 };
}
