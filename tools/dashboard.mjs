import { execFile } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { changesApp } from "./merge-gate-lib.mjs";
import { agentState, gateNote, packageIdOf, packageRows, parseCwds, parsePlan, parseProcesses, parseWorktrees, processesIn, deployStatus, isLocalHost, prStage, readyToDeploy, summarizeChecks, summarizeVerdicts, toolOf } from "./dashboard-lib.mjs";

const run = promisify(execFile);
const REPO = "kenneth-yu/trip-planner";
const OWNER = REPO.split("/")[0];
const PORT = Number(process.env.DASHBOARD_PORT ?? 8790);
const LOCAL_EVERY_MS = 4000;
const GITHUB_EVERY_MS = 45000;
const PAGE = readFileSync(new URL("./dashboard.html", import.meta.url), "utf8");

async function sh(cmd, args, opts = {}) {
  const { stdout } = await run(cmd, args, { encoding: "utf8", maxBuffer: 32 * 1024 * 1024, timeout: 30000, ...opts });
  return stdout;
}

async function processCwds() {
  try {
    return await sh("lsof", ["-a", "-d", "cwd", "-c", "node", "-Fn"]);
  } catch (error) {
    const noMatch = error instanceof Error && "code" in error && error.code === 1 && "stdout" in error && error.stdout === "";
    if (noMatch) return "";
    throw error;
  }
}

async function mainCheckout() {
  const list = parseWorktrees(await sh("git", ["worktree", "list", "--porcelain"]));
  return list[0].path;
}

const MAIN = await mainCheckout();
const PIPELINE = path.join(MAIN, ".pipeline");

const state = { startedAt: new Date().toISOString(), local: null, github: null, errors: {} };
const clients = new Set();

function readText(file) {
  return existsSync(file) ? readFileSync(file, "utf8") : "";
}

function newestChange(tree, porcelain) {
  let newest = null;
  for (const line of porcelain.split("\n")) {
    const file = line.slice(3).trim().split(" -> ").pop();
    if (!file) continue;
    const full = path.join(tree, file);
    if (!existsSync(full)) continue;
    const ms = statSync(full).mtimeMs;
    if (newest === null || ms > newest) newest = ms;
  }
  return newest;
}

async function worktreeInfo(tree, processes, cwds, allPaths) {
  const [status, log] = await Promise.all([sh("git", ["-C", tree.path, "status", "--porcelain"]), sh("git", ["-C", tree.path, "log", "-1", "--format=%ct%x09%s"])]);
  const [ct, subject] = log.trim().split("\t");
  const procs = processesIn(tree.path, processes, cwds, allPaths);
  const lastChangeMs = newestChange(tree.path, status);
  return {
    path: tree.path,
    name: tree.path === MAIN ? "main checkout" : path.basename(tree.path),
    branch: tree.branch,
    packageId: packageIdOf(tree.branch),
    dirty: status.split("\n").filter((l) => l.trim().length > 0).length,
    lastCommitAt: ct ? new Date(Number(ct) * 1000).toISOString() : null,
    lastCommit: subject ?? "",
    lastChangeAt: lastChangeMs ? new Date(lastChangeMs).toISOString() : null,
    lastChangeMs,
    tools: [...new Set(procs.map((p) => toolOf(p.command)))],
    cpu: Math.round(procs.reduce((sum, p) => sum + p.cpu, 0)),
    memMb: Math.round(procs.reduce((sum, p) => sum + p.rssKb, 0) / 1024),
  };
}

