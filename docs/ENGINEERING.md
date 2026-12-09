# Engineering principles

How this code base is built and changed, by people and by coding agents alike. Read this before your first change. Most rules are enforced by tooling, so breaking one fails `npm run check` with a message that says what to do instead. This document explains why.

The product rules (time zones, permissions, hidden items, the review inbox) live in `CLAUDE.md` and `docs/`. This file is about how we write and change code. Security and privacy rules live in `docs/SECURITY.md` and take priority over everything here.

## The trust pyramid

Some ways of keeping code right are stronger than others. Always reach for the strongest one that works.

```mermaid
flowchart TB
  A["1. Make the mistake impossible<br/>API and type design: the wrong thing cannot be written"]
  B["2. Catch it mechanically<br/>lint rules, type checks, tests, CI"]
  C["3. Catch it at runtime<br/>schema parsing at boundaries, invariant errors"]
  D["4. Write it down<br/>this file, ARCHITECTURE.md: only for judgment calls"]
  E["5. Human review<br/>behavior and intent, not style"]
  A --> B --> C --> D --> E
```

Prose is the weakest layer. If a rule matters and can be checked, it becomes a check. If it keeps coming up in review, it becomes a check.

## The rules

### 1. Fix the root cause

When something is wrong, find out why and fix it there. Do not add a special case, a retry, a timer, a default or a flag that makes the symptom go away. If a change only looks right with an explanation next to it, it is not the fix.

Examples from this repo:
- Two flight events disagreed about airports because the word "Tokyo" matched the airport name "Tokyo Haneda". The fix was that a city name is never an airport name, not a special case for Tokyo.
- Reads inside a transaction used the outer connection and deadlocked. The fix was to pass the transaction through, not to raise the test timeout.
- A placeless stay decided which city a day was in. The fix was that a stay with no known place never decides where you are.

### 2. No comments in code

Code says what it does through names and structure. Why it is that way lives in `docs/ARCHITECTURE.md` (diagrams, state charts, decisions) and in test names. Comments go stale, people skip them, and they cannot stop the next change. Worse, a comment justifying a workaround makes the workaround look intentional to whoever copies it next.

Enforced by `principles/no-comments`. Inline `eslint-disable` comments are turned off too, so a rule cannot be silenced from inside a file.

### 3. Errors are handled or surfaced, never swallowed

Handle a failure where something useful can be done about it: show it to the person, record it, retry with intent. Otherwise let it propagate. No empty catch blocks, no `.catch(() => fallback)`, and no defaults that hide a missing input.

Examples: a failed calendar sync is recorded on the mirror row, shown on the Connect page, and returned to the caller as an outcome. `ServiceContext.onTripChanged` has no default, so every caller decides what happens after a change.

Enforced by `no-empty`, `no-useless-catch`, `@typescript-eslint/no-empty-function` and a rule against arrow functions passed to `.catch`.

### 4. Types tell the truth

Data from outside (HTTP bodies, Google responses, OAuth state, JSON files, datasets, assistant tool input) is parsed with a zod schema where it enters. Inside, types are trusted because they were checked. No `as` casts (`as const` is fine), no non-null `!`, no `any`, no `@ts-ignore`. If the type is wrong, fix it where it is produced. In tests, `present()` from `src/testing` checks for a missing value instead of `!`.

Examples: inbox differences are a union typed per field, so applying a choice needs no cast. Luxon is configured with `throwOnInvalid` in `src/domain/time/luxon.ts`, so its dates are never null.

Enforced by `no-restricted-syntax` (casts, non-null assertions), `@typescript-eslint/no-explicit-any` and `@typescript-eslint/ban-ts-comment`.

### 5. Boundaries are mechanical

The layers in `docs/ARCHITECTURE.md` are enforced by imports, not by good intentions:
- `src/domain` is pure. No I/O, no framework, no imports from `src/server` or `src/app`.
- `src/server` never imports from `src/app`.
- Time math goes through `src/domain/time/luxon.ts`, never `luxon` directly.
- `src/domain/time` never imports the import layer (`src/domain/import`, `src/server/import`, `src/server/import-trip`). Import depends on time, never the other way round: move a shared helper into `src/domain/time` or a neutral module, and test import behaviour under `src/domain/import`.

