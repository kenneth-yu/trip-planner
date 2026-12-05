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

  it("only the add form's remembered type uses web storage, and docs/SECURITY.md documents its key", () => {
    expect(uses).toEqual(["app/ui/item-form/item-form.tsx: sessionStorage"]);
    const form = readFileSync(path.join(src, "app/ui/item-form/item-form.tsx"), "utf8");
    const key = /LAST_TYPE_KEY = "([^"]+)"/.exec(form)?.[1];
    expect(key).toBe("trip-planner:last-add-type");
    expect(readFileSync(path.join(src, "..", "docs", "SECURITY.md"), "utf8")).toContain(`\`${key}\``);
  });
});
