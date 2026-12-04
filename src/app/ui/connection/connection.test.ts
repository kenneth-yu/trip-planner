import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { clockText } from "@/domain/time/clock";
import { ConnectionProvider, nextProbeDelay, noConnectionLine } from "./connection";
import { isConnectionFailure, KEEP_FIELD, NOT_SAVED, NotSaved, NotSavedLine, saveOrKeep, sendOrLose, type Sent } from "./save";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => undefined }) }));

const appDir = path.join(import.meta.dirname, "..", "..");

function pagesUnder(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return pagesUnder(full);
    return entry.name === "page.tsx" ? [full] : [];
  });
}

const sent = async <T>(run: () => Promise<T>): Promise<Sent<T>> => ({ sent: true, value: await run() });
const notSent = async <T>(): Promise<Sent<T>> => ({ sent: false });

function formOf(entries: [string, string][]): FormData {
  const data = new FormData();
  for (const [name, value] of entries) data.append(name, value);
  return data;
}

describe("the no connection line", () => {
  it("says what loaded when, in the trip's clock words, and nothing personal", () => {
    expect(noConnectionLine(new Date(2026, 11, 4, 15, 42))).toBe("No connection. Showing what loaded at 3:42pm.");
    expect(noConnectionLine(new Date(2026, 11, 4, 9, 5))).toBe("No connection. Showing what loaded at 9:05am.");
    expect(noConnectionLine(new Date(2026, 11, 4, 12, 0))).toBe("No connection. Showing what loaded at noon.");
  });

  it("is an empty status region while online, so it takes no room and covers nothing", () => {
    const html = renderToStaticMarkup(createElement(ConnectionProvider, null, createElement("main", null, "trip")));
    expect(html).toMatch(/<div role="status"><\/div><\/div><main>trip<\/main>/);
    expect(html).not.toContain("No connection");
  });
});

describe("clock words", () => {
  it("writes noon, midnight and h:mm am or pm", () => {
    expect(clockText(0, 0)).toBe("midnight");
    expect(clockText(12, 0)).toBe("noon");
    expect(clockText(0, 30)).toBe("12:30am");
    expect(clockText(12, 15)).toBe("12:15pm");
    expect(clockText(23, 59)).toBe("11:59pm");
  });
});

describe("checking for the connection", () => {
  it("backs off from 2 seconds to at most 30", () => {
    expect([0, 1, 2, 3, 4, 5, 50].map(nextProbeDelay)).toEqual([2000, 4000, 8000, 16000, 30000, 30000, 30000]);
  });
});

describe("a write with no connection", () => {
  it("counts only the browser's network errors as a lost connection", () => {
    for (const message of ["Failed to fetch", "Load failed", "NetworkError when attempting to fetch resource."]) {
      expect(isConnectionFailure(new TypeError(message))).toBe(true);
    }
    expect(isConnectionFailure(new TypeError("x is not a function"))).toBe(false);
    expect(isConnectionFailure(new TypeError("Cannot read properties of undefined (reading 'fetch')"))).toBe(false);
    expect(isConnectionFailure(new TypeError("fetch is not a function"))).toBe(false);
    expect(isConnectionFailure(new Error("Failed to fetch"))).toBe(false);
    expect(isConnectionFailure("Failed to fetch")).toBe(false);
  });

  it("is reported as not sent and marks the connection lost, and is never retried", async () => {
    const lost = vi.fn();
    const run = vi.fn(() => Promise.reject(new TypeError("Failed to fetch")));
    expect(await sendOrLose(run, lost)).toEqual({ sent: false });
    expect(lost).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("lets any other error through, so it still reaches the error page", async () => {
    const lost = vi.fn();
    await expect(sendOrLose(() => Promise.reject(new Error("forbidden")), lost)).rejects.toThrow("forbidden");
    expect(lost).not.toHaveBeenCalled();
  });

  it("keeps the last saved state and a copy of what was typed", async () => {
    const data = formOf([
      [KEEP_FIELD, "form-1"],
      ["title", "Ramen at Ichiran"],
      ["tag", "food"],
      ["tag", "late"],
    ]);
    const action = vi.fn(async () => "saved");
    const result = await saveOrKeep({ state: "before", kept: null }, data, action, notSent);
    expect(result.state).toBe("before");
    expect([...(result.kept ?? new FormData())]).toEqual([
      [KEEP_FIELD, "form-1"],
      ["title", "Ramen at Ichiran"],
      ["tag", "food"],
      ["tag", "late"],
    ]);
  });

  it("forgets the copy once a save goes through, and never sends the form marker to the server", async () => {
    const seen: string[] = [];
    const action = async (_state: string, data: FormData) => {
      seen.push(...data.keys());
      return "saved";
    };
    const result = await saveOrKeep({ state: "before", kept: formOf([["title", "old"]]) }, formOf([[KEEP_FIELD, "form-1"], ["title", "new"]]), action, sent);
    expect(result).toEqual({ state: "saved", kept: null });
    expect(seen).toEqual(["title"]);
  });

  it("shows the exact words only on the form that failed", () => {
    expect(NOT_SAVED).toBe("May not have saved. No connection. Your changes are still here.");
    const other = renderToStaticMarkup(createElement(NotSaved, { kept: formOf([[KEEP_FIELD, "another form"]]) }));
    expect(other).not.toContain(NOT_SAVED);
    expect(renderToStaticMarkup(createElement(NotSaved, { kept: null }))).toMatch(/^<input type="hidden" name="keep:form" value="[^"]+"\/>$/);
    expect(renderToStaticMarkup(createElement(NotSavedLine, { shown: true }))).toContain(`<p role="alert"`);
    expect(renderToStaticMarkup(createElement(NotSavedLine, { shown: false }))).toBe("");
  });
});

describe("every page", () => {
  it("records when it loaded, so the line can say what is showing", () => {
    const pages = pagesUnder(appDir);
    expect(pages.length).toBeGreaterThan(20);
    for (const page of pages) {
      const source = readFileSync(page, "utf8");
      expect(source, path.relative(appDir, page)).toContain("<ShownAt />");
    }
  });
});