Enforced by `no-restricted-imports`, configured per directory. That covers relative paths, the `@/` alias and index files, in `import`, `import type`, `export ... from` and `import x = require(...)`. In `src/domain`, `layers/import-types` (`tools/lint/import-types.mjs`) applies the same options to inline import types (`type T = import("@/server/x").T`, `typeof import("react")`), which `no-restricted-imports` does not see. It applies path and pattern entries only: `importNames`, `importNamePattern` and `allowTypeImports` are not applied to inline types, so an entry that relies on them restricts the import statement alone. If ESLint's own rule stops exposing what it reuses, it throws and lint fails rather than going quiet. Every domain block, `src/domain/time`, `luxon.ts` and `ics.ts` included, is built by `domainImports` in `eslint.config.mjs`, so a restriction added to the domain reaches them all; each file states only what it differs by (`ics.ts` may import `ical.js`, `luxon.ts` may import `luxon`, time adds the import layer rule). Not caught: dynamic `import()` and reaching a restricted module through a neutral module that re-exports it. Lint tests: `src/lint/domain-layer-rule.test.ts` fails if the time rules drift from the domain rules or an inline import type gets past them, and `src/lint/time-layer-rule.test.ts` covers the time rule.

### 6. Make the wrong thing impossible to write

Prefer an API that cannot be misused over a rule about how to use it.

| Instead of a rule saying | The code makes it impossible |
|---|---|
| "Check the role before showing data" | Every read goes through `projectTrip`, which returns a view that contains only what the requester may see |
| "Don't trust the caller's role" | `Requester` has no role field; roles come from stored memberships |
| "Imports must be reviewed" | Import and assistant paths can only create inbox entries; only approve and merge write items |
| "Don't approve an entry twice" | Deciding an entry is one conditional `UPDATE ... WHERE state = 'pending'` |
| "Never store a bare local time" | `ZonedTime` is an instant plus a zone, and `fromLocal` requires both |

### 7. Every feature can be verified

A feature is not done until there is a test that proves it, written against the December fixture trip wherever the fixture covers it. The acceptance checks in `docs/PHASES.md` are tests, not a checklist.
- Domain rules: unit tests.
- Services: integration tests on in-memory PGlite (real Postgres SQL, real transactions).
- Assistant tools: the official MCP client over an in-memory transport.
- Outside services: fakes behind interfaces (`FakeGoogleCalendar`), never live calls in tests.

Each bug fix starts with a test that fails for the right reason.

### 8. Show it running

Passing checks do not prove the product is right. Before calling UI or integration work done, run the app (`npm run dev`, sign in with the dev sign in) and look at the screens on a phone-sized window. Call `/api/mcp` over HTTP, and attach screenshots or output to the change. Reviewers judge the behavior they can see, not only the diff.

### 9. Behavior has a reviewable model

Anything with states (inbox entries, mirrors, assistant connections, item visibility, invites, view links) is a machine in code: one `src/domain/state/<name>.machine.ts` with a transition table built by `defineMachine`. Services take the next state from `transition`, never by writing a state value directly. The charts in `docs/STATECHARTS.md` are generated from those tables by `npm run docs:statecharts` and CI fails when they drift, so the diagram cannot disagree with the code. User-facing paths are listed in `docs/FEATURES.md`. Update the machine, the regenerated chart and `docs/FEATURES.md` in the same change that alters behavior, so a reviewer can compare what was intended with what was built.

### 10. Turn repeated feedback into a check

When the same correction comes up twice, in review or in an agent's output:
1. Add a lint rule, type or test that catches it, with a message that tells the author what to do instead.
2. Remove the existing examples, so nobody copies them.
3. Give the author a way to verify the right behavior: a test helper, a fixture case, a script.

Do not just repeat the correction, and do not only write it down here.

### 11. The code base is the prompt

People and agents copy what they see. Delete dead code, deprecated paths, scaffolding and workarounds as soon as they stop being needed. Never leave a pattern in the repo that you would not want repeated a hundred times.

### 12. Built to last

- Small modules with one job, and explicit dependencies: services receive a `ServiceContext` instead of reaching for globals.
- Schema changes go through checked-in migrations (`npm run db:generate`).
- No hidden defaults for things that matter.
- Prefer boring, well-maintained dependencies, with exact reasons to add one.
- Leave every file you touch passing every check.

## How the rules are enforced

