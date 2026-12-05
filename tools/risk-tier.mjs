import { readFileSync } from "node:fs";

export const CONFIG = JSON.parse(readFileSync(new URL("./merge-gate-config.json", import.meta.url), "utf8"));

export const compile = (patterns) => patterns.map((pattern) => new RegExp(pattern));
export const DOCS_ONLY = compile(CONFIG.docsOnly);
export const MAPPING = Object.fromEntries(Object.entries(CONFIG.reviewers).map(([key, rule]) => [key, { paths: compile(rule.paths), exclude: compile(rule.exclude) }]));

export const TIERS = {
  low: compile(CONFIG.tiers.low),
  lowNeedsUx: compile(CONFIG.tiers.lowNeedsUx),
  high: compile(CONFIG.tiers.high),
  knownTopLevel: new Set(CONFIG.tiers.knownTopLevel),
};
export const RISK_LABEL = CONFIG.riskLabel;
export const TIER_ORDER = ["docs", "low", "normal", "high"];
export const SMOKE_SPECS = CONFIG.tiers.smoke;

export const matchesAny = (patterns, path) => patterns.some((pattern) => pattern.test(path));
export const mappedTo = (key, path) => matchesAny(MAPPING[key].paths, path) && !matchesAny(MAPPING[key].exclude, path);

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
