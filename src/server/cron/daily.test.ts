import { describe, expect, it, vi } from "vitest";
import type { DailyResult } from "../services/gmail-sync-service";
import { bearerMatches, runDaily } from "./daily";

const SECRET = "a-cron-secret-of-length";
const RESULT: DailyResult = { pairs: 0, checked: 0, paused: 0, failed: 0, skipped: 0, stoppedEarly: false };

const jobs = () => ({ gmail: vi.fn(async () => RESULT) });

const request = (authorization?: string) => new Request("http://localhost/api/cron/daily", { headers: authorization ? { authorization } : {} });

describe("the daily cron route", () => {
  it("answers 503 and does nothing when CRON_SECRET is not set", async () => {
    const j = jobs();
    const res = await runDaily(request(`Bearer ${SECRET}`), undefined, j);
    expect(res.status).toBe(503);
    expect(j.gmail).not.toHaveBeenCalled();
  });

  it("answers 503 when CRON_SECRET is too short to be a real secret", async () => {
    const j = jobs();
    const res = await runDaily(request("Bearer short"), "short", j);
    expect(res.status).toBe(503);
    expect(j.gmail).not.toHaveBeenCalled();
  });

  it("answers 401 and does nothing for a missing or wrong bearer", async () => {
    for (const header of [undefined, "Bearer nope", SECRET, `Basic ${SECRET}`, "Bearer ", `Bearer ${SECRET}x`]) {
      const j = jobs();
      const res = await runDaily(request(header), SECRET, j);
      expect(res.status).toBe(401);
      expect(j.gmail).not.toHaveBeenCalled();
    }
  });

  it("runs the Gmail batch once with the right bearer and answers counts only, never cached", async () => {
    const j = jobs();
    const res = await runDaily(request(`Bearer ${SECRET}`), SECRET, j);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ gmail: RESULT });
    expect(j.gmail).toHaveBeenCalledTimes(1);
  });

  it("matches only the exact bearer", () => {
    expect(bearerMatches(`Bearer ${SECRET}`, SECRET)).toBe(true);
    expect(bearerMatches("Bearer", SECRET)).toBe(false);
    expect(bearerMatches(null, SECRET)).toBe(false);
  });
});
