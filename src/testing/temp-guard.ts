import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

export const TEST_TEMP_PREFIX = "trip-planner-test-";

const TOOL_CACHES = [/^node-compile-cache$/, /^tsx-\d+$/];

export function leftBehind(entries: string[]): string[] {
  return entries.filter((name) => !TOOL_CACHES.some((cache) => cache.test(name)));
}

export function leakMessage(left: string[]): string {
  const shown = left.slice(0, 10).join(", ");
  const more = left.length > 10 ? ` and ${left.length - 10} more` : "";
  const count = left.length === 1 ? "1 entry" : `${left.length} entries`;
  return `The test run left ${count} in its temp folder: ${shown}${more}. Make temp folders with makeTempDir from src/testing/temp-dir.ts, which removes them when the test or file ends, even when it fails.`;
}

export default function guardTempDirs() {
  const outer = process.env.TMPDIR;
  const root = mkdtempSync(path.join(os.tmpdir(), TEST_TEMP_PREFIX));
  process.env.TMPDIR = root;
  return () => {
    const left = leftBehind(readdirSync(root));
    rmSync(root, { recursive: true, force: true });
    if (outer === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = outer;
    if (left.length > 0) throw new Error(leakMessage(left));
  };
}
