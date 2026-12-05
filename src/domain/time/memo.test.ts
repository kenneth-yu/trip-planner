import { describe, expect, it } from "vitest";
import { memo } from "./memo";

describe("memo", () => {
  it("computes a key once and returns the same answer after", () => {
    const calls: string[] = [];
    const upper = memo(10, (s: string) => s, (s: string) => {
      calls.push(s);
      return s.toUpperCase();
    });
    expect([upper("a"), upper("b"), upper("a")]).toEqual(["A", "B", "A"]);
    expect(calls).toEqual(["a", "b"]);
  });

  it("remembers a null answer", () => {
    let calls = 0;
    const none = memo(10, (s: string) => s, () => {
      calls += 1;
      return null;
    });
    expect([none("x"), none("x")]).toEqual([null, null]);
    expect(calls).toBe(1);
  });

  it("starts over when it reaches its limit, so it never grows past it", () => {
    const calls: number[] = [];
    const double = memo(2, (n: number) => String(n), (n: number) => {
      calls.push(n);
      return n * 2;
    });
    expect([double(1), double(2), double(3), double(1)]).toEqual([2, 4, 6, 2]);
    expect(calls).toEqual([1, 2, 3, 1]);
  });

  it("keys on the text it is given, not on the object", () => {
    const calls: string[] = [];
    const key = memo(10, (t: { at: string; zone: string }) => `${t.zone} ${t.at}`, (t: { at: string; zone: string }) => {
      calls.push(t.at);
      return t.at.slice(0, 10);
    });
    key({ at: "2026-12-01T10:00:00Z", zone: "Asia/Tokyo" });
    key({ at: "2026-12-01T10:00:00Z", zone: "Asia/Tokyo" });
    key({ at: "2026-12-01T10:00:00Z", zone: "Asia/Hong_Kong" });
    expect(calls).toHaveLength(2);
  });
});
