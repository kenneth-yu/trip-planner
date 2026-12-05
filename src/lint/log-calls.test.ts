import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { ESLint, RuleTester } from "eslint";
import tsParser from "@typescript-eslint/parser";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import plugin from "../../tools/lint/log-calls.mjs";

const SCRIPT_FILE = /\.(ts|mts|mjs|js)$/;
const DEPLOY_ROOTS = ["preinstall", "install", "postinstall", "prepare", "vercel-build", "db:migrate"];

function deployScripts(npmScripts: Record<string, string>, roots: string[]): { files: string[]; unclassified: string[] } {
  const seen = new Set<string>();
  const files = new Set<string>();
  const unclassified: string[] = [];
  const visit = (name: string) => {
    if (seen.has(name)) return;
    seen.add(name);
    const command = npmScripts[name];
    if (command === undefined) {
      unclassified.push(`npm run ${name}`);
      return;
    }
    for (const hook of [`pre${name}`, `post${name}`]) if (hook in npmScripts) visit(hook);
    for (const segment of command.split(/&&|\|\||;/).map((part) => part.trim()).filter((part) => part !== "")) {
      const npmRun = /^npm run ([\w:-]+)$/.exec(segment)?.[1];
      const script = /^(?:tsx|node)(?: --[\w=.-]+)* scripts\/([\w./-]+)$/.exec(segment)?.[1];
      if (npmRun !== undefined) visit(npmRun);
      else if (script !== undefined && SCRIPT_FILE.test(script) && !script.split("/").includes("..")) files.add(script);
      else if (segment !== "next build") unclassified.push(segment);
    }
  };
  roots.filter((root) => root in npmScripts).forEach(visit);
  return { files: [...files].sort(), unclassified };
}

RuleTester.describe = describe;
RuleTester.it = it;

const tester = new RuleTester({ languageOptions: { parser: tsParser } });

const inCatch = (line: string) => `try { run(); } catch (e) { ${line} }`;

