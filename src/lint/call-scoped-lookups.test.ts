import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const SRC = path.resolve(import.meta.dirname, "..");
const MODULE_LEVEL = /^(export\s+)?(const|let|var)\s+\w+(\s*:[^=]+)?\s*=\s*(lookups|memo)\(/;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) return sourceFiles(full);
    return /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [full] : [];
  });
}

describe("a set of lookups lives for one call (ARCHITECTURE.md, Decisions)", () => {
  it("knows a module-level lookups() or memo() when it sees one", () => {
    expect(["const shared = memo((t: string) => t, placeCity);", "export const look: Lookups = lookups();"].every((l) => MODULE_LEVEL.test(l))).toBe(true);
    expect(["  const look = lookups();", "export function lookups(): Lookups {"].some((l) => MODULE_LEVEL.test(l))).toBe(false);
  });

  it("no source file makes lookups() or memo() at module level, where it would outlive the call", () => {
    const moduleLevel = sourceFiles(SRC).flatMap((file) =>
      readFileSync(file, "utf8")
        .split("\n")
        .filter((line) => MODULE_LEVEL.test(line))
        .map((line) => `${path.relative(SRC, file)}: ${line.trim()}`),
    );
    expect(moduleLevel).toEqual([]);
  });
});
