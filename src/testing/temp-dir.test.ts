import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { makeTempDir } from "./temp-dir";
import guardTempDirs, { leakMessage, leftBehind, TEST_TEMP_PREFIX } from "./temp-guard";

const runTmp = process.env.TMPDIR;

afterEach(() => {
  if (runTmp === undefined) delete process.env.TMPDIR;
  else process.env.TMPDIR = runTmp;
});

describe("temp folders made by tests", () => {
  let fromEarlierTest = "";

  it("are made under the run's own temp folder", () => {
    fromEarlierTest = makeTempDir("temp-dir-test-");
    writeFileSync(path.join(fromEarlierTest, "file"), "x");
    expect(existsSync(fromEarlierTest)).toBe(true);
    expect(path.basename(path.dirname(fromEarlierTest))).toMatch(new RegExp(`^${TEST_TEMP_PREFIX}`));
  });

  it("are gone once the test that made them has finished", () => {
    expect(fromEarlierTest).not.toBe("");
    expect(existsSync(fromEarlierTest)).toBe(false);
  });
});

describe("the temp folder guard", () => {
  it("passes a run that left nothing and removes its folder", () => {
    const teardown = guardTempDirs();
    const root = os.tmpdir();
    expect(path.basename(root)).toMatch(new RegExp(`^${TEST_TEMP_PREFIX}`));
    expect(() => teardown()).not.toThrow();
    expect(existsSync(root)).toBe(false);
    expect(process.env.TMPDIR).toBe(runTmp);
  });

  it("fails a run that left a folder behind, names it, and still removes everything", () => {
    const teardown = guardTempDirs();
    const root = os.tmpdir();
    mkdirSync(path.join(root, "fake-gh-abc123"));
    expect(() => teardown()).toThrow(/left 1 entry in its temp folder: fake-gh-abc123\. Make temp folders with makeTempDir/);
    expect(existsSync(root)).toBe(false);
  });

  it("does not count the caches node and tsx keep in the temp folder, and still removes them", () => {
    const teardown = guardTempDirs();
    const root = os.tmpdir();
    mkdirSync(path.join(root, "node-compile-cache"));
    mkdirSync(path.join(root, "tsx-1000"));
    expect(() => teardown()).not.toThrow();
    expect(existsSync(root)).toBe(false);
    expect(leftBehind(["tsx-1000", "node-compile-cache", "tsx-cache-leak", "fake-gh-x"])).toEqual(["tsx-cache-leak", "fake-gh-x"]);
  });

  it("lists at most ten leftovers and counts the rest", () => {
    const left = Array.from({ length: 12 }, (_, i) => `review-state-${i}`);
    expect(leakMessage(left)).toContain("left 12 entries in its temp folder: review-state-0, review-state-1");
    expect(leakMessage(left)).toContain("review-state-9 and 2 more.");
  });
});