| Rule | Mechanism | Where |
|---|---|---|
| 2. No comments | `principles/no-comments`, inline config disabled | `eslint.config.mjs` |
| 3. No swallowed errors | `no-empty`, `no-useless-catch`, `no-empty-function`, `.catch(() => ...)` ban | `eslint.config.mjs` |
| 4. Types tell the truth | cast and `!` bans, `no-explicit-any`, `ban-ts-comment`, TypeScript strict | `eslint.config.mjs`, `tsconfig.json` |
| 5. Boundaries | `no-restricted-imports` per directory, including time never importing import, plus `layers/import-types` applying the same domain options to inline import types | `eslint.config.mjs`, `tools/lint/import-types.mjs`, `src/lint/domain-layer-rule.test.ts`, `src/lint/time-layer-rule.test.ts` |
| 6. Wrong thing impossible | Types and APIs in `src/domain` and `src/server/services` | code |
| 7. Verified | 100+ tests, `npm run check` | CI on every ready pull request (the full run) and every draft push (`test` only), nightly on main; see "When CI runs" below |
| 7. Rate limits cannot be forgotten | A test lists every route handler and server action and fails when one has no rate limit rule, unless it is in the reasoned allowlist | `src/server/security/rate-limit-coverage.test.ts` |
| UI copy | `copy/copy` lint rule over JSX text and string props in `src/app`: no emoji, no filler words, no exclamation marks, no "N/A" or "12:00pm", sentence case for headings and buttons | `tools/lint/copy.mjs`, `eslint.config.mjs` |
| No data in logs (SECURITY.md rule 4) | `logs/no-data` lint rule. It checks every `console.*` call, every `log`/`logger`/`*Logger` level or `child` call, and, where stream writes are checked, every `process.stdout.write`, `process.stderr.write` and `process.emitWarning`. Their arguments, template literals, concatenations and object fields may hold only fixed text, ids (`id` or a name ending in `Id`), counts (`count`, `length` or a name ending in `Count`) and a caught error's `.name` or `.code`, or a field named `errorName` or `errorCode`. Never an error's `.message` or `.stack`, and never a caught error passed whole. Log the error name and an id, never its message. The logger must be called directly: any other use of the global `console`, or of `process.stdout`, `process.stderr` and `process.emitWarning` where streams are checked, is reported, found through scope. That covers passing it as a value (`.catch(console.error)`), aliasing, destructuring (also `const { console } = globalThis`), computed access (any non-literal key on `globalThis`), `.call`, `.apply`, `.bind`, `Reflect.apply`, importing or re-exporting `console`/`node:console` (or `process`/`node:process` stream members), `require` of them and a dynamic `import()` whose source is not a literal. Harmless reads such as `process.stdout.isTTY` or `typeof console` are reported too: restructure the code rather than work around the rule. Only `vi.spyOn(console, ...)` in tests is allowed. A vetted formatter (`failureMessage` from `../src/server/script-failure`, which formats its error argument, and `formatImportSummary` from `../src/server/import-trip`, which formats its typed summary) counts only when imported from that exact path, and its other arguments are checked like any log argument. `failureMessage` prints `SetupError`, `SealError` and `ScriptRefused` (and its subclasses, such as `ImportRefused`) messages as they are, so `src/server/script-failure.test.ts` requires every `new ScriptRefused(...)` or subclass in `src` and `scripts` to take one string literal. Scope: all of `src` with stream writes checked, except `src/tools/` (test tooling such as `fake-gh.ts`, a fake `gh` that must print its canned output), where only `console` is checked. Also every `scripts/**/*.{ts,mts,mjs,js}` that is not a test, including `migrate.ts` (`vercel-build` and `db:migrate`), `import-trip.ts` (it can run with `--allow-production`) and `generate-icons.ts`, except four: `seed.ts` (demo data only; it refuses production and any remote database but the preview one, and prints demo fixture names), `statecharts.ts` and `bundle-budget.ts` (dev and CI tools that print doc lines and bundle sizes), and `machines.ts` (the statecharts helper, which loads the state machines by file URL and logs nothing). Coverage tests in `src/lint/log-calls.test.ts`: the scripts the rule does not lint must equal that list; and a walk of the install-time lifecycle scripts (`preinstall`, `install`, `postinstall`, `prepare`), `vercel-build` and `db:migrate` through `npm run`, `pre` and `post` hooks must find only linted, existing scripts and fails on any command it cannot classify (only `npm run <x>`, `tsx`/`node scripts/<file>` and `next build` are known). Known limits: ids, counts, `errorName` and `errorCode` are all trusted by name, since the lint has no type information. A value given one of those names passes, so reviewers check what feeds them. Deliberate evasions are also left to review, because a lint rule cannot fully stop them: a non-literal `require`, `createRequire` or `module.require`, `process.getBuiltinModule`, `globalThis` passed as a value or cast, and `eval` or `new Function` | `tools/lint/log-calls.mjs`, `eslint.config.mjs`, fixtures and the coverage tests in `src/lint/log-calls.test.ts`, `src/server/script-failure.test.ts` |
| Accessibility | Playwright phone project: axe (zero serious or critical), 44 by 44 px tap targets and 3:1 form field borders on every page of the five demo trips, light and dark, plus the shared trip (`SHARED_TRIP`) as each of its two viewers (trip, Trip day by day, two item pages and Deadlines as the viewer with a traveller, trip and Deadlines as the one without) and its trip page at 1440 px as the owner and as a viewer, where the Not sure yet moves are drawn on the grid; a page listed with something it must show fails when that is missing; fails when a new page is not on the list | `e2e/a11y.spec.ts`, `e2e/a11y-pages.ts` |
| Branch is current | CI job fails a pull request that lacks a commit in `tools/ci/required-commits.txt` or is more than 40 commits behind main | `tools/ci/branch-current.sh`, a step of the `test` job in `ci.yml` |
| 9. Behavior has a model | State machines in `src/domain/state`, generated `docs/STATECHARTS.md`, a step of the `test` CI job | `npm run docs:statecharts:check` |
| 1, 8, 10 to 12 | Pull request checklist and review | `.github/pull_request_template.md` |

