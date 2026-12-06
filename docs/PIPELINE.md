# Delivery pipeline

How work gets built here: one architect plans and integrates, a UX lead specifies every screen before it is built, engineers build in parallel, and reviewers scrutinize every pull request before it merges. Which reviewers, how deep they go and which CI runs depend on the pull request's risk tier (docs, low, normal or high), which the merge gate computes from the changed paths (see Risk tiers below); a screen change also gets two UX reviewers (phone and desktop) and the UX lead's verdict. The roles are defined in `.claude/agents/`.

| Role | Model | Does | Never does |
|---|---|---|---|
| Architect, dev lead (`architect`) | Opus | Plans work packages, sorts dependencies, owns shared files, merges, resolves conflicts, final QA on main | Merges with a failing check, an open critical or high security finding, or a UX lead send back |
| Engineer (`engineer`) | Sonnet | Builds one work package test first in its own worktree, opens the PR, decides on each review point | Commits to main, adds dependencies, edits files another package owns |
| QA reviewer (`qa-reviewer`) | Sonnet | Proves defects with tests or by running the app, checks the acceptance tests | Edits the code |
| Security reviewer (`security-reviewer`) | Sonnet | Reviews access control, data exposure, tokens, input handling, outbound calls, logging | Edits the code, pastes personal data into comments |
| Product manager (`product-manager`) | Sonnet | Reviews the plan and every user facing PR as a user on a phone | Edits the code |
| UX lead (`ux-lead`) | Opus | Owns docs/UX.md, writes a design spec in `.pipeline/specs/WP-NN.md` before any screen is built, gives the final UX verdict on every user facing PR | Edits application code; a "send back" blocks the merge until the lead signs off |
| UX reviewer (`ux-reviewer`) | Sonnet | Reviews one user facing PR on one device class (phone or desktop) against docs/UX.md, docs/DESIGN.md and the spec, with screenshots and axe | Edits the code, resizes anyone's browser window |

## Flow

```mermaid
flowchart LR
  A[Architect plans a wave<br/>.pipeline/plan.md] --> PM0[PM reviews the plan]
  PM0 --> A2[Architect adjusts plan,<br/>prep commits on main]
  A2 --> UXS[UX lead writes a spec<br/>for each package with a screen]
  UXS --> E1
  A2 --> E1[Engineer WP-01<br/>worktree + branch]
  A2 --> E2[Engineer WP-02]
  A2 --> E3[Engineer WP-n]
  E1 --> PR1[PR on GitHub<br/>CI runs]
  PR1 --> QA[QA review]
  PR1 --> SEC[Security review]
  PR1 --> PMR[Product review]
  PR1 --> UXP[UX review, phone]
  PR1 --> UXD[UX review, desktop]
  UXP --> UXL[UX lead verdict]
  UXD --> UXL
  UXL --> R
  QA --> R[Engineer applies or declines<br/>each point, replies on the PR]
  SEC --> R
  PMR --> R
  R --> M[Architect merges in planned order,<br/>resolves conflicts, migrations,<br/>full check and build]
  M --> NEXT[Next wave]
```

## Flow rules

The owner's rules for keeping work moving:

- No engineer sits idle. When one finishes, the architect hands over the next ready package straight away.
- An engineer has at most 2 open PRs. Send-backs on an open PR come before starting new work.
- All reviews start when a PR is open and CI is green. The UX lead's verdict comes after both UX passes (phone and desktop).
- A small re-review (3 points or fewer) is done from the diff within one turn, not as a fresh full review.
- Specs run one wave ahead: the UX lead writes a spec for a package before its engineer starts.
- Merge each PR when it is ready. Open PRs then merge main into their branch.
- At most 6 engineers work at once.
- Engineers open every pull request as a draft and mark it ready (`gh pr ready <n>`) at the moment they hand it back for review, in the same step as the one line to the coordinator. A reviewer whose verdict is "approve with changes", "clear with fixes" or "send back" converts the pull request back to a draft (`gh pr ready <n> --undo`) when it posts the verdict; the engineer marks it ready again with the Applied/Declined reply. This rule goes into every engineer and reviewer brief.
- Every reviewer brief says: read the gate's risk tier line on the pull request (the sticky "Merge gate" comment, or `node tools/merge-gate.mjs <n> --dry-run` while the pull request carries a hold label such as `needs-owner`) and match the review depth to it. Never guess the tier. A coordinator brief for a low-tier pull request says "light review".

