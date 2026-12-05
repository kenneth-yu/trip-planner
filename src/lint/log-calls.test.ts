import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { ESLint, RuleTester } from "eslint";
import tsParser from "@typescript-eslint/parser";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { present } from "@/testing/present";
import plugin from "../../tools/lint/log-calls.mjs";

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

  const leak = 'try {\n  run();\n} catch (e) {\n  process.stderr.write(`Failed: ${e}`);\n}\nexport {};\ndeclare function run(): void;\n';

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
  };

  it("lints every script in scripts/ except the reasoned exclusions", async () => {
    const scripts = readdirSync(scriptsDir).filter((f) => f.endsWith(".ts") && !f.includes(".test.")).sort();
    const unchecked: string[] = [];
    for (const file of scripts) if ((await leakReports(`scripts/${file}`)).length === 0) unchecked.push(file);
    expect(unchecked).toEqual(Object.keys(EXCLUDED).sort());
  });

  it("lints every script a production deploy runs", async () => {
    const npmScripts = z.object({ scripts: z.record(z.string(), z.string()) }).parse(JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"))).scripts;
    const seen = new Set<string>();
    const files = new Set<string>();
    const visit = (name: string) => {
      if (seen.has(name)) return;
      seen.add(name);
      const command = present(npmScripts[name]);
      for (const m of command.matchAll(/npm run ([\w:-]+)/g)) visit(present(m[1]));
      for (const m of command.matchAll(/scripts\/([\w-]+\.ts)/g)) files.add(present(m[1]));
    };
    visit("vercel-build");
    visit("db:migrate");
    expect([...files]).toContain("migrate.ts");
    for (const file of files) {
      expect(Object.keys(EXCLUDED), file).not.toContain(file);
      expect(await leakReports(`scripts/${file}`), file).toEqual(["wholeError"]);
    }
  });
});
