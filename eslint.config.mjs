import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import copyPlugin from "./tools/lint/copy.mjs";
import importTypesPlugin from "./tools/lint/import-types.mjs";
import logsPlugin from "./tools/lint/log-calls.mjs";

const noComments = {
  meta: {
    type: "problem",
    docs: { description: "Code carries no comments. Intent lives in docs/ARCHITECTURE.md and test names." },
    messages: {
      comment:
        "No comments in code. Name things so the code says what it does; put why in docs/ARCHITECTURE.md (diagrams, state charts, decisions) or in a test name. Never justify a workaround: fix the cause. See docs/ENGINEERING.md, rule 2.",
    },
    schema: [],
  },
  create(context) {
    return {
      Program() {
        for (const comment of context.sourceCode.getAllComments()) {
          if (comment.type === "Shebang") continue;
          context.report({ loc: comment.loc, messageId: "comment" });
        }
      },
    };
  },
};

const principles = { rules: { "no-comments": noComments } };

const restrictedSyntax = [
  {
    selector: "TSAsExpression:not([typeAnnotation.typeName.name='const'])",
    message: "No type casts. Parse unknown data with a zod schema at the boundary, or fix the type where it is produced. See docs/ENGINEERING.md, rule 4.",
  },
  { selector: "TSTypeAssertion", message: "No type casts. Parse with a zod schema or fix the type at its source. See docs/ENGINEERING.md, rule 4." },
  {
    selector: "TSNonNullExpression",
    message: "No non-null assertions. Narrow with a real check, change the type so the value cannot be missing, or use present() from src/testing in tests. See docs/ENGINEERING.md, rule 4.",
  },
  {
    selector: "CallExpression[callee.property.name='catch'] > ArrowFunctionExpression",
    message: "Do not swallow errors with .catch(() => ...). Handle the failure where it can be handled and surface it, or let it propagate. See docs/ENGINEERING.md, rule 3.",
  },
];

const outsideLayer = (layers) => layers.flatMap((l) => [`@/${l}/*`, `**/${l}/*`]);

const icalMessage = "Import ical.js only in src/domain/import/ics.ts, which turns .ics text into calendar events. Call that module instead. See docs/SECURITY.md, outbound calls.";

const icalOnlyInIcs = { name: "ical.js", message: icalMessage };

const icalSubpaths = { group: ["ical.js/*", "ical.js/**"], message: icalMessage };

const postalMimeOnlyInEml = { name: "postal-mime", message: "Import postal-mime only in src/server/import/eml.ts, which turns an uploaded .eml into an EmailInput. Call readEml instead. See docs/IMPORT.md, emails." };

const luxonPath = { name: "luxon", message: "Import DateTime from src/domain/time/luxon." };

const nextLinkOnlyInUiLink = {
  name: "next/link",
  message: "Import Link from @/app/ui/link. It tells the page a navigation is still loading, so a slow one shows the loading cue instead of nothing. See docs/ARCHITECTURE.md, Bad connections.",
};

const tripGridThroughGuard = {
  name: "@/domain/timeline/trip-grid",
  importNames: ["buildTripGrid"],
  message: "Build the trip grid with tripGrid from @/server/trip-grid. It logs grid_invariant_fallback when the guard had to draw a night, so live trips show it. See docs/ARCHITECTURE.md, Trip grid.",
};

const domainOutsideLayerMessage = "src/domain is pure and sits at the center. Move the logic into src/domain or pass what it needs in as data. See docs/ARCHITECTURE.md, Layers.";

const domainNoIo = { group: ["next", "next/*", "drizzle-orm", "drizzle-orm/*", "pg", "@electric-sql/*", "node:*", "react", "react-dom"], message: "src/domain does no I/O and knows no framework. Do the I/O in a service and pass the result in. See docs/ARCHITECTURE.md, Layers." };

const domainOutsideLayers = ["server", "app"];

const domainPaths = [luxonPath, icalOnlyInIcs, postalMimeOnlyInEml];

const importLayerFolders = ["domain/import", "server/import"];

const importLayerFiles = ["server/import-trip"];

const importLayerModules = [...importLayerFolders, ...importLayerFiles];