## A pull request's life

```mermaid
stateDiagram-v2
  [*] --> Building: engineer starts in a worktree
  Building --> Open: tests pass, npm run check passes, PR opened
  Open --> InReview: CI green
  Open --> Building: CI red
  InReview --> Addressing: QA, security, product and (for screens) UX reviews posted
  Addressing --> ReadyToMerge: every point applied or declined with a reason,<br/>no open critical or high security finding,<br/>no UX lead send back
  Addressing --> Building: changes needed
  ReadyToMerge --> Merged: architect merges in planned order
  ReadyToMerge --> Building: conflict or failure the architect sends back
  Merged --> [*]
```

## Architect checklist before a merge

- [ ] CI is green, including the accessibility gate in the e2e job.
- [ ] No open critical or high security finding and no UX lead send back.
- [ ] A reviewer finding repeated twice must come with a new check (lint rule, test, type or CI job) that catches it, with a message that says what to do instead, and the existing examples removed. Prose in docs/ENGINEERING.md alone does not close it.
- [ ] Any prose rule that a check now enforces is deleted from the docs and replaced by a pointer to the check.

### Draft pull requests and CI

- A pull request is a draft while the engineer builds and while a reviewer's changes are being made. A push to a draft runs `changes` and `test` (lint, typecheck, statecharts, audit, migrations, the branch-current check and the unit tests with coverage) the one-minute `static` job that reports `test`'s result under the name the ruleset requires, and gitleaks, nothing else, so a work in progress push costs one test job plus a minute.
- On a draft, `postgres` and `prod-build` are skipped, and GitHub reports a skipped job under its unevaluated name expression (`needs.changes.outputs.draft != 'false' && 'postgres (draft, runs when ready)' || 'postgres'`), never as `postgres` or `prod-build`. Whether the pull request is a draft is read by the `changes` job from the pull request itself when the run starts (`gh api repos/$GH_REPO/pulls/$PR --jq .draft`), never from the event that started the run: a push followed seconds later by marking the pull request ready makes a `synchronize` run whose event still says draft, and on #153 that run was the only ci run on the head. If the draft state cannot be read, `changes` fails and the two jobs skip, so the gate sees them as not reported. So a draft run can never stand in for them: the gate and the ruleset see them as not reported until a run on a ready pull request reports them. For the same reason these two jobs are never skipped on a ready pull request: when there is nothing for them to do they run one step that says why and pass, which costs about a minute.
- Marking the pull request ready starts the full run, so CI runs alongside the reviews and the reviewers have results before they finish. Reviewers never review without CI.
- Each review-fix push reruns CI, and the concurrency group cancels the superseded run. A re-run reads the draft state again, so re-running a run created while the pull request was a draft runs everything once it is ready.
- Pull requests that change only Markdown documentation skip the heavy work (`.pipeline/` is not documentation: tracked files there, such as configs agents run, get CI and review like any code): a small `changes` job decides; `test` and `static` are skipped (reported "skipped", which the merge gate counts as passing only when `changes` succeeded on the same head and the change is documentation only), and `postgres` and `prod-build` pass with one step that says why (a workflow level path filter would leave them pending forever).
- `postgres` (every test against a real Postgres) runs only when something that can reach the database changed. `tools/ci/changed-paths.mjs postgres` decides from the file list, and fails closed: it answers "skip" only when every changed path is documentation or on its no-database list (`e2e/`, `public/`, CSS, `perf/`, `src/domain/` (pure by lint), `src/lint/`, the gate, dashboard and lint tools, workflows other than `ci.yml`, the Playwright, Lighthouse, Stryker and gitleaks configs). Anything else, including any new path, `src/app/` (pages query the database directly) and `src/server/`, runs it. When it is not needed, `postgres` passes with one step that says why.
- Performance (`measure`) runs nightly on main and on ready pull requests that change `src/app`, `src/server`, `src/components`, `src/lib`, `src/domain`, `src/proxy.ts`, `src/instrumentation.ts`, `drizzle/`, `perf/`, `next.config.*`, the package files or the perf workflow and its config. It also starts for anything under `public/` (images and the service worker `sw.js` included), `src/fixtures/` (the trips the hot paths measure) and `tsconfig.json`; those entries come after the negations, so no negation drops them. Test files outside `perf/` and `*.perf.test.ts` do not count. The workflow's own `paths` filter decides, so a pull request that touches none of these starts no perf run at all and spends no runner minute (perf is not a required check, so a path filter cannot leave a required check pending). Adding the `perf` label measures a pull request again only when it is within these paths: GitHub applies a workflow's `paths` filter to every `pull_request` event, `labeled` included, and one workflow cannot have a second `pull_request` trigger without it, so on a pull request outside the paths the label does nothing. To measure one out of scope, run perf by hand on its branch (`gh workflow run perf.yml --ref <branch>`; the summary is in the run, not in a comment). Its pull request comment compares against the fixed budgets in `perf/budgets.json` and the Lighthouse configs, not against a run on main, so dropping the run on pushes to main loses no baseline: the nightly run on main is the check that main stays inside the budgets.
- The bundle budget blocks merges. `prod-build`, a required check that already builds, runs `scripts/bundle-budget.ts` against its own build and fails when any route's first load JavaScript is over its budget in `perf/budgets.json`. It runs whenever the build runs, that is on every pull request that changes anything other than documentation, in every tier, so any change to client code is covered. A required check cannot have a workflow level `paths` filter (it would never report on other pull requests), which is why the budget lives in `prod-build` and not in `perf`. `perf` still measures the bundle for its comment.
- The hot path and MCP timing budgets do not block: `perf` is not a required check. Timing on a shared runner is noisy (`buildTripGrid` once measured 33.057 ms against its 33 ms budget with no app change), so a measurement over its budget is taken again, up to two more times, and the fastest median counts (`withinBudget` in `perf/harness.ts`). The results and the comment say how many tries it took ("ok (2 tries)"); a real regression is over on every try and still turns `measure` red.
- CI on a ready pull request is five jobs: `changes`, `test` (the static checks, then the unit tests with coverage), `static` (a one-step job that needs `test` and passes only when `test` passed; it keeps the check name the ruleset requires, costs one billed minute, is skipped exactly when `test` is skipped and fails whenever `test` failed or was cancelled), `postgres` and `prod-build` (one production build used for the end to end tests and the production guard checks), plus `gitleaks` in the security workflow.
- Nothing in ci, perf or security runs on a push to main. The gate merges only a pull request that is up to date with main and green at its head, so the merge commit's tree is the one CI already tested, and gitleaks already scanned the whole history of that head. ci (02:37 UTC) and gitleaks (02:53 UTC) run nightly on main as a safety net, and both can be dispatched by hand.
- The gate has no `pull_request_target` trigger: since Dec 4 GitHub refuses that trigger at startup on public repositories unless an Actions policy allows it, and every such run failed. Label changes therefore do not wake the gate; the hourly run or a dispatch does.
- The gate does not wake when gitleaks finishes: gitleaks takes under a minute and ci several, so ci finishing is the event that can make a pull request mergeable. In the rare case gitleaks finishes last, the next wake picks the pull request up: every run sweeps every open pull request, so any other pull request's ci finishing or any verdict does it. GitHub runs scheduled workflows late or not at all under load (the 15 minute schedule fired 13 times between Nov 27 and Dec 4), so the hourly schedule is only a backstop and the gate relies on its events.
- In the low risk tier `postgres` passes without running and `prod-build` runs the e2e smoke set only; in the high tier nothing is skipped by path. See Risk tiers.
- Mutation testing (`mutation`, Stryker on `src/domain`) runs weekly, Sunday 04:47 UTC, and by hand. Its threshold never fails a build (`break: 0`) and nothing reads its report daily.

