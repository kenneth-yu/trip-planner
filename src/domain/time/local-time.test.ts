import { describe, expect, it } from "vitest";
import { localTimeProblem } from "./local-time";

describe("local times that are ambiguous or do not exist", () => {
  it("knows a time that repeats when the clocks go back", () => {
    expect(localTimeProblem("2026-11-01T01:30", "America/New_York")).toBe("repeats");
    expect(localTimeProblem("2026-11-01T02:30", "America/New_York")).toBeNull();
  });

  it("knows a time that is skipped when the clocks go forward", () => {
    expect(localTimeProblem("2027-03-14T02:30", "America/New_York")).toBe("skipped");
    expect(localTimeProblem("2027-03-14T03:30", "America/New_York")).toBeNull();
  });

  it("has nothing to say about an ordinary time, or a zone without clock changes", () => {
    expect(localTimeProblem("2026-12-05T08:50", "Asia/Tokyo")).toBeNull();
    expect(localTimeProblem("2026-11-01T01:30", "Asia/Tokyo")).toBeNull();
  });
});
