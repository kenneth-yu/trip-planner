import { readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { describe, expect, it } from "vitest";
import { measureAsync, measureSync, median, MIN_SAMPLES, RESULTS_DIR, RETRIES, SAMPLES, TooSlow, withinBudget } from "./harness";

function spin(ms: number): void {
  const until = performance.now() + ms;
  while (performance.now() < until) {
    continue;
  }
}

describe("the perf harness", () => {
  it("takes the same number of samples however fast the function is", () => {
    const quick = measureSync(() => spin(0.01), { name: "quick" });
    const slower = measureSync(() => spin(3), { name: "slower" });
    expect(quick.samples).toBe(SAMPLES);
    expect(slower.samples).toBe(SAMPLES);
    expect(slower.medianMs).toBeGreaterThan(quick.medianMs);
  });

  it("measures the time of one call, not of the batch", () => {
    const { medianMs } = measureSync(() => spin(2), { name: "two milliseconds" });
    expect(medianMs).toBeGreaterThanOrEqual(1.8);
    expect(medianMs).toBeLessThan(6);
  });

  it("stops at the wall clock cap, and a function that cannot give enough samples fails as too slow", () => {
    const started = performance.now();
    expect(() => measureSync(() => spin(40), { name: "far too slow", capMs: 300 })).toThrow(TooSlow);
    expect(performance.now() - started).toBeLessThan(900);
  });

  it("names the measurement and the cap in the failure", () => {
    expect(() => measureSync(() => spin(40), { name: "planCalendarImport/december", capMs: 250 })).toThrow(/planCalendarImport\/december was slower than the 250 ms cap: only \d+ samples fit/);
  });

  it("keeps the median when the cap cuts sampling short but enough samples exist", () => {
    const result = measureSync(() => spin(8), { name: "partly capped", capMs: 400, samples: SAMPLES });
    expect(result.samples).toBeGreaterThanOrEqual(MIN_SAMPLES);
    expect(result.samples).toBeLessThan(SAMPLES);
  });

  it("applies the same cap and minimum to async functions", async () => {
    await expect(measureAsync(async () => spin(40), { name: "slow call", capMs: 300 })).rejects.toThrow(TooSlow);
    const ok = await measureAsync(async () => spin(1), { name: "fast call" });
    expect(ok.samples).toBe(SAMPLES);
  });

  it("records a measurement that was slower than the cap in the results, with its budget", () => {
    const file = `harness-test-${process.pid}`;
    expect(() => measureSync(() => spin(40), { name: "slow", capMs: 250, target: { name: "slow/path", file, budgetMs: 12 } })).toThrow(TooSlow);
    const results = JSON.parse(readFileSync(path.join(RESULTS_DIR, `${file}.json`), "utf8"));
    rmSync(path.join(RESULTS_DIR, `${file}.json`));
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ name: "slow/path", medianMs: null, budgetMs: 12, status: "slower than the cap" });
    expect(results[0].samples).toBeLessThan(MIN_SAMPLES);
  });

  describe("a timing budget on a noisy runner", () => {
    const series = (...medians: number[]) => {
      let call = 0;
      const measure = () => ({ medianMs: medians[call++] ?? Number.POSITIVE_INFINITY, samples: SAMPLES });
      return { measure, calls: () => call };
    };

    it("measures once when the first try is inside the budget", async () => {
      const s = series(32.9);
      expect(await withinBudget(s.measure, 33)).toEqual({ medianMs: 32.9, samples: SAMPLES, attempts: 1 });
      expect(s.calls()).toBe(1);
    });

    it("measures again after noise, such as 33.057 ms against 33 ms, and passes on the faster try", async () => {
      const s = series(33.057, 32.4);
      expect(await withinBudget(s.measure, 33)).toEqual({ medianMs: 32.4, samples: SAMPLES, attempts: 2 });
    });

    it("stays over, with the fastest try, when every try is over: a real regression still fails", async () => {
      const s = series(40, 38, 39, 1);
      expect(RETRIES).toBe(2);
      expect(await withinBudget(s.measure, 33)).toEqual({ medianMs: 38, samples: SAMPLES, attempts: RETRIES + 1 });
      expect(s.calls()).toBe(RETRIES + 1);
    });

    it("works with asynchronous measurements", async () => {
      const values = [130, 110];
      expect(await withinBudget(async () => ({ medianMs: values.shift() ?? 0, samples: 9 }), 120)).toMatchObject({ medianMs: 110, attempts: 2 });
    });
  });

  it("takes the median of an odd and an even number of values", () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(() => median([])).toThrow();
  });
});
