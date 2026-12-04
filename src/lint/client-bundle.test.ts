import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();
const src = path.join(root, "src");

const HEAVY_PACKAGES = ["@nwpr/airport-codes", "city-timezones", "@photostructure/tz-lookup", "countries-and-timezones"];

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return walk(full);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [full] : [];
  });
}

function valueImports(file: string): string[] {
  const text = readFileSync(file, "utf8");
  const found: string[] = [];
  const pattern = /^\s*(?:import|export)\s+(?!type\b)([^;]*?)\s+from\s+"([^"]+)"/gms;
  for (const match of text.matchAll(pattern)) {
    const names = match[1].trim();
    const onlyTypes = /^\{[^}]*\}$/.test(names) && names.slice(1, -1).split(",").map((n) => n.trim()).filter((n) => n.length > 0).every((n) => n.startsWith("type "));
    if (!onlyTypes) found.push(match[2]);
  }
  for (const match of text.matchAll(/^\s*import\s+"([^"]+)"/gm)) found.push(match[1]);
  return found;
}

function resolve(from: string, spec: string): string | null {
  let base: string;
  if (spec.startsWith("@/")) base = path.join(src, spec.slice(2));
  else if (spec.startsWith(".")) base = path.resolve(path.dirname(from), spec);
  else return null;
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, path.join(base, "index.ts"), path.join(base, "index.tsx")]) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  return null;
}

function isServerAction(file: string): boolean {
  return /^\s*["']use server["']/.test(readFileSync(file, "utf8"));
}

function heavyPath(entry: string): string[] | null {
  const seen = new Set<string>();
  const stack: { file: string; trail: string[] }[] = [{ file: entry, trail: [path.relative(root, entry)] }];
  while (stack.length > 0) {
    const next = stack.pop();
    if (!next || seen.has(next.file)) continue;
    seen.add(next.file);
    for (const spec of valueImports(next.file)) {
      if (HEAVY_PACKAGES.some((pkg) => spec === pkg || spec.startsWith(`${pkg}/`))) return [...next.trail, spec];
      const target = resolve(next.file, spec);
      if (target && isServerAction(target)) continue;
      if (target) stack.push({ file: target, trail: [...next.trail, path.relative(root, target)] });
    }
  }
  return null;
}

const clientFiles = walk(path.join(src, "app")).filter((file) => /^\s*["']use client["']/.test(readFileSync(file, "utf8")));

describe("client components stay light", () => {
  it("finds the client components", () => {
    expect(clientFiles.length).toBeGreaterThan(10);
  });

  it.each(clientFiles.map((file) => [path.relative(root, file), file]))("%s never reaches the airport or time zone datasets", (_name, file) => {
    const trail = heavyPath(file);
    expect(trail, trail ? `This client file ships a large dataset to every phone: ${trail.join(" -> ")}. Move the function it needs into a small module with no dataset imports (see src/domain/import/carry-when.ts), or do the work on the server.` : "").toBeNull();
  });
});
