import path from "node:path";
import { ESLint, RuleTester } from "eslint";
import tsParser from "@typescript-eslint/parser";
import { describe, expect, it } from "vitest";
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
    `items.push(name);`,
    `const actions = log.map((a) => a.action); log.find((a) => a.title === title);`,
    `catalog.add(e.message);`,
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
  ],
});

const scriptOptions = [{ streams: true, formatters: [{ name: "failureMessage", from: "server/script-failure" }] }];
const script = (code: string) => ({ code: `import { failureMessage } from "../src/server/script-failure";\n${code}`, options: scriptOptions });

tester.run("logs/no-data with stream writes and a vetted formatter", plugin.rules["no-data"], {
  valid: [
    script('process.stdout.write("Migrations are up to date.\\n");'),
    script("process.stdout.write(`Decided inbox entries stripped: ${settledCount}, skipped: ${skippedCount}.\\n`);"),
    script('try { run(); } catch (e) { process.stderr.write(failureMessage("Migration", e)); }'),
    { code: "process.stdout.write(table);" },
  ],
  invalid: [
    { ...script("process.stdout.write(`Stripped: ${settled}`);"), errors: [{ messageId: "data" }] },
    { ...script("try { run(); } catch (e) { process.stderr.write(e.message); }"), errors: [{ messageId: "errorText" }] },
    { ...script("try { run(); } catch (e) { process.stderr.write(`${e}`); }"), errors: [{ messageId: "wholeError" }] },
    { ...script("process.stderr.write(String(url));"), errors: [{ messageId: "data" }] },
    {
      code: 'import { failureMessage } from "./elsewhere";\ntry { run(); } catch (e) { process.stderr.write(failureMessage("Migration", e)); }',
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

  const streamLeak = 'try {\n  run();\n} catch (e) {\n  process.stderr.write(`Migration failed: ${e}`);\n}\nexport {};\n';

  it("flags a stream write that carries the error in scripts/migrate.ts, which runs on every production deploy", async () => {
    const [result] = await eslint.lintText(streamLeak, { filePath: path.join(root, "scripts/migrate.ts"), warnIgnored: false });
    expect(result.messages.filter((m) => m.ruleId === "logs/no-data").map((m) => m.messageId)).toEqual(["wholeError"]);
  });

  it("passes scripts/migrate.ts as it is", async () => {
    const [result] = await eslint.lintFiles([path.join(root, "scripts/migrate.ts")]);
    expect(result.messages.filter((m) => m.ruleId === "logs/no-data")).toEqual([]);
  });

  it.each(["scripts/statecharts.ts", "scripts/bundle-budget.ts"])("leaves the dev-only tool %s out of scope", async (file) => {
    const [result] = await eslint.lintText(streamLeak, { filePath: path.join(root, file), warnIgnored: false });
    expect(result.messages.filter((m) => m.ruleId === "logs/no-data")).toEqual([]);
  });
});
