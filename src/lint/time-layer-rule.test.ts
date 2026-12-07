import { ESLint } from "eslint";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.join(import.meta.dirname, "..", "..");
const eslint = new ESLint({ cwd: root, overrideConfigFile: path.join(root, "eslint.config.mjs") });

async function timeLayerProblems(code: string, filePath: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath: path.join(root, filePath), warnIgnored: false });
  return result.messages.filter((m) => m.ruleId === "no-restricted-imports" && m.message.includes("src/domain/time must not import the import layer")).map((m) => m.message);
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
  ])("flags %s from src/domain/time", async (_name, code) => {
    expect(await timeLayerProblems(code, TIME_FILE)).toHaveLength(1);
  });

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
  ])("leaves %s alone", async (_name, code) => {
    expect(await timeLayerProblems(code, TIME_FILE)).toEqual([]);
  });

  it("lets the import layer depend on time", async () => {
    expect(await timeLayerProblems('import { a } from "../time/local-time";\nexport { a };', "src/domain/import/example.ts")).toEqual([]);
  });
});