### Risk tiers

The gate computes a risk tier from the changed paths (`riskTier` in `tools/merge-gate-lib.mjs`; the patterns are data under `tiers` in `tools/merge-gate-config.json`). The author never chooses it. A change that crosses tiers takes the highest.

| Tier | When | Required reviewers | Review depth | CI |
|---|---|---|---|---|
| Docs | only documentation (`docs/**/*.md` except STATECHARTS, PIPELINE and SECURITY, and root Markdown; not `.pipeline/`) | none | none | gitleaks; `test`, `postgres` and `prod-build` pass without running |
| Low | only tests (`*.test.ts(x)` outside server and permission paths), `e2e/`, image assets in `public/` and `src/app/`, CSS | QA; UX too when `public/`, CSS or an image changed | Light: read the diff, check CI, run locally only what the change touches (for example the changed e2e spec once). No full local suite. | `test`, gitleaks, and `prod-build` with the e2e smoke set (`a11y`, `pwa`, `sign-in`); `postgres` passes without running. If `e2e/` changed, the full `prod-build` runs, because order dependence is the main e2e failure. perf ignores CSS and images. |
| Normal | anything else that is not high: `src/app` UI, `src/domain` outside the high list, services other than the high ones (sharing, view link, member, assistant, deletion, export), `src/server/security/`, API routes and server actions, the package files and configs, `public/sw.js`, tooling, scripts | QA; Security for every path it maps (all of `src/server/`, `src/app/api/`, every route handler (`route.ts`, `.tsx`, `.js` or `.jsx`) under `src/app/`, server actions, the package files, `next.config.*`, `vercel.json`, the seed and import scripts), exactly as before; Product for every `.ts` and `.tsx` file under `src/app/` (copy and behaviour live in both, including every route handler and server action), `src/domain/checks/` and `src/domain/import/`; UX for tsx, CSS, `public/` and the manifest; Architect for its structural paths, except a `src/app/layout.tsx` change of 10 lines or fewer, and for any change of 400 lines or more | Standard: as before, with the local e2e for the changed area plus a11y | everything, with the path gating above (`postgres` only when the database can be reached, perf only for client and bundle changes) |
| High | all code that decides who sees what or who can do what: the projection and permission code (`src/domain/visibility/`, `canSeeIdea` in `src/domain/ideas/ideas.ts`, the item visibility, invite and view link machines, any `src/domain/**/projection*` or `sharing*`), the sharing, view link, member and assistant token services, `src/server/services/leaving-codes.ts` (whose confirmation codes a leaver keeps), the personal view and presence in `src/domain/people/`, `src/server/web.ts` (`requireUser` and the trip and share link page loaders), the invite actions, claim and route handlers (`src/app/invite/**/*.ts`), the personal data export (`src/app/account/export/`) and the MCP token route (`src/app/api/mcp/`); auth and sessions (`src/server/auth/`, `src/domain/auth/`); `src/proxy.ts` and `src/instrumentation.ts`; data stores and migrations (`drizzle/`, `src/server/db/schema.ts`, `scripts/migrate.ts`, the repository files that write the private and sealed tables, `src/server/repo/trip-repo.ts` and `activity-repo.ts`, and the sealing code in `src/server/crypto/`); `deletion-service` and `export-service`; import sealing (`src/server/import/`); `docs/SECURITY.md`; the gate, `tools/ci/` and `.github/`; all of these including their tests; `.claude/` and `CLAUDE.md`; the gate's own tests; any new top-level path | QA, Security and Architect always, plus Product and UX by path | Deep: as before, plus an explicit attack pass (hidden-item leaks, a stranger's access) written in the Security verdict | everything, with no path skips (`postgres` and `prod-build` always run in full) |