const timeNeverImportsImportMessage = `src/domain/time must not import the import layer (${importLayerModules.map((m) => `src/${m}`).join(", ")}). Import depends on time, never the other way round. Move the shared helper into src/domain/time or a neutral module, and test import behaviour under src/domain/import. See docs/ARCHITECTURE.md, Layers.`;

const folderName = (folder) => folder.split("/").at(-1);

const timeNeverImportsImport = {
  group: [...new Set([...importLayerFolders.flatMap((f) => [`**/${folderName(f)}`, `**/${folderName(f)}/**`]), ...importLayerFiles.flatMap((f) => [`**/${f}`, `**/${f}.ts`])])],
  message: timeNeverImportsImportMessage,
};

const outsideLayerModules = (modules) => modules.filter((m) => domainOutsideLayers.includes(m.split("/")[0]));

const reportedByTimeRuleOnly = [
  ...outsideLayerModules(importLayerFolders).map((f) => `!**/${f}`),
  ...outsideLayerModules(importLayerFiles).flatMap((f) => [`!**/${f}`, `!**/${f}.ts`]),
];

const domainImports = ({ allow = [], before = [], outsideLayerExcept = [] } = {}) => ({
  paths: domainPaths.filter((p) => !allow.includes(p.name)),
  patterns: [
    ...before,
    { group: [...outsideLayer(domainOutsideLayers), ...outsideLayerExcept], message: domainOutsideLayerMessage },
    domainNoIo,
    ...(allow.includes(icalOnlyInIcs.name) ? [] : [icalSubpaths]),
  ],
});

const timeImports = ({ allow = [] } = {}) => domainImports({ allow, before: [timeNeverImportsImport], outsideLayerExcept: reportedByTimeRuleOnly });

const domainLayerRules = (options) => ({ "no-restricted-imports": ["error", options], "layers/import-types": ["error", options] });

