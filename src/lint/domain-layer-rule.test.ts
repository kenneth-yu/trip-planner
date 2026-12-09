import { ESLint, Linter, type Rule } from "eslint";
import { builtinRules } from "eslint/use-at-your-own-risk";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { importTypesRule, MISSING_LISTENER } from "../../tools/lint/import-types.mjs";
import { present } from "../testing/present";

const root = path.join(import.meta.dirname, "..", "..");
const eslint = new ESLint({ cwd: root, overrideConfigFile: path.join(root, "eslint.config.mjs") });

beforeAll(() => eslint.lintText("export {};\n", { filePath: path.join(root, "src/domain/example.ts") }), 60_000);

const options = z.object({
  paths: z.array(z.object({ name: z.string(), message: z.string() })),
  patterns: z.array(z.object({ group: z.array(z.string()), message: z.string() })),
});

type Options = z.infer<typeof options>;

const ruleEntry = z.tuple([z.union([z.literal(2), z.literal("error")]), options]);

async function ruleOptions(filePath: string, rule: string): Promise<Options> {
  const config = z.object({ rules: z.record(z.string(), z.unknown()) }).parse(await eslint.calculateConfigForFile(path.join(root, filePath)));
  return ruleEntry.parse(config.rules[rule])[1];
}

async function layerMessages(code: string, filePath: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath: path.join(root, filePath), warnIgnored: false });
  return result.messages.filter((m) => m.ruleId === "no-restricted-imports" || m.ruleId === "layers/import-types").map((m) => m.message);
}

const importOf = (source: string) => `import { a } from "${source}";\nexport { a };`;

const inlineTypeOf = (source: string) => `export type T = import("${source}").T;`;