- High does not mean "has Security": Security is required by path in every tier above docs, exactly as before WP-67. High means Architect always, the deep review with an attack pass, and CI with no path skips.
- Unknown paths under a known top-level directory are Normal. A new top-level path is High until it is added to `tiers.knownTopLevel`. A test file under a path Security maps (for example `src/server/**/x.test.ts`) is Normal, never Low.
- The `risk:high` label (coordinator or owner only) raises a pull request to High. Nothing lowers a tier: no label does, and once `risk:high` has been added, taking it off does not lower it either (the gate and CI read the label's history, not only the current labels). If the label is added after CI decided what to run on the head, the gate blocks until the ci workflow runs again (`gh run rerun <id>` of the latest ci run on the head, or a push), so the high-tier run with no path skips is the one that counts.
- CI's `changes` job runs `tools/ci/changed-paths.mjs decide` from the base branch (the same tier rules the gate uses) and outputs the tier. A required check the tier does not need is never skipped: it passes with one step that names the reason, under its own name, the same mechanism as the docs-only path above. Anything `changes` cannot read runs everything.
- The gate writes the tier at the top of its one sticky comment, edited in place, for example "Risk: low. Required: QA, UX. Checks: test and static (lint and types), gitleaks, and prod-build with the e2e smoke set (...)". The sweep skips pull requests with a hold label, so for those the reviewers run `node tools/merge-gate.mjs <n> --dry-run`, whose first line per pull request is the same tier line.
- `CLAUDE.md`, `.claude/` and workflows stay owner-merge whatever the tier.

### Merging under the branch ruleset

Main has a ruleset with no bypass: every change goes through a pull request (no approvals needed), no force push or branch deletion, the required checks are `static`, `test`, `postgres`, `prod-build` and `gitleaks`, and the branch must be up to date with main before it merges. So every merge goes like this, one merge at a time:

1. Update the branch with main: `gh api -X PUT repos/kenneth-yu/trip-planner/pulls/<n>/update-branch`.
2. Wait for the required checks on the new head.
3. Merge: `gh pr merge <n> --merge --delete-branch --match-head-commit <sha>`.

A job that its `if` skips (`test` on a documentation-only change) reports "skipped". GitHub's ruleset counts that as passing, so the merge gate checks why it was skipped (below). `postgres` and `prod-build` are never skipped on a ready pull request; with nothing to do they pass with one step that says why. On a draft they are skipped under their unevaluated name expression, so they count as not reported.

### The merge gate

Agents never merge by hand. They post verdicts and push; the `merge-gate` workflow does the rest. It runs when a ci run of a pull request completes with any result but cancelled or skipped (a red run matters too: the pull request in flight holds the one-at-a-time update queue, and a red result frees it), on an owner comment that carries a verdict or a reply, every hour as a backstop (minute 41), and on demand (`gh workflow run merge-gate.yml`, for example right after removing a `hold`, `do-not-merge` or `needs-owner` label), one run at a time (`merge-gate` concurrency group, nothing cancelled, so a run never stops between an update and a merge; a newer waiting run replaces an older waiting one). Every other event is skipped by the job's `if` before a runner starts: cancelled or skipped runs, runs on main, bot comments and comments without `Verdict:`, `Applied` or `Declined`. Each run goes through the open, non-draft pull requests from this repository and merges at most one.

A pull request merges when all of this holds (the logic is `tools/merge-gate-lib.mjs`, tested in `src/tools/merge-gate.test.ts`; the reviewer mapping is data in `tools/merge-gate-config.json`):

- The checks `static`, `test`, `postgres`, `prod-build` and `gitleaks` are green on the head (`requiredChecks` in the config, the same list as the ruleset; `test` runs the static checks and `static` passes only when `test` passed). A skipped `static`, `test`, `postgres` or `prod-build` counts as passing only when the `changes` check run on the same head succeeded and the change needs no code checks: the gate decides that with `decide` from `tools/ci/changed-paths-lib.mjs`, the function the `changes` job runs, over the same file listing and the same `risk:high` history (a job's outputs cannot be read through the API, and the gate's token has no Actions permission to read its log). A docs-only change raised to High by the label needs every check. Any other skip, including one with the `changes` job missing, skipped or failed, blocks with "CI did not run <check> on <short sha>; push or re-run CI." A skipped `gitleaks` never counts. A check a draft run skipped carries its unevaluated name expression, not the check's name, so it has not reported. In the low and normal tiers `postgres` and `prod-build` do not skip: they pass with one step that names the reason, so the gate sees them green.
- Every reviewer the pull request's risk tier calls for has a fresh, positive verdict (the table under Risk tiers). Documentation only pull requests need no review.
- Verdicts come only from the repository owner's account (every agent posts as it), under the standard heading, with the first body line `Verdict: <word> at <sha>`: approve, approve with changes or send back for QA, Product, UX lead and Architect; clear, clear with fixes or blocked for Security. The sha is the commit reviewed. "With changes" and "with fixes" count once a reply naming the reviewer (`QA: Applied 1 and 2, Declined 3.`) was created after the last code push. "After" and "latest" for verdicts and replies always mean by the comment's creation time (`created_at`); an edit does not change a comment's time or order (see the reply rules below for what an edit or a deletion can still change). A verdict on an earlier commit is stale unless only verified merges of main follow it (below).
- A pull request that changes the app has exactly one `Semver: major`, `Semver: minor` or `Semver: patch` line in its body (breaking is major, a feature is minor, a fix is patch).
- No `hold` or `do-not-merge` label. A pull request that touches `.claude/`, `CLAUDE.md` or `.github/workflows/` is labelled `needs-owner` and never merges through the gate (the `GATE_TOKEN` is created without the Workflows permission, so GitHub would refuse the push or merge anyway; if its refusal names the workflow scope, the gate treats it the same way and does not retry). The `needs-owner` label also stops the gate until the owner removes it or merges the pull request.
- The gate read everything it needs. If a file list, comment list, check list or compare result is missing or truncated, it merges nothing and says so in its one comment.

When a pull request passes but its branch is behind main, the gate updates the branch, the checks run again as for any push, and it merges on a later run (the ci run finishing wakes it). When it passes and is up to date, the gate merges with the head sha pinned. Updating, merging and deleting the merged branch use the `GATE_TOKEN` repository secret (a fine grained token for this repository), so the pushes count as the owner's and trigger the normal workflows; everything else in the gate uses the workflow token. If the secret is missing the gate does nothing to the branch and says so in its comment; it never falls back to the workflow token. When it does not pass, the gate leaves one comment, edited in place, listing what is missing.

A run reads every open pull request first and then acts: it merges at most one (the first that is green and up to date), and then updates at most one approved pull request with `update-branch`. Approved means every rule except the checks passes. Updates go one at a time because only the pull request updated after the last merge can merge: updating several at once ran every other one's full CI for nothing each time one merged (122 update runs on Nov 28). The next in line is an approved pull request whose checks are running (it was already chosen), then one whose checks passed, then one whose checks failed, each by number. While an approved pull request's checks are running and nothing merged, nothing else is updated. When a merge happens, the next in line is updated in the same run.

Which commits came after a verdict is decided by git ancestry, never by where a commit sits in GitHub's pull request commit list (that list is sorted by commit date, which the author's clock sets): the commits after V are `git rev-list V..H` over the pull request's commits, worked out from their parent links (`commitsAfter` in the gate). A verdict on a commit that is not an ancestor of H counts as naming a commit outside the pull request. The time of the latest code push is the first check run on the first commit, in ancestry order, that contains every code commit.