const testClockSyntax = [
  {
    selector: "CallExpression[callee.object.name='Date'][callee.property.name='now']",
    message: "Tests run on a frozen clock (src/testing/clock.ts). Use frozenNow() or FROZEN_NOW_MS, or realNow() inside withRealClock when real time is the point.",
  },
  {
    selector: "NewExpression[callee.name='Date'][arguments.length=0]",
    message: "Tests run on a frozen clock (src/testing/clock.ts). Use frozenNow(), or pass the instant you mean to new Date(...).",
  },
  {
    selector: "CallExpression[callee.object.object.name='globalThis'][callee.object.property.name='Date'][callee.property.name='now']",
    message: "Tests run on a frozen clock (src/testing/clock.ts). Use frozenNow() or FROZEN_NOW_MS, or realNow() inside withRealClock when real time is the point.",
  },
  {
    selector: "CallExpression[callee.object.name='performance'][callee.property.name='now']",
    message: "Timing belongs in perf/. In a unit test use the frozen clock, or fake timers and advance them.",
  },
  {
    selector: "CallExpression[callee.property.name=/^toBeLessThan(OrEqual)?$/][callee.object.callee.name='expect'][callee.object.arguments.0.property.name=/elapsed|duration|took|latency/i]",
    message: "A wall clock timing assertion is flaky on a busy runner. Put it in perf/, or assert the behavior with fake timers.",
  },
  {
    selector: "CallExpression[callee.property.name=/^toBeLessThan(OrEqual)?$/][callee.object.callee.name='expect'][callee.object.arguments.0.name=/elapsed|duration|took|latency/i]",
    message: "A wall clock timing assertion is flaky on a busy runner. Put it in perf/, or assert the behavior with fake timers.",
  },
];

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  globalIgnores([".next/**", "out/**", "build/**", "next-env.d.ts", "drizzle/**", "node_modules/**", ".claude/worktrees/**", ".pipeline/**"]),
  {
    files: ["**/*.{ts,tsx,mts,mjs,js}"],
    plugins: { principles, layers: importTypesPlugin },
    linterOptions: { noInlineConfig: true, reportUnusedDisableDirectives: "off" },
    rules: {
      "principles/no-comments": "error",
      "no-restricted-syntax": ["error", ...restrictedSyntax],
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/no-empty-function": "error",
      "@typescript-eslint/ban-ts-comment": "error",
      "no-empty": ["error", { allowEmptyCatch: false }],
      "no-useless-catch": "error",
      "no-console": ["error", { allow: ["error"] }],
      "no-restricted-imports": ["error", { paths: [{ name: "luxon", message: "Import DateTime from src/domain/time/luxon, which turns on throwOnInvalid." }, icalOnlyInIcs, postalMimeOnlyInEml], patterns: [icalSubpaths] }],
    },
  },
  {
    files: ["src/app/**/*.{ts,tsx}"],
    ignores: ["src/app/ui/link.tsx"],
    rules: { "no-restricted-imports": ["error", { paths: [{ name: "luxon", message: "Import DateTime from src/domain/time/luxon, which turns on throwOnInvalid." }, icalOnlyInIcs, postalMimeOnlyInEml, nextLinkOnlyInUiLink, tripGridThroughGuard], patterns: [icalSubpaths] }] },
  },
  {
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["src/tools/**"],
    plugins: { logs: logsPlugin },
    rules: { "logs/no-data": ["error", { streams: true }] },
  },
  {
    files: ["src/tools/**/*.{ts,tsx}"],
    plugins: { logs: logsPlugin },
    rules: { "logs/no-data": "error" },
  },
  {
    files: ["scripts/**/*.{ts,mts,mjs,js}"],
    ignores: ["scripts/**/*.test.*", "scripts/seed.ts", "scripts/statecharts.ts", "scripts/bundle-budget.ts", "scripts/machines.ts"],
    plugins: { logs: logsPlugin },
    rules: {
      "logs/no-data": [
        "error",
        {
          streams: true,
          formatters: [
            { name: "failureMessage", from: "../src/server/script-failure", formats: 1 },
            { name: "formatImportSummary", from: "../src/server/import-trip", formats: 0 },
          ],
        },
      ],
    },
  },
  {
    files: ["src/app/**/*.tsx"],
    plugins: { copy: copyPlugin },
    rules: { "copy/copy": ["error", { properNouns: ["Google Calendar", "Google", "Apple", "New York", "Hong Kong", "Tokyo", "Shenzhen", "Kyoto", "Lisbon", "Chicago"] }] },
  },
  {
    files: ["**/*.test.ts"],
    ignores: ["perf/**"],
    rules: { "no-restricted-syntax": ["error", ...restrictedSyntax, ...testClockSyntax] },
  },
  {
    // The root not-found boundary is its own client entry. Importing next/link there gave it a chunk holding only next/link,
    // which every route that also loads the trip layout shipped twice (3,302 B gzip). Leaving a 404 with a full page load is fine.
    // See docs/PERFORMANCE.md, "One copy of next/link".
    files: ["src/app/not-found.tsx"],
    rules: { "@next/next/no-html-link-for-pages": "off" },
  },
  {
    files: ["eslint.config.mjs"],
    rules: { "principles/no-comments": "off" },
  },
  {
    files: ["src/domain/**"],
    rules: domainLayerRules(domainImports()),
  },
  {
    files: ["src/domain/import/ics.ts"],
    rules: domainLayerRules(domainImports({ allow: [icalOnlyInIcs.name] })),
  },
  {
    files: ["src/domain/time/**"],
    rules: domainLayerRules(timeImports()),
  },
  {
    files: ["src/domain/time/luxon.ts"],
    rules: domainLayerRules(timeImports({ allow: [luxonPath.name] })),
  },
  {
    files: ["src/server/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [luxonPath, icalOnlyInIcs, postalMimeOnlyInEml],
          patterns: [icalSubpaths, { group: outsideLayer(["app"]), message: "src/server must not depend on src/app. Move shared code down into src/server or src/domain. See docs/ARCHITECTURE.md, Layers." }],
        },
      ],
    },
  },
  {
    files: ["src/server/import/eml.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [luxonPath, icalOnlyInIcs],
          patterns: [icalSubpaths, { group: outsideLayer(["app"]), message: "src/server must not depend on src/app. Move shared code down into src/server or src/domain. See docs/ARCHITECTURE.md, Layers." }],
        },
      ],
    },
  },
]);
