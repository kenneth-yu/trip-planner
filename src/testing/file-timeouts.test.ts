import { existsSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { FILE_TIMEOUTS } from "./file-timeouts";
import { runsFor } from "./arbitraries";

describe("per-file test timeouts", () => {
  it("name only files that exist, so a moved file does not silently lose its limit", () => {
    for (const file of Object.keys(FILE_TIMEOUTS)) expect(existsSync(path.join(process.cwd(), file)), file).toBe(true);
  });

  it("only ever raise the limit above the default", () => {
    for (const [file, ms] of Object.entries(FILE_TIMEOUTS)) expect(ms, file).toBeGreaterThan(5_000);
  });
});

describe("property test runs", () => {
  it("keep the full count in CI and run a quarter of it locally", () => {
    expect(runsFor(300, { CI: "true" })).toBe(300);
    expect(runsFor(300, {})).toBe(75);
    expect(runsFor(30, {})).toBe(8);
  });
});