Merging main in does not ask for a re-review. A verdict at commit V still counts at the head H when every commit after V is a merge of main (its second parent is already in main) that is a clean merge and leaves the pull request's own change unchanged. Clean means `git merge-tree --write-tree` of its two parents reports no conflict and its result tree is exactly the merge commit's tree, so the merge commit holds nothing a plain `git merge` would not have produced. Unchanged means the patch from `merge-base(main, merge)` to the merge is identical to the patch from `merge-base(main, first parent)` to its first parent, compared as every file header and every added and removed line, in order and whitespace included, without line numbers or context. The digest alone could not tell a merge that moves a line of the change to another place in the same file (for example an authorization check moved from one function to another), which is why the clean-merge tree check comes first; with it, lines that only main moved around the change do not re-stale. git decides this, with no API call, and Applied/Declined replies follow the same rule. Any difference makes every verdict stale, for every role: any conflict, even one resolved exactly as git would, a hand edit inside a merge commit, a fix folded into a merge, or main landing part of the same change. A normal code push after a verdict always does. The required checks must still be green at H, and CI always runs again on the merged code, so a break that only appears with main is still caught.

A reply to an "approve with changes" or "clear with fixes" verdict names the role and says Applied or Declined, on one line or on two lines in a row ("QA:" then "Applied 1, 2"). Only replies from the owner's account created after the latest verdict for that role count, and the gate checks the latest of them against the last code push: an engineer who replies, pushes more code and replies again is judged by the second reply, and a reply created before the last code push is stale. The latest verdict, the order of replies and the push check all use each comment's creation time, never its edit time. An edit does not change a comment's time or order: a reply posted before the push and edited after it stays stale, and editing an older verdict never makes it the latest. The gate does read each comment's current text, though, so editing the latest verdict's text changes the result (editing it from send back to approve makes it pass), and so does editing a reply's text. Deleting a newer comment also changes the result: delete the latest send back and the verdict before it is the latest again. Only the owner's account can edit or delete these comments, and it could post a new verdict anyway. The workflow runs on edited comments too (not on deleted ones; the hourly sweep picks those up). The dashboard (`summarizeVerdicts` in `tools/dashboard-lib.mjs`) picks the same latest verdict the gate does, with the gate's own helpers, but it decides whether a verdict is fresh by a plain sha match against the head: it does not know about verified merges of main, so after a merge of main it can show a verdict the gate counts as stale. When the gate refuses, its comment shows the format: `QA: Applied 1 and 2, Declined 3.`

