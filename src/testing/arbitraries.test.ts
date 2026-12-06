import { describe, expect, it } from "vitest";
import { LOCAL_RUN_SHARE, runsFor } from "./arbitraries";

describe("property test runs", () => {
  it("keep the full count in CI and run a quarter of it locally", () => {
    expect(LOCAL_RUN_SHARE).toBe(4);
    expect(runsFor(300, { CI: "true" })).toBe(300);
    expect(runsFor(300, {})).toBe(75);
    expect(runsFor(30, {})).toBe(8);
  });
});