## When CI runs

Runner minutes are spent only where they can change a merge. The triggers, and why each is safe, are in `docs/PIPELINE.md` (Draft pull requests and CI, The merge gate); in short:

| Workflow | Runs on | Skips |
|---|---|---|
| `ci`: `changes`, `test` (lint, typecheck, statecharts, audit, migrations, branch-current, unit tests with coverage), `static` (passes only when `test` passed; keeps the name the ruleset requires), `postgres`, `prod-build` (the production build, the e2e and the bundle budget in `perf/budgets.json`, which blocks a merge when a route is over) | every push to a pull request; nightly on main; by hand | Drafts run `test` and `static` only (`postgres` and `prod-build` are skipped under their unevaluated name expression, so they never count). On a ready pull request, documentation-only changes skip `test`, and `postgres` and `prod-build` pass in one step that says why; `postgres` does the same when nothing that can reach the database changed. The risk tier from `tools/ci/changed-paths.mjs decide` (the gate's own rules) adjusts this: low tier passes `postgres` without running and runs only the e2e smoke set in `prod-build` (the full set when `e2e/` changed); high tier skips nothing by path. No run on a push to main: the gate merges only an up to date, green head |
| `security` (gitleaks) | every pull request push, drafts included; nightly on main | pushes to main |
| `perf` | ready pull requests that change client, server or bundle code (the workflow's `paths` filter, test files, CSS and images under `src/` excluded), `public/` (the service worker and images included), `src/fixtures/` or `tsconfig.json`; the `perf` label measures again, only within those paths (the filter applies to label events too); nightly on main | drafts, other labels, pushes to main, pull requests outside its paths (no run at all) |
| `merge-gate` | a completed ci run of a pull request that was not cancelled, a verdict or reply comment, hourly, by hand | everything else, before a runner starts |
| `deploy-on-merge` | push to main, then the `production-batch` environment's 15 minute wait timer, which holds no runner | |
| `mutation` | weekly (Sunday) and by hand | |

The tiers, and which reviewers each one needs, are in `docs/PIPELINE.md` (Risk tiers).

Billed time rounds each job up to the minute, so a check that fits in an existing job goes into it rather than into a new one.

## Stack defaults (ask before changing)

- Next.js (App Router) with TypeScript strict, Postgres with Drizzle and checked-in migrations, Auth.js (Google, Apple, email link; no passwords).
- Luxon for all time zone math, with no manual offset arithmetic anywhere. Airport time zones come from a maintained dataset, not a hand typed list.
- Plain CSS modules or Tailwind, whichever keeps docs/DESIGN.md easiest to follow; no component library that brings its own look.
- Installable PWA, no offline sync in v1. Vitest for unit tests, Playwright for end to end flows.

## How to work

- Build one phase at a time from `docs/PHASES.md`; a phase is done when its acceptance checks pass against the fixture trip.
- Time logic and permission logic get unit tests before UI is built on them, using the fixture trip's flights (`docs/TIME_RULES.md` lists the expected outputs).
- Design the phone layout first, then widen it. Use real content from the fixture trip in every screen and test, never lorem ipsum or placeholders like "Event title". Keep UI copy short and plain (docs/DESIGN.md, Copy).
- When a rule in the docs seems wrong or a case is not covered, stop and ask instead of inventing behavior.

## Definition of done

- [ ] `npm run check` passes (types, lint, tests).
- [ ] New behavior has tests; a bug fix has a test that failed before the fix.
- [ ] The root cause was fixed, not the symptom.
- [ ] UI or integration changes were run and looked at; the evidence is in the pull request.
- [ ] `docs/ARCHITECTURE.md` and `docs/FEATURES.md` match the new behavior.
- [ ] Nothing dead or deprecated was left behind.

## Credit

Rules 6, 8, 9, 10, 11 and the trust pyramid adopt ideas from Lauren Tan's talk *All Code Is Slop (Except Mine)* at AI Engineer (https://ai.engineer/talks/O_zcc6Xl12g-all-code-is-slop-except-mine): encode decisions as APIs and checks rather than prose, ban comments and put guidance in lint diagnostics, enforce boundaries mechanically, turn repeated review corrections into checks, treat the code base as the input every agent learns from, and have agents show the running product with reviewable models of behavior.