The workflow token has about 1,000 API calls an hour, so the gate spends them carefully. A pull request costs six read calls (the pull request, its files, comments, commits, check runs and the compare with main); merges of main are verified with git; every list asks for whole pages of 100. A pull request that carries `hold`, `do-not-merge` or `needs-owner` is skipped without being read. The gate runs hourly, on a completed `ci` run of a pull request that was not cancelled, and on an owner comment that contains `Verdict:`, `Applied` or `Declined`; event runs first wait 15 seconds so a burst becomes one run while the whole run stays inside one billed minute (the evaluation itself takes about 20 seconds). Each run prints the calls each pull request took and the budget left at the end (the `rate_limit` call is free). With fewer than 150 calls left it does nothing and says so as a warning; if GitHub answers that the limit is used up it stops at once, merges nothing and comments on nothing, and the run fails.

At merge time the gate writes the validated level into the merge commit as a `Semver:` line and the push to main starts the `release` workflow for that commit. `release` reads that line only (never the pull request body, and not inside a code fence), releases only when the merge changed an app path, tags the next version from the latest tag at run time (it works the tag out again once if the tag already exists, and fails loudly after that) and creates a GitHub release titled with the pull request's title. It never commits to main. Vercel deploys from Git only for the `production` branch (`git.deploymentEnabled` in `vercel.json`: `*` and `**` off, `production` on; a branch deploys when any matching rule is true). No push, pull request or merge to any other branch creates a Vercel deployment, not even one that is cancelled, so none of them count against Vercel's daily deployment limit. CI's `prod-build` proves the build, and the owner reviews the app on the local review server. Production deploys app changes merged to main, batched. The `deploy-on-merge` workflow starts on every push to main and its job waits on the `production-batch` environment, whose 15 minute wait timer holds the job without a runner (no billed minutes while it waits). A newer push cancels the waiting run (`concurrency: deploy-on-merge`, `cancel-in-progress: true`), so a burst of merges becomes one deployment 15 minutes after the last merge. When the job starts it first refuses to deploy a main head younger than 14 minutes, so if the wait timer is ever missing (the environment not set up, or the repository made private on the Free, Pro or Team plan, where GitHub ignores wait timers) the run fails red and deploys nothing rather than deploying every merge; use `deploy-prod` meanwhile, and before making the repository private replace the timer with a schedule. Then it diffs `production` against main and moves `production` to main only when `changesApp` (`tools/ci/deploy-needed.mjs`, the same app paths the release uses) says the app changed. Docs, tests, tooling and CI changes never deploy, and pull request branches and CI runs never deploy. The architect tells the owner when a group of features has gone out. The `deploy-prod` workflow (run by hand from main, with the confirmation text, in the `production` environment so a required reviewer can be added) force-pushes main's commit to `production`, which Vercel's project uses as its production branch. Owners use it to deploy at once; it is one deployment per run, with no Vercel token. Vercel runs `vercel-build` (migrations, then the build) as before, and `prod-smoke` runs when Vercel's own commit status (context `Vercel`) turns success on a commit the `production` branch points at. It does not listen to GitHub deployment records: a job with `environment: production` (such as `deploy-prod`) creates one as soon as it starts, before Vercel has built anything, and GitHub compares environment names without case. `deploy-on-merge` uses only the `production-batch` environment, never one named `production`, for the same reason; prod-smoke listens to Vercel's status, not to deployment records, so the `production-batch` record does not start it. Nobody pushes to `production` by hand.