tester.run("logs/no-data", plugin.rules["no-data"], {
  valid: [
    `console.error("sealed legacy rows");`,
    "console.error(`rate limit unavailable for rule ${rule.id}`);",
    "console.error(`Calendar mirror for ${o.userId} on ${tripId} failed: ${o.errorName}`);",
    `console.error("Quick add failed", { tripId, error: "unknown" });`,
    `console.error("sealed legacy rows", { itemPrivateCount, activityCount: 2 });`,
    `console.error("skipped", rows.length, "of", totalCount);`,
    inCatch('console.error("Delete failed", { tripId, error: e instanceof Error ? e.name : "unknown" });'),
    inCatch("console.error(`Trip ${tripId} was not deleted: ${e instanceof Error ? e.name : \"unknown error\"}`);"),
    inCatch('console.error("Query failed with code " + (e instanceof Error && "code" in e ? e.code : "none"));'),
    inCatch('console.error(`Calendar link ${intent === "make" ? "make" : "rotate"} failed`);'),
    `logger.info("mirror synced", { mirrorId });`,
    `this.logger.warn("sync slow", { tripId, count });`,
    `logger.child({ tripId }).info("Imported");`,
    `items.push(name);`,
    `const actions = log.map((a) => a.action); log.find((a) => a.title === title);`,
    `catalog.add(e.message);`,
    `vi.spyOn(console, "error").mockImplementation(() => undefined);`,
    `function f(console: { error(x: string): void }) { return console; }`,
    `const url = process.env.DATABASE_URL; process.stderr.write(table);`,
    `const { fetch } = globalThis; globalThis["fetch"]; globalThis.queueMicrotask(run);`,
    `import { readFileSync } from "node:fs"; const mod = await import("./local");`,
    `import type { Console } from "node:console"; export type { Console as Printer } from "node:console";`,
  ],
  invalid: [
    { code: inCatch("console.error(e.message);"), errors: [{ messageId: "errorText" }] },
    { code: inCatch("console.error(`Sync failed: ${e.message}`);"), errors: [{ messageId: "errorText" }] },
    { code: inCatch('console.error("Sync failed", e instanceof Error ? e.stack : "none");'), errors: [{ messageId: "errorText" }] },
    { code: inCatch('console.error("Sync failed: " + e.message);'), errors: [{ messageId: "errorText" }] },
    { code: `console.error("Sync failed", { error: outcome.error.message });`, errors: [{ messageId: "errorText" }] },
    { code: inCatch("console.error(e);"), errors: [{ messageId: "wholeError" }] },
    { code: inCatch('console.error("Sync failed", e);'), errors: [{ messageId: "wholeError" }] },
    { code: inCatch("console.error(`Sync failed: ${e}`);"), errors: [{ messageId: "wholeError" }] },
    { code: inCatch('console.error("Sync failed", { tripId, error: e });'), errors: [{ messageId: "wholeError" }] },
    { code: `try { run(); } catch (error) { if (ready) { logger.error("failed", error); } }`, errors: [{ messageId: "wholeError" }] },
    { code: "console.error(`Trip ${trip.name} was not deleted`);", errors: [{ messageId: "data" }] },
    { code: 'console.error("Bad import for " + email);', errors: [{ messageId: "data" }] },
    { code: 'console.error("Bad query", params);', errors: [{ messageId: "data" }] },
    { code: 'console.error("Bad query", JSON.stringify(input));', errors: [{ messageId: "data" }] },
    { code: 'console.error("Bad query", String(input));', errors: [{ messageId: "data" }] },
    { code: "console.error(`Calendar link ${intent} failed`);", errors: [{ messageId: "data" }] },
    { code: 'console.error("Sealed", sealed);', errors: [{ messageId: "data" }] },
    { code: 'console.error("Row", row[key]);', errors: [{ messageId: "data" }] },
    { code: 'console.error("Row", { ...row });', errors: [{ messageId: "data" }] },
    { code: "console.error(...parts);", errors: [{ messageId: "data" }] },
    { code: 'console.error("Visitor zone", zone ?? "UTC");', errors: [{ messageId: "data" }] },
    { code: 'console.error("Signed in", user.name);', errors: [{ messageId: "data" }] },
    { code: 'console.error("Signed in", user.code);', errors: [{ messageId: "data" }] },
    { code: 'logger.info("Imported", { title: entry.title });', errors: [{ messageId: "data" }] },
    { code: `console.error("Asked", req.query);`, errors: [{ messageId: "data" }] },
    { code: `console.warn("Asked", query);`, errors: [{ messageId: "data" }] },
    { code: `log.info("Imported", title);`, errors: [{ messageId: "data" }] },
    { code: `globalThis.console.error(email);`, errors: [{ messageId: "data" }] },
    { code: `logger.child({ email }).info("Imported");`, errors: [{ messageId: "data" }] },
    { code: `p.catch(console.error);`, errors: [{ messageId: "indirect" }] },
    { code: `rows.forEach(console.error);`, errors: [{ messageId: "indirect" }] },
    { code: `const say = console.error; say(email);`, errors: [{ messageId: "indirect" }] },
    { code: `const { error } = console; error(email);`, errors: [{ messageId: "indirect" }] },
    { code: `const c = console; c.error(email);`, errors: [{ messageId: "indirect" }] },
    { code: `console["error"](email);`, errors: [{ messageId: "indirect" }] },
    { code: `console[level](email);`, errors: [{ messageId: "indirect" }] },
    { code: `console.error.call(console, email);`, errors: [{ messageId: "indirect" }, { messageId: "indirect" }] },
    { code: `console.error.apply(console, [email]);`, errors: [{ messageId: "indirect" }, { messageId: "indirect" }] },
    { code: `const p = console.error.bind(console); p(email);`, errors: [{ messageId: "indirect" }, { messageId: "indirect" }] },
    { code: `Reflect.apply(console.error, console, [email]);`, errors: [{ messageId: "indirect" }, { messageId: "indirect" }] },
    { code: `globalThis["console"].error(email);`, errors: [{ messageId: "indirect" }] },
    { code: `const c = globalThis.console; c.error(email);`, errors: [{ messageId: "indirect" }] },
    { code: `import { error } from "node:console"; error(email);`, errors: [{ messageId: "indirect" }] },
    { code: `export { error } from "node:console";`, errors: [{ messageId: "indirect" }] },
    { code: `export * from "console";`, errors: [{ messageId: "indirect" }] },
    { code: `export * as c from "console";`, errors: [{ messageId: "indirect" }] },
    { code: `import c from "node:console"; c.error(email);`, errors: [{ messageId: "indirect" }] },
    { code: `import * as c from "console"; c.error(email);`, errors: [{ messageId: "indirect" }] },
    { code: `const c = require("node:console"); c.error(email);`, errors: [{ messageId: "indirect" }] },
    { code: `const c = await import("console"); c.error(email);`, errors: [{ messageId: "indirect" }] },
    { code: `const c = await import(name); c.error(email);`, errors: [{ messageId: "indirect" }] },
    { code: `const { console: c } = globalThis; c.error(email);`, errors: [{ messageId: "indirect" }] },
    { code: `const { ...g } = globalThis; g.console.error(email);`, errors: [{ messageId: "indirect" }, { messageId: "data" }] },
    { code: `const g = globalThis; g.console.error(email);`, errors: [{ messageId: "indirect" }, { messageId: "data" }] },
    { code: "globalThis[`console`].error(email);", errors: [{ messageId: "indirect" }] },
    { code: `globalThis[key].error(email);`, errors: [{ messageId: "indirect" }] },
    { code: `if (typeof console !== "undefined") console.error("fixed");`, errors: [{ messageId: "indirect" }] },
  ],
});