async function collectLocal() {
  const [porcelain, ps, lsof] = await Promise.all([
    sh("git", ["-C", MAIN, "worktree", "list", "--porcelain"]),
    sh("ps", ["-axo", "pid=,pcpu=,rss=,command="]).then((out) => `PID\n${out}`),
    processCwds(),
  ]);
  const processes = parseProcesses(ps);
  const cwds = parseCwds(lsof);
  const listed = parseWorktrees(porcelain);
  const allPaths = listed.map((t) => t.path);
  const trees = await Promise.all(listed.map((t) => worktreeInfo(t, processes, cwds, allPaths)));
  const blockersDir = path.join(PIPELINE, "blockers");
  const blockers = existsSync(blockersDir) ? readdirSync(blockersDir).filter((f) => f.endsWith(".md")) : [];
  const specsDir = path.join(PIPELINE, "specs");
  const specs = existsSync(specsDir) ? readdirSync(specsDir).filter((f) => f.endsWith(".md")).map((f) => f.replace(/\.md$/, "")) : [];
  const status = readText(path.join(PIPELINE, "status.md"));
  const [load1] = os.loadavg();
  const nodeProcs = processes.filter((p) => /\bnode\b|next-server|playwright|chrom/i.test(p.command));
  state.local = {
    at: new Date().toISOString(),
    machine: {
      cpus: os.cpus().length,
      load1: Math.round(load1 * 10) / 10,
      memUsedPct: Math.round((1 - os.freemem() / os.totalmem()) * 100),
      memTotalGb: Math.round(os.totalmem() / 1024 ** 3),
      devCpu: Math.round(nodeProcs.reduce((sum, p) => sum + p.cpu, 0)),
      devMemMb: Math.round(nodeProcs.reduce((sum, p) => sum + p.rssKb, 0) / 1024),
    },
    trees,
    plan: parsePlan(readText(path.join(PIPELINE, "plan.md"))),
    specs,
    blockers,
    statusLines: status
      .split("\n")
      .filter((l) => l.startsWith("- "))
      .map((l) => l.slice(2).replace(/[*`]/g, ""))
      .slice(0, 12),
  };
}

async function ghJson(args) {
  return JSON.parse(await sh("gh", args));
}

async function ghJsonOrNull(args) {
  try {
    return await ghJson(args);
  } catch {
    return null;
  }
}

async function collectGithub() {
  const [open, merged, runs, onMergeRuns, manualRuns, production, ahead, release, rate] = await Promise.all([
    ghJson(["pr", "list", "-R", REPO, "--state", "open", "--limit", "50", "--json", "number,title,headRefName,headRefOid,isDraft,labels,statusCheckRollup,comments,files,url,updatedAt"]),
    ghJson(["pr", "list", "-R", REPO, "--state", "merged", "--limit", "30", "--json", "number,title,headRefName,mergedAt,mergeCommit,files,url"]),
    ghJson(["run", "list", "-R", REPO, "--limit", "40", "--json", "databaseId,workflowName,headBranch,status,conclusion,createdAt,updatedAt,event,url"]),
    ghJson(["run", "list", "-R", REPO, "--workflow", "deploy-on-merge.yml", "--limit", "5", "--json", "status,conclusion,createdAt,url"]),
    ghJson(["run", "list", "-R", REPO, "--workflow", "deploy-prod.yml", "--limit", "3", "--json", "status,conclusion,createdAt,url"]),
    ghJsonOrNull(["api", `repos/${REPO}/branches/production`]),
    ghJsonOrNull(["api", `repos/${REPO}/compare/production...main?per_page=100`]),
    ghJson(["release", "list", "-R", REPO, "--limit", "1", "--json", "tagName,publishedAt"]),
    ghJson(["api", "rate_limit"]),
  ]);
  const prs = open.map((pr) => {
    const paths = (pr.files ?? []).map((f) => f.path);
    const checks = summarizeChecks(pr.statusCheckRollup);
    const labels = (pr.labels ?? []).map((l) => l.name);
    const files = (pr.files ?? []).map((f) => ({ filename: f.path, additions: f.additions, deletions: f.deletions }));
    const lines = files.every((f) => Number.isInteger(f.additions) && Number.isInteger(f.deletions)) ? files.reduce((sum, f) => sum + f.additions + f.deletions, 0) : null;
    const verdicts = summarizeVerdicts(pr.comments, pr.headRefOid, paths, OWNER, { labels, files, lines });
    const base = { number: pr.number, title: pr.title, branch: pr.headRefName, isDraft: pr.isDraft, labels, url: pr.url, updatedAt: pr.updatedAt, head: pr.headRefOid.slice(0, 7) };
    return { ...base, checks, verdicts, gate: gateNote(pr.comments), stage: prStage({ isDraft: pr.isDraft, labels }, checks, verdicts), packageId: packageIdOf(pr.headRefName) };
  });
  const lastDeploy = production ? { sha: production.commit.sha.slice(0, 7), mergedAt: production.commit.commit.committer.date } : null;
  const aheadComplete = ahead !== null && ahead.commits.length >= ahead.ahead_by;
  const aheadShas = aheadComplete ? new Set(ahead.commits.map((c) => c.sha)) : null;
  const deployNeeded = ahead ? changesApp((ahead.files ?? []).map((f) => f.filename)) : true;
  const mergedRows = merged.map((m) => ({ number: m.number, title: m.title, headRefName: m.headRefName, mergedAt: m.mergedAt, mergeSha: m.mergeCommit?.oid ?? null, url: m.url, changesApp: changesApp((m.files ?? []).map((f) => f.path)) }));
  state.github = {
    at: new Date().toISOString(),
    prs,
    merged: mergedRows.slice(0, 12),
    mergedAll: mergedRows,
    runs: runs.filter((r) => r.status !== "completed").slice(0, 15),
    recentFailures: runs.filter((r) => r.status === "completed" && r.conclusion === "failure").slice(0, 5),
    lastDeploy,
    aheadShas: aheadShas ? [...aheadShas] : null,
    deployNeeded,
    onMergeRuns,
    manualRuns,
    release: release[0] ?? null,
    rate: { remaining: rate.resources.core.remaining, limit: rate.resources.core.limit },
  };
}

function publicTree(tree) {
  return Object.fromEntries(Object.entries(tree).filter(([key]) => key !== "path"));
}

function snapshot() {
  const local = state.local;
  const github = state.github;
  const prsByBranch = new Map((github?.prs ?? []).map((pr) => [pr.branch, pr]));
  const branches = [...(local?.trees ?? []).map((t) => t.branch).filter(Boolean), ...prsByBranch.keys()];
  const packages = local ? packageRows(local.plan, { prsByBranch, merged: github?.mergedAll ?? [], branches }).map((row) => ({ ...row, spec: local.specs.includes(row.id) })) : [];
  const nowMs = Date.now();
  const agents = (local?.trees ?? []).map((t) => ({ ...publicTree(t), state: t.path === MAIN ? (t.tools.length > 0 ? "working" : "idle") : agentState({ processes: t.tools, lastChangeMs: t.lastChangeMs, nowMs, pr: prsByBranch.get(t.branch) ?? null }), pr: prsByBranch.get(t.branch)?.number ?? null }));
  const ready = github ? readyToDeploy(github.mergedAll, github.aheadShas ? new Set(github.aheadShas) : null, github.lastDeploy?.mergedAt ?? "") : [];
  const deployState = github ? deployStatus({ needed: github.deployNeeded, onMergeRuns: github.onMergeRuns, manualRuns: github.manualRuns, nowMs }) : { state: "current", minutes: 0 };
  return {
    now: new Date(nowMs).toISOString(),
    startedAt: state.startedAt,
    errors: state.errors,
    machine: local?.machine ?? null,
    agents,
    packages,
    prs: github?.prs ?? [],
    runs: github?.runs ?? [],
    recentFailures: github?.recentFailures ?? [],
    merged: github?.merged ?? [],
    deploy: { last: github?.lastDeploy ?? null, state: deployState.state, minutes: deployState.minutes, ready: ready.map((m) => ({ number: m.number, title: m.title, url: m.url })), release: github?.release ?? null },
    blockers: local?.blockers ?? [],
    statusLines: local?.statusLines ?? [],
    rate: github?.rate ?? null,
    githubAt: github?.at ?? null,
    localAt: local?.at ?? null,
  };
}

function broadcast() {
  const data = `data: ${JSON.stringify(snapshot())}\n\n`;
  for (const res of clients) res.write(data);
}

function loop(name, fn, everyMs) {
  const tick = async () => {
    try {
      await fn();
      delete state.errors[name];
    } catch (error) {
      state.errors[name] = error instanceof Error ? error.message.split("\n")[0].slice(0, 200) : "unknown error";
    }
    broadcast();
    setTimeout(tick, everyMs);
  };
  return tick();
}

const HEADERS = {
  "Content-Security-Policy": "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'self' http://localhost:* http://127.0.0.1:*",
  "X-Content-Type-Options": "nosniff",
  "Cache-Control": "no-store",
};

const server = createServer((req, res) => {
  if (!isLocalHost(req.headers.host, PORT)) {
    res.writeHead(421, HEADERS);
    res.end("Misdirected request");
    return;
  }
  if (req.url === "/events") {
    res.writeHead(200, { ...HEADERS, "Content-Type": "text/event-stream", Connection: "keep-alive" });
    res.write(`data: ${JSON.stringify(snapshot())}\n\n`);
    clients.add(res);
    req.on("close", () => clients.delete(res));
    return;
  }
  if (req.url === "/state.json") {
    res.writeHead(200, { ...HEADERS, "Content-Type": "application/json" });
    res.end(JSON.stringify(snapshot()));
    return;
  }
  if (req.url === "/" || req.url === "/index.html") {
    res.writeHead(200, { ...HEADERS, "Content-Type": "text/html; charset=utf-8" });
    res.end(PAGE);
    return;
  }
  res.writeHead(404, HEADERS);
  res.end("Not found");
});

server.listen(PORT, "127.0.0.1", () => {
  process.stdout.write(`Pipeline dashboard: http://localhost:${PORT} (local every ${LOCAL_EVERY_MS / 1000}s, GitHub every ${GITHUB_EVERY_MS / 1000}s; Ctrl-C to stop)\n`);
});

loop("local", collectLocal, LOCAL_EVERY_MS);
loop("github", collectGithub, GITHUB_EVERY_MS);
setInterval(() => {
  for (const res of clients) res.write(": keepalive\n\n");
}, 20000);