### Working rules

1. Report only a change of state: a pull request opened, pushed, blocked, a verdict posted, or merged. Do not send "still waiting" or "nothing changed" reports, and do not relay another agent's report. Engineers put the details in a pull request comment and send the coordinator one line. Escalate only what needs a decision.
2. Hot files: two packages in flight never share a hot file, such as `day-view.tsx`, `nav.tsx`, `rate-limit.ts` or `actions.ts`. If they have to, split the file first in a small refactor pull request. Every spec carries a "files touched" line, and the architect checks the overlap (`git diff --stat` per branch, or against the spec's list) before starting a package.
3. Copy: the UX lead owns all user facing copy. Product reviews behaviour and scope only, never wording. If product thinks a line of copy is wrong, it tells the UX lead and does not propose replacement text.

## How conflicts are avoided

- Each wave's packages own disjoint files. Shared hot files (database schema, migrations, domain types, navigation, package files, feature map, architecture doc) have one owner per wave or change only in an architect prep commit on main.
- Dependencies are installed by the architect on main before a wave starts.
- Migrations are generated by the architect at merge time, in merge order.
- Where two packages meet, the architect writes the contract (function signatures) into the plan or lands it on main first.

## State machines and generated charts

State machines are code: each lives in `src/domain/state/<name>.machine.ts` with exactly one `export const machine = defineMachine(...)`, and services take the next state from `transition`. `docs/STATECHARTS.md` is generated by `npm run docs:statecharts` and checked by `npm run docs:statecharts:check` in CI. Adding a machine touches no shared registry, because the generator finds machines by glob. On a merge conflict in `docs/STATECHARTS.md`, rerun the generator instead of merging by hand.

## Self-healing

Every agent follows the protocol in the plan. On a failure (test, lint, type, build, CI job, migration, conflict), read the real error, state a hypothesis, reproduce, fix the root cause and rerun the full check, with up to three attempts per distinct problem, each logged in the incidents table of `.pipeline/status.md`. Never heal by weakening: no skipped or deleted tests, lowered floors or budgets, disabled lint rules, casts or hiding retries. After three failed attempts write a blocker file, mark the package blocked and move on. A refused action is a blocker for the user, not something to work around. Every run ends by updating the status file.

## Working files

`.pipeline/` in the main checkout is gitignored: the plan, PR pointers, review copies, scratch tests and the status log. Reviews themselves live on the GitHub pull requests.

## Checking phone layouts

Never resize anyone's browser window. Serve the phone frame and open it in a tab:

```bash
python3 -m http.server 8766 --directory tools/phone-frame --bind 127.0.0.1
```

Then open `http://localhost:8766/?url=http://localhost:3000/trips/<trip id>`. The frame is 390 by 844 and the app inside it uses its phone layout. Use `localhost` (not `127.0.0.1`) for both, so the sign in cookie is sent.

The frame works only against `npm run dev` or `node tools/review-server.mjs --dev`. The production review server refuses to be framed, and its framing headers stay as they are. To check phone layouts against a production review server, use a 390 by 844 browser viewport instead: a Playwright viewport, or the browser pane's viewport, reset to its own size afterwards.

## Running an app from a worktree

Use the review server. It picks a free port, seeds the demo trips into a scratch database, and prints the URL:

```bash
node tools/review-server.mjs
node tools/review-server.mjs --dev
```

- Default: `next build` then `next start` with `REVIEW_SERVER=1` and `DEV_SIGN_IN=1` (a flag the app honours only when no Vercel variable and no `DATABASE_URL` is present), so you see the production build signed in (`/api/dev/sign-in?as=kenny`) on a scratch embedded database seeded with the demo trips.
- `--dev` runs `next dev` instead. Use it only when asked: it is the heavy mode.
- It listens on 127.0.0.1 only and passes the child process an allowlisted environment (no email, Google or database variables).
- It refuses to start when `DATABASE_URL` is set in your shell or when the folder has an env file (`.env`, `.env.local` and the like), so it can never touch a real database or read real secrets. It never reads those files.
- It stops itself after 45 minutes. The server runs under `timeout`, so it is killed on schedule even if the wrapper is killed. Stop it before you finish (Ctrl-C).
- At most 2 review servers run at once across all worktrees. The lock lives in `trip-planner-review-servers` under the system temp directory, stale entries are removed, and a third start prints which pids and ports hold the slots.
- Secrets are generated per run and never printed. The scratch database is deleted on exit. Never point it at a real database.

## Watching the pipeline

```bash
node tools/dashboard.mjs
```

Opens a live dashboard at `http://localhost:8790` (listens on 127.0.0.1 only; `DASHBOARD_PORT` changes the port). It pushes a new snapshot to the page every few seconds and shows:
- **The laptop:** load and memory, so you can see when the agents are crowding it.
- **Each worktree as an agent:** its branch and package, whether it is working (a test, build, e2e or review server runs in it, or a file changed in the last three minutes), what it is running with its CPU and memory, uncommitted files and the last commit.
- **Work packages from `.pipeline/plan.md`:** planned, building, in review, merged, and whether a spec exists.
- **Each open pull request:** its required checks, the reviewers its paths need with fresh or stale verdicts, and what the merge gate says is missing.
- **CI runs in progress and recent failures.**
- **Deploys:** the commit the `production` branch points at, the app changes merged to main that production does not have yet (merge commits in `production...main` that touch app paths), and, while a `deploy-on-merge` run waits on its 15 minute environment timer, "deploying in ~N min". A manual `deploy-prod` run or a run past its wait shows "deploying now".
- **`.pipeline/status.md` and any blockers.**

Local state is read every 4 seconds and GitHub every 45 seconds, through `gh`, which uses about 9 calls a run. The page escapes everything it shows and loads nothing from the web. The parsing lives in `tools/dashboard-lib.mjs`, which reuses the merge gate's verdict parser, and is tested in `src/tools/dashboard.test.ts`.
