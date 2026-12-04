import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();
const src = path.join(root, "src");

const HEAVY_PACKAGES = ["@nwpr/airport-codes", "city-timezones", "@photostructure/tz-lookup", "countries-and-timezones"];

const EMAIL_PACKAGES = ["postal-mime"];

const EMAIL_MODULE = path.join(src, "domain", "import", "email");

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return walk(full);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [full] : [];
  });
}

function importedSpecifiers(text: string): string[] {
  const found: string[] = [];
  const pattern = /^\s*(?:import|export)\s+(?!type\b)([^;]*?)\s+from\s+(["'])([^"']+)\2/gms;
  for (const match of text.matchAll(pattern)) {
    const names = match[1].trim();
    const onlyTypes = /^\{[^}]*\}$/.test(names) && names.slice(1, -1).split(",").map((n) => n.trim()).filter((n) => n.length > 0).every((n) => n.startsWith("type "));
    if (!onlyTypes) found.push(match[3]);
  }
  for (const match of text.matchAll(/^\s*import\s+(["'])([^"']+)\1/gm)) found.push(match[2]);
  for (const match of text.matchAll(/(?<![.\w])(?<!typeof\s)import\s*\(\s*(["'])([^"']+)\1\s*\)/g)) found.push(match[2]);
  return found;
}

function valueImports(file: string): string[] {
  return importedSpecifiers(readFileSync(file, "utf8"));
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

interface Forbidden {
  packages: string[];
  dirs: string[];
}

function forbiddenPath(entry: string, forbidden: Forbidden): string[] | null {
  const seen = new Set<string>();
  const stack: { file: string; trail: string[] }[] = [{ file: entry, trail: [path.relative(root, entry)] }];
  while (stack.length > 0) {
    const next = stack.pop();
    if (!next || seen.has(next.file)) continue;
    seen.add(next.file);
    for (const spec of valueImports(next.file)) {
      if (forbidden.packages.some((pkg) => spec === pkg || spec.startsWith(`${pkg}/`))) return [...next.trail, spec];
      const target = resolve(next.file, spec);
      if (target && forbidden.dirs.some((dir) => target.startsWith(`${dir}${path.sep}`))) return [...next.trail, path.relative(root, target)];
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
    const trail = forbiddenPath(file, { packages: HEAVY_PACKAGES, dirs: [] });
    expect(trail, trail ? `This client file ships a large dataset to every phone: ${trail.join(" -> ")}. Move the function it needs into a small module with no dataset imports (see src/domain/import/carry-when.ts), or do the work on the server.` : "").toBeNull();
  });

  it.each(clientFiles.map((file) => [path.relative(root, file), file]))("%s never reaches the email parsers", (_name, file) => {
    const trail = forbiddenPath(file, { packages: EMAIL_PACKAGES, dirs: [EMAIL_MODULE] });
    expect(trail, trail ? `This client file ships the email parsers to every phone: ${trail.join(" -> ")}. Emails are read on the server only (docs/IMPORT.md, emails): post the email to the server and render what it returns.` : "").toBeNull();
  });

  it("follows imports into a forbidden folder", () => {
    const probe = path.join(src, "app", "ui", "item-form", "item-form.tsx");
    expect(forbiddenPath(probe, { packages: EMAIL_PACKAGES, dirs: [path.join(src, "domain", "import")] })).not.toBeNull();
  });
});

describe("the import parser the guard relies on", () => {
  const fixture = [
    'import a from "double-default";',
    "import b from 'single-default';",
    "import { c, type D } from 'single-named';",
    "import { type E, type F } from 'types-only-single';",
    'import type { G } from "types-only-double";',
    'import "side-effect-double";',
    "import 'side-effect-single';",
    'export { h } from "re-export-double";',
    "export * from 'star-single';",
    "const lazy = () => import('dynamic-single');",
    'const more = await import( "dynamic-double" );',
    "import {",
    "  i,",
    "  j,",
    '} from "multi-line";',
    'type Loaded = typeof import("type-query");',
    'const viaMember = loader.import("member-call");',
  ].join("\n");

  it("follows static, side effect, re-export and dynamic imports in either quote style, and skips type only ones, type queries and member calls", () => {
    expect(importedSpecifiers(fixture).sort()).toEqual([
      "double-default",
      "dynamic-double",
      "dynamic-single",
      "multi-line",
      "re-export-double",
      "side-effect-double",
      "side-effect-single",
      "single-default",
      "single-named",
      "star-single",
    ]);
  });
});
