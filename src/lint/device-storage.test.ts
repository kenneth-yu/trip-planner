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

describe("writes to the device", () => {
  const src = path.join(import.meta.dirname, "..");
  const uses = files(src).flatMap((file) => {
    const text = readFileSync(file, "utf8");
    const found = text.match(/\b(sessionStorage|localStorage|indexedDB)\b/g) ?? [];
    return found.length ? [`${path.relative(src, file)}: ${[...new Set(found)].join(", ")}`] : [];
  });

  it("only the add forms' last choices and sign out's clearing use web storage, and docs/SECURITY.md documents every key", () => {
    expect(uses).toEqual([
      "app/trips/[tripId]/ideas/where-memory.ts: sessionStorage",
      "app/ui/connection/session-keys.ts: sessionStorage",
      "app/ui/item-form/item-form.tsx: sessionStorage",
    ]);
    const read = (file: string) => readFileSync(path.join(src, file), "utf8");
    const prefix = /SESSION_KEY_PREFIX = "([^"]+)"/.exec(read("app/ui/connection/session-keys.ts"))?.[1];
    expect(prefix).toBe("trip-planner:");
    expect(read("app/ui/connection/session-keys.ts")).toMatch(/startsWith\(SESSION_KEY_PREFIX\)/);
    const typeKey = /LAST_TYPE_KEY = "([^"]+)"/.exec(read("app/ui/item-form/item-form.tsx"))?.[1];
    expect(typeKey).toBe("trip-planner:last-add-type");
    const whereKey = /return `\$\{SESSION_KEY_PREFIX\}([^`$]+)\$\{tripId\}`/.exec(read("app/trips/[tripId]/ideas/where-memory.ts"))?.[1];
    expect(whereKey).toBe("last-idea-where:");
    const security = readFileSync(path.join(src, "..", "docs", "SECURITY.md"), "utf8");
    for (const key of [typeKey, `${prefix}${whereKey}{tripId}`]) expect(security, key).toContain(`\`${key}\``);
  });
});
