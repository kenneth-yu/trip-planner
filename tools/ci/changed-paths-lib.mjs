export const LISTING_CAP = 3000;

const DOCS_ONLY = [/^docs\/(?!STATECHARTS\.md$).+\.md$/, /^[^/]+\.md$/, /^\.pipeline\//];

const NO_DATABASE = [
  /^\.pipeline\//,
  /^e2e\//,
  /^public\//,
  /\.css$/,
  /^perf\//,
  /^src\/domain\//,
  /^src\/lint\//,
  /^tools\/(dashboard|lint|merge-gate|phone-frame|pipeline-metrics)/,
  /^\.github\/workflows\/(?!ci\.yml$)/,
  /^\.github\/(?!workflows\/)/,
  /^lighthouserc\.json$/,
  /^playwright\.config\.ts$/,
  /^vitest\.perf\.config\.mts$/,
  /^vitest\.mutation\.config\.mts$/,
  /^stryker\.config\.json$/,
  /^scripts\/bundle-budget(\.test)?\.ts$/,
  /^\.gitleaks(\.toml|ignore)$/,
];

function listingTrusted(files, total) {
  if (!Array.isArray(files) || files.length === 0) return false;
  if (!Number.isInteger(total) || total >= LISTING_CAP) return false;
  return true;
}

export function isDocsPath(path) {
  return DOCS_ONLY.some((pattern) => pattern.test(path));
}

export function codeChanged({ files, total }) {
  if (!listingTrusted(files, total)) return true;
  return !files.every(isDocsPath);
}

export function postgresNeeded({ files, total }) {
  if (!listingTrusted(files, total)) return true;
  return !files.every((path) => isDocsPath(path) || NO_DATABASE.some((pattern) => pattern.test(path)));
}
