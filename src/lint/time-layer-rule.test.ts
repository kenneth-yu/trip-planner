import { ESLint } from "eslint";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

const root = path.join(import.meta.dirname, "..", "..");
const eslint = new ESLint({ cwd: root, overrideConfigFile: path.join(root, "eslint.config.mjs") });

beforeAll(() => eslint.lintText("export {};\n", { filePath: path.join(root, "src/domain/time/example.ts") }), 60_000);

async function lint(code: string, filePath: string) {
  const [result] = await eslint.lintText(code, { filePath: path.join(root, filePath), warnIgnored: false });
  return result.messages;
}

async function timeLayerProblems(code: string, filePath: string): Promise<string[]> {
  const messages = await lint(code, filePath);
  return messages
    .filter((m) => (m.ruleId === "no-restricted-imports" || m.ruleId === "layers/import-types") && m.message.includes("src/domain/time must not import the import layer"))
    .map((m) => m.message);
}

async function restrictedImportMessages(code: string, filePath: string): Promise<string[]> {
  const messages = await lint(code, filePath);
  return messages.filter((m) => m.ruleId === "no-restricted-imports").map((m) => m.message);
}

const TIME_FILE = "src/domain/time/example.ts";

describe("the time never imports import lint rule", () => {
  it.each([
    ["a relative import of a domain import module", 'import { inputToProposal } from "../import/quick-add";\nexport { inputToProposal };'],
    ["a relative import of a nested domain import module", 'import { a } from "../import/email/parse";\nexport { a };'],
    ["a relative import of the import folder's index", 'import { a } from "../import";\nexport { a };'],
    ["a relative import of an explicit index file", 'import { a } from "../import/index";\nexport { a };'],
    ["the alias to a domain import module", 'import { inputToProposal } from "@/domain/import/quick-add";\nexport { inputToProposal };'],
    ["the alias to the domain import index", 'import { a } from "@/domain/import";\nexport { a };'],
    ["the alias to a server import module", 'import { readEml } from "@/server/import/eml";\nexport { readEml };'],
    ["a relative import of a server import module", 'import { readEml } from "../../server/import/eml";\nexport { readEml };'],
    ["the import trip script service", 'import { a } from "@/server/import-trip";\nexport { a };'],
    ["a type only import", 'import type { Proposal } from "../import/proposal";\nexport type { Proposal };'],
    ["a re-export", 'export { inputToProposal } from "../import/quick-add";'],
    ["an export of everything", 'export * from "@/domain/import/patterns";'],
    ["an inline import type by relative path", 'export type P = import("../import/proposal").Proposal;'],
    ["an inline import type of a nested module", 'export type E = import("../import/email/parse").Parsed;'],
    ["an inline import type by alias", 'export type P = import("@/domain/import/proposal").Proposal;'],
    ["an inline import type of the import folder", 'export type P = import("../import").Proposal;'],
    ["an inline import type of a server import module", 'export type E = import("@/server/import/eml").EmailInput;'],
    ["an inline import type of the import trip service", 'export type S = import("../../server/import-trip").Summary;'],
  ])("flags %s from src/domain/time", async (_name, code) => {
    expect(await timeLayerProblems(code, TIME_FILE)).toHaveLength(1);
  });

  it("flags an inline import type in a time test file and keeps the frozen clock rule there", async () => {
    const messages = await lint('export type P = import("../import/proposal").Proposal;\nexport const a = Date.now();', "src/domain/time/example.test.ts");
    const layer = messages.filter((m) => m.ruleId === "layers/import-types").map((m) => m.message);
    const syntax = messages.filter((m) => m.ruleId === "no-restricted-syntax").map((m) => m.message);
    expect(layer.filter((m) => m.includes("src/domain/time must not import the import layer"))).toHaveLength(1);
    expect(syntax.filter((m) => m.includes("frozen clock"))).toHaveLength(1);
  });

  it("names every import layer path in the message", async () => {
    const [message] = await timeLayerProblems('import { a } from "../import/quick-add";\nexport { a };', TIME_FILE);
    expect(message).toContain("src/domain/import, src/server/import, src/server/import-trip");
  });

  it.each([
    ["@/server/import/eml"],
    ["../../server/import/eml"],
    ["@/server/import"],
    ["@/server/import-trip"],
    ["../../server/import-trip.ts"],
  ])("reports %s once, with the time message", async (source) => {
    const messages = await restrictedImportMessages(`import { a } from "${source}";\nexport { a };`, TIME_FILE);
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain("src/domain/time must not import the import layer");
  });

  it.each([["@/server/services/trip-service"], ["../../server/import-privacy"], ["@/app/ui/link"], ["../../app/page"]])(
    "still reports %s from time with the domain layer message, once",
    async (source) => {
      const messages = await restrictedImportMessages(`import { a } from "${source}";\nexport { a };`, TIME_FILE);
      expect(messages).toHaveLength(1);
      expect(messages[0]).toContain("src/domain is pure and sits at the center");
    },
  );

  it("flags the same import in a time test file and in luxon.ts", async () => {
    const code = 'import { inputToProposal } from "../import/quick-add";\nexport { inputToProposal };';
    expect(await timeLayerProblems(code, "src/domain/time/example.test.ts")).toHaveLength(1);
    expect(await timeLayerProblems(code, "src/domain/time/luxon.ts")).toHaveLength(1);
  });

  it("tells the author what to do instead", async () => {
    const [message] = await timeLayerProblems('import { a } from "../import/quick-add";\nexport { a };', TIME_FILE);
    expect(message).toContain("Move the shared helper into src/domain/time or a neutral module");
  });

  it.each([
    ["a sibling time module", 'import { a } from "./luxon";\nexport { a };'],
    ["the domain types", 'import type { Item } from "../types";\nexport type { Item };'],
    ["the timeline, whose name starts like time", 'import { a } from "@/domain/timeline/trip-grid";\nexport { a };'],
    ["places", 'import { a } from "@/domain/places/airports";\nexport { a };'],
    ["an inline import type from the domain", 'export type I = import("../types").Item;'],
    ["an inline import type from the timeline", 'export type G = import("@/domain/timeline/trip-grid").TripGrid;'],
  ])("leaves %s alone", async (_name, code) => {
    expect(await timeLayerProblems(code, TIME_FILE)).toEqual([]);
  });

  it("lets the import layer depend on time", async () => {
    expect(await timeLayerProblems('import { a } from "../time/local-time";\nexport { a };', "src/domain/import/example.ts")).toEqual([]);
  });
});