const scriptOptions = [{ streams: true, formatters: [{ name: "failureMessage", from: "../src/server/script-failure", formats: 1 }] }];
const script = (code: string) => ({ code: `import { failureMessage } from "../src/server/script-failure";\n${code}`, options: scriptOptions });

tester.run("logs/no-data with stream writes and a vetted formatter", plugin.rules["no-data"], {
  valid: [
    script('process.stdout.write("Migrations are up to date.\\n");'),
    script("process.stdout.write(`Decided inbox entries stripped: ${settledCount}, skipped: ${skippedCount}.\\n`);"),
    script('try { run(); } catch (e) { process.stderr.write(failureMessage("Migration", e)); }'),
    script("const { env } = process; const url = process.env.DATABASE_URL; process.exit(1);"),
    script('vi.spyOn(process, "exit");'),
    script('process.emitWarning("Fixed warning.");'),
    script('import { argv, env } from "node:process"; const url = env.DATABASE_URL;'),
    script('export { env } from "node:process";'),
  ],
  invalid: [
    { ...script("process.stdout.write(`Stripped: ${settled}`);"), errors: [{ messageId: "data" }] },
    { ...script("try { run(); } catch (e) { process.stderr.write(e.message); }"), errors: [{ messageId: "errorText" }] },
    { ...script("try { run(); } catch (e) { process.stderr.write(`${e}`); }"), errors: [{ messageId: "wholeError" }] },
    { ...script("process.stderr.write(String(url));"), errors: [{ messageId: "data" }] },
    { ...script("process.stderr.write(email);"), errors: [{ messageId: "data" }] },
    { ...script("try { run(); } catch (e) { process.stderr.write(failureMessage(email, e)); }"), errors: [{ messageId: "data" }] },
    { ...script("try { run(); } catch (e) { process.stderr.write(failureMessage(`Import for ${email}`, e)); }"), errors: [{ messageId: "data" }] },
    { ...script("const out = process.stderr; out.write(url);"), errors: [{ messageId: "indirect" }] },
    { ...script('process["stderr"].write(url);'), errors: [{ messageId: "indirect" }] },
    { ...script("process.stderr.write.call(process.stderr, url);"), errors: [{ messageId: "indirect" }, { messageId: "indirect" }] },
    { ...script("const { stderr } = process; stderr.write(url);"), errors: [{ messageId: "indirect" }] },
    { ...script("const { ...rest } = process; rest.stderr.write(url);"), errors: [{ messageId: "indirect" }] },
    { ...script("const p = process; p.stderr.write(url);"), errors: [{ messageId: "indirect" }] },
    { ...script("const { write } = process.stdout; write(url);"), errors: [{ messageId: "indirect" }] },
    { ...script("[url].forEach(process.stderr.write);"), errors: [{ messageId: "indirect" }] },
    { ...script("globalThis.process.stderr.write(url);"), errors: [{ messageId: "data" }] },
    { ...script("process.emitWarning(email);"), errors: [{ messageId: "data" }] },
    { ...script("try { run(); } catch (e) { process.emitWarning(e); }"), errors: [{ messageId: "wholeError" }] },
    { ...script("const warn = process.emitWarning; warn(email);"), errors: [{ messageId: "indirect" }] },
    { ...script("const { emitWarning } = process; emitWarning(email);"), errors: [{ messageId: "indirect" }] },
    { ...script('import { stderr } from "node:process"; stderr.write(url);'), errors: [{ messageId: "indirect" }] },
    { ...script('import proc from "process"; proc.stderr.write(url);'), errors: [{ messageId: "indirect" }] },
    { ...script('export { stderr } from "node:process";'), errors: [{ messageId: "indirect" }] },
    { ...script('export { default as proc } from "node:process";'), errors: [{ messageId: "indirect" }] },
    { ...script('export * from "node:process";'), errors: [{ messageId: "indirect" }] },
    { ...script('export * as p from "process";'), errors: [{ messageId: "indirect" }] },
    { ...script("const { process: p } = globalThis; p.stderr.write(url);"), errors: [{ messageId: "indirect" }] },
    { ...script('globalThis["process"].stderr.write(url);'), errors: [{ messageId: "indirect" }] },
    { ...script("if (process.stdout.isTTY) process.stdout.write(\"fixed\");"), errors: [{ messageId: "indirect" }] },
    {
      code: 'import { failureMessage } from "./elsewhere";\ntry { run(); } catch (e) { process.stderr.write(failureMessage("Migration", e)); }',
      options: scriptOptions,
      errors: [{ messageId: "data" }],
    },
    {
      code: 'import { failureMessage } from "../lib/src/server/script-failure";\ntry { run(); } catch (e) { process.stderr.write(failureMessage("Migration", e)); }',
      options: scriptOptions,
      errors: [{ messageId: "data" }],
    },
    {
      code: 'const failureMessage = (task: string, e: unknown) => String(e);\ntry { run(); } catch (e) { process.stderr.write(failureMessage("Migration", e)); }',
      options: scriptOptions,
      errors: [{ messageId: "data" }],
    },
  ],
});