const sourceMatching = (glob: string) => glob.replace(/^\*\*\//, "../../").replaceAll("**", "x").replaceAll("*", "x");

function restrictedSources(domain: Options): string[] {
  const globs = domain.patterns.flatMap((p) => p.group).filter((g) => !g.startsWith("!"));
  return [...domain.paths.map((p) => p.name), ...globs.map(sourceMatching)];
}

const DOMAIN_FILE = "src/domain/example.ts";
const TIME_FILE = "src/domain/time/example.ts";
const TIME_MESSAGE = "src/domain/time must not import the import layer";
const OUTSIDE_MESSAGE = "src/domain is pure and sits at the center";

const DOMAIN_LAYER_FILES = [
  DOMAIN_FILE,
  "src/domain/checks/example.tsx",
  "src/domain/example.test.ts",
  "src/domain/import/ics.ts",
  TIME_FILE,
  "src/domain/time/example.test.ts",
  "src/domain/time/luxon.ts",
];

describe("the time layer rule is derived from the domain layer rule", () => {
  it("gives src/domain/time the domain's paths, unchanged", async () => {
    expect((await ruleOptions(TIME_FILE, "no-restricted-imports")).paths).toEqual((await ruleOptions(DOMAIN_FILE, "no-restricted-imports")).paths);
  });

  it("keeps every domain pattern in src/domain/time, adding only the time rule and exclusions of the import layer", async () => {
    const domain = await ruleOptions(DOMAIN_FILE, "no-restricted-imports");
    const time = await ruleOptions(TIME_FILE, "no-restricted-imports");
    const timeRule = time.patterns.filter((p) => p.message.includes(TIME_MESSAGE));
    expect(timeRule).toHaveLength(1);
    const rest = time.patterns.filter((p) => !p.message.includes(TIME_MESSAGE));
    expect(rest.map((p) => p.message)).toEqual(domain.patterns.map((p) => p.message));
    rest.forEach((pattern, i) => {
      const added = pattern.group.filter((g) => !domain.patterns[i].group.includes(g));
      expect(pattern.group.filter((g) => !g.startsWith("!"))).toEqual(domain.patterns[i].group);
      added.forEach((g) => expect(g.startsWith("!")).toBe(true));
    });
  });

  it("reports what each exclusion lets through with the time message instead", async () => {
    const time = await ruleOptions(TIME_FILE, "no-restricted-imports");
    const excluded = time.patterns.flatMap((p) => p.group).filter((g) => g.startsWith("!"));
    expect(excluded.length).toBeGreaterThan(0);
    for (const glob of excluded) {
      const messages = await layerMessages(importOf(sourceMatching(glob.slice(1))), TIME_FILE);
      expect(messages).toHaveLength(1);
      expect(messages[0]).toContain(TIME_MESSAGE);
    }
  });

  it("reports every import the domain restricts from src/domain/time as often as from the domain", async () => {
    const domain = await ruleOptions(DOMAIN_FILE, "no-restricted-imports");
    for (const source of restrictedSources(domain)) {
      const fromDomain = await layerMessages(importOf(source), DOMAIN_FILE);
      expect(fromDomain.length, source).toBeGreaterThan(0);
      expect((await layerMessages(importOf(source), TIME_FILE)).length, source).toBe(fromDomain.length);
      expect((await layerMessages(importOf(source), "src/domain/time/luxon.ts")).length, source).toBe(source === "luxon" ? 0 : fromDomain.length);
    }
  });

  it("lets src/domain/import/ics.ts import ical.js and nothing else the domain restricts", async () => {
    const domain = await ruleOptions(DOMAIN_FILE, "no-restricted-imports");
    for (const source of restrictedSources(domain)) {
      const expected = source.startsWith("ical.js") ? 0 : (await layerMessages(importOf(source), DOMAIN_FILE)).length;
      expect((await layerMessages(importOf(source), "src/domain/import/ics.ts")).length, source).toBe(expected);
    }
  });
});

describe("inline import types in the domain layer", () => {
  it.each(DOMAIN_LAYER_FILES)("are checked with the same options as imports in %s", async (file) => {
    expect(await ruleOptions(file, "layers/import-types")).toEqual(await ruleOptions(file, "no-restricted-imports"));
  });

  it.each([DOMAIN_FILE, TIME_FILE])("are reported exactly like the same import in %s", async (file) => {
    const domain = await ruleOptions(DOMAIN_FILE, "no-restricted-imports");
    for (const source of restrictedSources(domain)) {
      expect(await layerMessages(inlineTypeOf(source), file), source).toEqual(await layerMessages(importOf(source), file));
    }
  });

  it.each([
    ["a server service", 'export type S = import("@/server/services/trip-service").Summary;'],
    ["a server module by relative path", 'export type S = import("../../server/repo/trip-repo").Row;'],
    ["an app module", 'export type L = import("@/app/ui/link").LinkProps;'],
    ["the type of an app module", 'export type M = typeof import("../../app/page");'],
  ])("flag %s crossing out of the domain", async (_name, code) => {
    const messages = await layerMessages(code, "src/domain/checks/example.ts");
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain(OUTSIDE_MESSAGE);
  });

  it("flag a framework type in the domain", async () => {
    const messages = await layerMessages('export type N = import("react").ReactNode;', "src/domain/checks/example.ts");
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain("src/domain does no I/O and knows no framework");
  });

  it.each([
    ["the domain types", 'export type I = import("../types").Item;'],
    ["another domain module", 'export type G = import("@/domain/timeline/trip-grid").TripGrid;'],
    ["zod", 'export type Z = import("zod").ZodType;'],
  ])("leave %s alone", async (_name, code) => {
    expect(await layerMessages(code, "src/domain/checks/example.ts")).toEqual([]);
  });
});

describe("the inline import type rule's reuse of no-restricted-imports", () => {
  const core = present(builtinRules.get("no-restricted-imports"));

  function lintWith(rule: Rule.RuleModule, ruleOptions: unknown[]) {
    const config: Linter.Config = { plugins: { layers: { rules: { "import-types": rule } } }, rules: { "layers/import-types": ["error", ...ruleOptions] } };
    return new Linter({ configType: "flat" }).verify("export const a = 1;\n", config);
  }

  it("fails lint loudly when the core rule loses its TSImportEqualsDeclaration listener", () => {
    const withoutListener: Rule.RuleModule = { meta: core.meta, create: () => ({ ImportDeclaration: () => undefined }) };
    expect(() => lintWith(importTypesRule(withoutListener), [{ patterns: [{ group: ["@/server/*"], message: "Not here." }] }])).toThrow(MISSING_LISTENER);
  });

  it("does nothing, without failing, when nothing is restricted", () => {
    expect(lintWith(importTypesRule(core), [])).toEqual([]);
  });
});
