import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { memo } from "./memo";
import { lookups } from "./lookups";

const SRC = path.resolve(import.meta.dirname, "../..");

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) return sourceFiles(full);
    return /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [full] : [];
  });
}

describe("a set of lookups lives for one call", () => {
  it("no source file makes lookups() or memo() at module level, where it would outlive the call", () => {
    const moduleLevel = sourceFiles(SRC).flatMap((file) =>
      readFileSync(file, "utf8")
        .split("\n")
        .filter((line) => /^(export\s+)?(const|let|var)\s+\w+(\s*:[^=]+)?\s*=\s*(lookups|memo)\(/.test(line))
        .map((line) => `${path.relative(SRC, file)}: ${line.trim()}`),
    );
    expect(moduleLevel).toEqual([]);
  });
});

describe("memo", () => {
  it("computes a key once and returns the same answer after", () => {
    const calls: string[] = [];
    const upper = memo((s: string) => s, (s: string) => {
      calls.push(s);
      return s.toUpperCase();
    });
    expect([upper("a"), upper("b"), upper("a")]).toEqual(["A", "B", "A"]);
    expect(calls).toEqual(["a", "b"]);
  });

  it("remembers a null answer", () => {
    let calls = 0;
    const none = memo((s: string) => s, () => {
      calls += 1;
      return null;
    });
    expect([none("x"), none("x")]).toEqual([null, null]);
    expect(calls).toBe(1);
  });

  it("keys on the text it is given, not on the object", () => {
    const calls: string[] = [];
    const key = memo((t: { at: string; zone: string }) => `${t.zone} ${t.at}`, (t: { at: string; zone: string }) => {
      calls.push(t.at);
      return t.at.slice(0, 10);
    });
    key({ at: "2026-12-01T10:00:00Z", zone: "Asia/Tokyo" });
    key({ at: "2026-12-01T10:00:00Z", zone: "Asia/Tokyo" });
    key({ at: "2026-12-01T10:00:00Z", zone: "Asia/Hong_Kong" });
    expect(calls).toHaveLength(2);
  });

  it("starts empty for every new memo, so one call never sees another call's answers", () => {
    let calls = 0;
    const make = () => memo((s: string) => s, (s: string) => {
      calls += 1;
      return s;
    });
    make()("a");
    make()("a");
    expect(calls).toBe(2);
  });
});

describe("lookups", () => {
  it("give the same local date, instant and city as the direct functions, keyed on zone and instant", () => {
    const look = lookups();
    const tokyo = { at: "2026-12-01T16:00:00.000Z", zone: "Asia/Tokyo" };
    const newYork = { at: "2026-12-01T16:00:00.000Z", zone: "America/New_York" };
    expect([look.dateKey(tokyo), look.dateKey(newYork), look.dateKey(tokyo)]).toEqual(["2026-12-02", "2026-12-01", "2026-12-02"]);
    expect([look.ms(tokyo), look.ms(tokyo.at)]).toEqual([Date.parse(tokyo.at), Date.parse(tokyo.at)]);
  });
});