describe("the log rule is on for the app", () => {
  const root = path.join(import.meta.dirname, "..", "..");
  const eslint = new ESLint({ cwd: root, overrideConfigFile: path.join(root, "eslint.config.mjs") });

  it.each(["src/server/services/example.ts", "src/app/trips/example/actions.ts", "src/app/example/view.tsx", "src/server/example.test.ts"])("flags a logged error message in %s", async (file) => {
    const [result] = await eslint.lintText('export function f() {\n  try {\n    return 1;\n  } catch (e) {\n    console.error("failed", e);\n    throw e;\n  }\n}\n', { filePath: path.join(root, file), warnIgnored: false });
    expect(result.messages.filter((m) => m.ruleId === "logs/no-data").map((m) => m.messageId)).toEqual(["wholeError"]);
  });

  const leak = 'try {\n  globalThis.run();\n} catch (e) {\n  process.stderr.write(`Failed: ${e}`);\n}\nexport {};\n';

  async function leakReports(file: string): Promise<string[]> {
    const [result] = await eslint.lintText(leak, { filePath: path.join(root, file), warnIgnored: false });
    return result.messages.filter((m) => m.ruleId === "logs/no-data").map((m) => m.messageId ?? "");
  }

  it("checks stream writes in src, outside the test tooling in src/tools", async () => {
    expect(await leakReports("src/server/example.ts")).toEqual(["wholeError"]);
    expect(await leakReports("src/tools/example.ts")).toEqual([]);
  });

  const scriptsDir = path.join(root, "scripts");
  const EXCLUDED: Record<string, string> = {
    "seed.ts": "loads demo data only: it refuses production and any remote database but the preview one, and prints demo fixture names",
    "statecharts.ts": "dev and CI tool: prints the first line of docs/STATECHARTS.md that differs",
    "bundle-budget.ts": "dev and CI tool: prints route bundle sizes against the perf budgets",
    "machines.ts": "helper of the dev tool statecharts.ts: loads the state machine modules by file URL, which the rule reports as a dynamic import it cannot see; it logs nothing",
  };

  function scriptFiles(dir: string): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) return scriptFiles(full);
      return SCRIPT_FILE.test(e.name) && !e.name.includes(".test.") ? [path.relative(scriptsDir, full).split(path.sep).join("/")] : [];
    });
  }

  it("lints every script in scripts/ and its subfolders, .ts or .mjs, except the reasoned exclusions", async () => {
    const unchecked: string[] = [];
    for (const file of scriptFiles(scriptsDir).sort()) if ((await leakReports(`scripts/${file}`)).length === 0) unchecked.push(file);
    expect(unchecked).toEqual(Object.keys(EXCLUDED).sort());
  });

  it.each(["ops/backfill.ts", "ops/deep/fix.mts", "tool.mjs", "tool.js"])("would lint a new script at scripts/%s", async (file) => {
    expect(await leakReports(`scripts/${file}`)).toEqual(["wholeError"]);
  });

  it("lints every script a production deploy runs, through npm run chains and pre and post hooks, and knows every command", async () => {
    const npmScripts = z.object({ scripts: z.record(z.string(), z.string()) }).parse(JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"))).scripts;
    const { files, unclassified } = deployScripts(npmScripts, DEPLOY_ROOTS);
    expect(unclassified).toEqual([]);
    expect(files).toContain("migrate.ts");
    for (const file of files) {
      expect(Object.keys(EXCLUDED), file).not.toContain(file);
      expect(existsSync(path.join(scriptsDir, file)), file).toBe(true);
      expect(await leakReports(`scripts/${file}`), file).toEqual(["wholeError"]);
    }
  });
});

