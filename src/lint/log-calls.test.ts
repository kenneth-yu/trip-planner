import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) return files(full);
    return /\.(ts|tsx)$/.test(e.name) && !e.name.includes(".test.") ? [full] : [];
  });
}

describe("what the app writes to its logs", () => {
  const src = path.join(import.meta.dirname, "..");
  const calls = files(src).flatMap((file) => (readFileSync(file, "utf8").match(/console\.\w+\([^;]*\);/g) ?? []).map((c) => ({ file: path.relative(src, file), call: c })));

  it("never includes an error's message, which can carry stored text or query values", () => {
    expect(calls.filter((c) => /\.message\b|\bJSON\.stringify\b|\berror\)|\be\)/.test(c.call))).toEqual([]);
  });

  it("logs only fixed text, ids and error names", () => {
    const interpolated = calls.flatMap((c) => [...c.call.matchAll(/\$\{([^}]*)\}/g)].map((m) => m[1] ?? ""));
    const allowed = /^(rule\.name|RATE_RULES\.signIn\.name|mirrorId|user\.id|tripId|mirror\.userId|o\.userId|o\.errorName|intent|e instanceof Error \? e\.name : "unknown( error)?"|error instanceof Error \? error\.name : "unknown( error)?"|e\.name|[a-z]+Id)$/;
    expect(interpolated.filter((x) => !allowed.test(x.trim()))).toEqual([]);
  });
});
