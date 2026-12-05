import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { SealError } from "./crypto/sealed";
import { SetupError } from "./env";
import { ImportRefused } from "./import-trip";
import { failureMessage, ScriptRefused } from "./script-failure";

describe("script failure message", () => {
  it("names the task and a driver code, nothing else", () => {
    const driver = Object.assign(new Error("connect ECONNREFUSED 10.1.2.3:5432 hunter2"), { code: "ECONNREFUSED" });
    const wrapped = new Error('Failed query: select * from "users" where email = $1 params: a@b.test', { cause: driver });
    const message = failureMessage("Migration", wrapped);
    expect(message).toContain("Migration failed (ECONNREFUSED)");
    for (const leak of ["10.1.2.3", "hunter2", "select", "a@b.test"]) expect(message).not.toContain(leak);
  });

  it("omits a code that does not look like one", () => {
    const odd = Object.assign(new Error("x"), { code: "postgres://u:p@host/db" });
    expect(failureMessage("Seeding", odd)).not.toContain("postgres");
    expect(failureMessage("Seeding", "plain")).toContain("Seeding failed.");
  });

  it("keeps the fixed setup hints, which hold no values", () => {
    expect(failureMessage("Import", new SetupError("AUTH_SECRET is not set"))).toBe("AUTH_SECRET is not set\n");
    expect(failureMessage("Import", new SealError("DATA_ENCRYPTION_KEY is not set"))).toBe("DATA_ENCRYPTION_KEY is not set\n");
  });

  it("keeps a script's own fixed refusal, such as the trip import's", () => {
    expect(failureMessage("Import", new ScriptRefused("Run again with --allow-production."))).toBe("Run again with --allow-production.\n");
    expect(failureMessage("Import", new ImportRefused("That account already owns this trip, so nothing was imported."))).toBe("That account already owns this trip, so nothing was imported.\n");
  });
});

const ROOT = path.join(import.meta.dirname, "..", "..");

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) return sourceFiles(full);
    return /\.(ts|tsx|mts|mjs|js)$/.test(e.name) && !e.name.includes(".test.") ? [full] : [];
  });
}

function refusalsAndConstructions(sources: ts.SourceFile[]): { refusals: Set<string>; constructions: { file: string; refusal: string; literal: boolean }[] } {
  const refusals = new Set(["ScriptRefused"]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const source of sources) {
      source.forEachChild(function visit(node) {
        if (ts.isClassDeclaration(node) && node.name && !refusals.has(node.name.text)) {
          const parent = node.heritageClauses?.find((h) => h.token === ts.SyntaxKind.ExtendsKeyword)?.types[0]?.expression;
          if (parent && ts.isIdentifier(parent) && refusals.has(parent.text)) {
            refusals.add(node.name.text);
            grew = true;
          }
        }
        node.forEachChild(visit);
      });
    }
  }
  const constructions: { file: string; refusal: string; literal: boolean }[] = [];
  for (const source of sources) {
    source.forEachChild(function visit(node) {
      if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && refusals.has(node.expression.text)) {
        const first = node.arguments?.[0];
        const literal = node.arguments?.length === 1 && first !== undefined && (ts.isStringLiteral(first) || ts.isNoSubstitutionTemplateLiteral(first));
        constructions.push({ file: path.relative(ROOT, source.fileName), refusal: node.expression.text, literal });
      }
      node.forEachChild(visit);
    });
  }
  return { refusals, constructions };
}

describe("a script refusal is printed whole, so it is only ever fixed text", () => {
  const parse = (file: string, text: string) => ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);

  it("builds every ScriptRefused, and every class that extends it, from one string literal", () => {
    const sources = [...sourceFiles(path.join(ROOT, "src")), ...sourceFiles(path.join(ROOT, "scripts"))].map((file) => parse(file, readFileSync(file, "utf8")));
    const { refusals, constructions } = refusalsAndConstructions(sources);
    expect([...refusals]).toEqual(expect.arrayContaining(["ScriptRefused", "ImportRefused"]));
    expect(constructions.filter((c) => c.refusal === "ImportRefused").length).toBeGreaterThan(0);
    expect(constructions.filter((c) => !c.literal)).toEqual([]);
  });

  it("catches a refusal built from a value, through a subclass of a subclass", () => {
    const source = parse(
      "probe.ts",
      'class A extends ScriptRefused {}\nclass B extends A {}\nnew B(`No account for ${ownerEmail}`);\nnew A(reason);\nnew ScriptRefused("Fixed.", extra);\nnew B("Fixed.");\n',
    );
    expect(refusalsAndConstructions([source]).constructions.map((c) => [c.refusal, c.literal])).toEqual([
      ["B", false],
      ["A", false],
      ["ScriptRefused", false],
      ["B", true],
    ]);
  });
});