describe("the deploy script walker", () => {
  it("follows npm run chains into subfolders and .mjs scripts", () => {
    const walked = deployScripts(
      { "vercel-build": "npm run db:migrate && tsx scripts/ops/backfill.ts && node scripts/new-thing.mjs && next build", "db:migrate": "tsx scripts/migrate.ts" },
      DEPLOY_ROOTS,
    );
    expect(walked).toEqual({ files: ["migrate.ts", "new-thing.mjs", "ops/backfill.ts"], unclassified: [] });
  });

  it("follows pre and post hooks of every script it visits", () => {
    const walked = deployScripts(
      {
        "vercel-build": "npm run db:migrate && next build",
        "prevercel-build": "tsx scripts/check.ts",
        "db:migrate": "tsx scripts/migrate.ts",
        "predb:migrate": "tsx scripts/seed.ts",
        "postdb:migrate": "npm run warm",
        warm: "tsx --env-file=.env scripts/warm.ts",
      },
      DEPLOY_ROOTS,
    );
    expect(walked).toEqual({ files: ["check.ts", "migrate.ts", "seed.ts", "warm.ts"], unclassified: [] });
  });

  it("follows the install-time lifecycle scripts Vercel runs on every install", () => {
    const walked = deployScripts(
      { postinstall: "tsx scripts/after-install.ts", prepare: "npm run setup", setup: "node scripts/setup.mjs", "vercel-build": "next build" },
      DEPLOY_ROOTS,
    );
    expect(walked).toEqual({ files: ["after-install.ts", "setup.mjs"], unclassified: [] });
  });

  it("reports every command it cannot classify, so a new kind of deploy step fails until it is", () => {
    const walked = deployScripts(
      { "vercel-build": "npm run db:migrate; bash scripts/x.sh || curl -s https://example.test && tsx scripts/../x.ts && next build --debug", "db:migrate": "npm run gone" },
      DEPLOY_ROOTS,
    );
    expect(walked.files).toEqual([]);
    expect(walked.unclassified).toEqual(["npm run gone", "bash scripts/x.sh", "curl -s https://example.test", "tsx scripts/../x.ts", "next build --debug"]);
  });
});
