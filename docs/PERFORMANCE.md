# Performance budgets

Regressions in hot paths, bundle size, MCP response time and page vitals fail the `perf` workflow (`.github/workflows/perf.yml`). Every budget below came from a measurement, never from a guess, and each was shown to fail on a deliberately slowed function. A budget is changed only by the architect, with the new measurement and the reason added here. For an urgent fix while travelling, the architect may let a pull request merge with a failing budget, or raise the budget, without a fresh measurement; the reason and the date are then added here and the budget is re-measured afterwards.

All numbers are measured on the built app (`npx next build`, then `next start`), never `next dev`: in dev a trip page takes 0.5 to 1.6 seconds to render, which says nothing about production.

## How to run

- Hot paths and MCP: build first, then `npx vitest run --config vitest.perf.config.mts`. It starts the built app on a free port with a throwaway PGlite database, seeds the demo trips, creates a read-only assistant token, and stops everything afterwards.
- Bundle: `npx tsx scripts/bundle-budget.ts` after the build.
- Lighthouse: runs on the CI runner only (`npx @lhci/cli`), on GitHub-hosted ubuntu-latest with the runner's installed Chrome; it is not installed locally. The Lighthouse budgets were set from the medians of hosted runs, so they apply to that runner class; a run on other hardware (for example the self-hosted runner used for a few hours on Nov 27) is not comparable.
- Results land in `.next/perf/` as JSON and Markdown; CI uploads them as the `perf` artifact, writes the job summary and keeps one pull request comment up to date.

Budgets live in `perf/budgets.json`. A new hot path, MCP call or route with no entry fails with a message that says to add a measured budget.

## Hot paths

Median of 21 samples (always the same count), per call, on `src/fixtures/december-trip.json` (owner view) and the packed demo trip (`PACKED_TRIP`). `planCalendarImport` imports the fixture's 16 calendar events against the trip's visible items. Each sample is the mean of as many calls as fit in about 25 ms (one call for the slow paths, up to 50 for the fast ones), chosen from 8 warm up calls, so the work per test stays near half a second however fast or slow the runner is. A test also has a wall clock cap of 12 s: it stops sampling at the cap, and fails as too slow if it has fewer than 9 samples by then, which only a regression of tens of times can cause. The 60 s test timeout is unchanged. Before this, a test made 640 calls whatever they cost, so `planCalendarImport` (about 55 ms a call) took 25 s on one runner and 52 s on another, and timed out at 60 s on #47.

Re-baselined on Nov 27 on the CI runner that enforces them: GitHub-hosted ubuntu-latest (4 vCPU), perf run on #51. Each budget is 2 times that median, rounded up, with a floor of 1 ms: below a millisecond the median moves by more than its own size with scheduler jitter on a shared VM (projectTrip failed at 0.0402 ms against 0.04 ms), while any real regression in a hot path (an extra pass over the items, a lookup inside a loop) costs well over a millisecond on these trips. The first budgets, from a WSL2 development machine, were 2 to 3 times tighter and failed on the slower runner.

| Measure | Trip | Hosted median | Budget | Reason |
|---|---|---|---|---|
| projectTrip | december | 0.040 ms | 1 ms | Runs on every read; floor of 1 ms against timer noise |
| projectTrip | packed | 0.109 ms | 1 ms | Same |
| buildTripGrid | december | 16.2 ms | 33 ms | Home page and day strip |
| buildTripGrid | packed | 10.1 ms | 21 ms | Same |
| buildDays | december | 10.9 ms | 22 ms | Trip view and MCP `get_trip` |
| buildDays | packed | 4.7 ms | 10 ms | Same |
| runChecks | december | 22.6 ms | 46 ms | Attention strip and deadlines |
| runChecks | packed | 4.4 ms | 9 ms | Same |
| planCalendarImport | december | 72.3 ms | 145 ms | Calendar import and the inbox |
| planCalendarImport | packed | 71.6 ms | 144 ms | Same |
| planCalendarImport | 500 events at one moment (the import limit) | 63 ms (was 2,477 ms before the matching fix, over its 150 ms budget) | 150 ms | The worst case for an import: every event on the same day with a different title |

### Runner noise

Medians of one run on eleven hosted runs of the perf workflow (Nov 27, main and branches), per call. `max/min` is how far the same code moved between runs, with no change to it.

| Measure | Trip | Fastest | Median | Slowest | max/min | Budget |
|---|---|---|---|---|---|---|
| projectTrip | december | 0.016 ms | 0.029 ms | 0.036 ms | 2.3 | 1 ms |
| projectTrip | packed | 0.061 ms | 0.082 ms | 0.130 ms | 2.1 | 1 ms |
| buildTripGrid | december | 8.8 ms | 12.7 ms | 18.9 ms | 2.2 | 33 ms |
| buildTripGrid | packed | 5.1 ms | 7.5 ms | 11.1 ms | 2.2 | 21 ms |
| buildDays | december | 6.1 ms | 8.6 ms | 11.5 ms | 1.9 | 22 ms |
| buildDays | packed | 2.3 ms | 3.4 ms | 5.1 ms | 2.2 | 10 ms |
| runChecks | december | 12.6 ms | 18.1 ms | 25.1 ms | 2.0 | 46 ms |
| runChecks | packed | 2.4 ms | 3.4 ms | 4.8 ms | 2.0 | 9 ms |
| planCalendarImport | december | 38.9 ms | 56.9 ms | 102.5 ms | 2.6 | 145 ms |
| planCalendarImport | packed | 39.3 ms | 54.7 ms | 94.6 ms | 2.4 | 144 ms |

The same code runs 1.9 to 2.6 times slower on the slowest hosted runner than on the fastest. The budgets sit above the slowest healthy run by 1.75 to 2.0 times for `buildTripGrid`, `buildDays` and `runChecks`, by 1.4 to 1.5 times for `planCalendarImport`, and at the 1 ms floor for `projectTrip`, so they do not fire on a bad runner. The price is plain: an absolute budget cannot both tolerate that spread and catch a 2 times regression. A regression of `planCalendarImport` to 2 times its median (114 ms) stays inside its 145 ms budget; one to 3 times (170 ms) fails. A budget tight enough to catch 2 times (about 105 ms) would fail healthy runs on the slowest runners. The budgets are unchanged here, because they change only with a new measurement by the architect. A measurement that cannot take 9 samples inside the 12 s cap is recorded in the results and the summary as "slower than the cap", with its budget, and fails the test.

Each measurement now also records `referenceMs`, the median time of a fixed CPU workload (sorting 60 000 numbers) measured in the same run. Once a few more runs have collected it, the budgets can be expressed against it, which removes the runner speed and would let them sit near 2 times the median. That needs the data first, so it is recorded and not yet used.

These are slower than they look necessary because every time conversion goes through Luxon. Making them faster is welcome; lowering a budget needs a new measurement here.

### buildTripGrid over its budget after change days (WP-93, Dec 5)

`buildTripGrid/december` failed on four hosted runs on Dec 5 (#163's 6a7560c at 34.7 ms, then 2c75505 at 36.5, 7de6e32 at 35.0 and 4ef3b62 at 36.7 ms, against 33 ms). It was a real regression on top of runner noise. `runChecks/december` kept its level across those commits (median 17.6 ms on the runs without #163, 18.3 ms with it), so it serves as the runner's speed in the same run. Over 24 hosted runs of the perf workflow on Dec 5, 12 without the change day work of #163 and 12 with it:

| Per run, divided by `runChecks/december` | Without #163 (median, range) | With #163 (median, range) |
|---|---|---|
| buildTripGrid/december | 1.43 (1.39 to 1.65) | 1.56 (1.47 to 1.62) |
| buildDays/december | 0.54 (0.53 to 0.64) | 0.66 (0.62 to 0.68) |
| buildTripGrid minus buildDays | 0.89 (0.86 to 1.00) | 0.90 (0.85 to 0.96) |

`buildTripGrid` calls `buildDays`, and #163 made `buildDays` about 22 percent slower: `inTravelOrder` looks, for every day, at every stay and every move, and each look converts times to local dates and resolves the stay's city again. The rest of the grid did not change, and #165 (dismissed nights, the plan as a required argument) moved nothing: the perf test already measured `sleepPlan` inside `buildTripGrid` through its default argument. On the slowest runners the grid already measured 31.4 to 32.7 ms before #163, within 1 ms of the budget, so the 9 percent pushed every slow runner over.

Profiling the December grid showed where the time went: 44 percent in `itemCity` resolving an address-only stay through city-timezones (`resolvePlace`), once per day per stay, and most of the rest in `localDateKey` and `instantMs` converting the same instants again for every day. The fix keeps the budget and the output:

- `buildDays`, `buildTripGrid` and `nightStatuses` (which `sleepPlan` and the nowhere to sleep check use) each make one set of lookups per call (`lookups()`, `src/domain/time/lookups.ts`) and pass it down, so within that call `localDateKey`, `instantMs` and the city of an address-only item are worked out once per distinct text. Nothing is kept once the call returns; see the Decisions table in ARCHITECTURE.md. `nightStatuses` also works out each stay's nights once, not once per night.
- `travelOn` works out a flight's clock change only on the day it lands.
- Working out each stay's nights once in `sleepSpans` is main's code (WP-96, #175), not this change; WP-93 had made the same change, and the merge kept main's version, which also adds the blocks for stays with no city.

`src/domain/timeline/trip-grid.golden.test.ts` holds the grid, day strip, phone overview, days and sleep plan as main's own code produced them (main's `days.ts`, `trip-grid.ts` and `format.ts`), for the December trip (Kenny, Jacob, and Kenny mid trip), the December trip with an address-only stay only Kenny can see (as Kenny and as Jacob, so the two differ, and Jacob's never names it), and the four demo trips (the shared one also as its viewer Wren). It checks a second call gives the same answer as the first.

Per call, on one WSL2 machine at a load average under 1, main and this change alternating, five fresh processes each. Cold is the first call in a fresh process after `projectTrip`, as on a server's first request for a trip; warm is the harness median of the calls after it in the same process. Every call starts with nothing remembered, so warm means only that the JIT and Luxon are warm. `buildTripGrid` includes `sleepPlan`, as in the perf test:

| Measure | Main, cold | This change, cold | Main, warm | This change, warm |
|---|---|---|---|---|
| buildTripGrid/december | 68.0 to 78.1 ms | 24.8 to 26.9 ms | 28.2 to 29.5 ms | 6.3 to 6.8 ms |
| buildDays/december | 35.4 to 38.0 ms | 13.1 to 15.3 ms | 13.1 to 14.2 ms | 3.6 to 3.9 ms |
| runChecks/december | 49.3 to 62.4 ms | 36.2 to 42.7 ms | 19.5 to 20.2 ms | 11.1 to 11.4 ms |

`runChecks` gains only through `nightStatuses`; its other checks are unchanged. The first load JavaScript of `/trips/[tripId]` is 151,073 B on main and on this change (budget 151,200 B), and the add and edit pages are unchanged at 171,093 B.

No number in `perf/budgets.json` changed. The hosted medians after this change should be measured before any budget is lowered.

## MCP get_trip

Median of 21 calls after 8 warm up calls, under the same 12 s wall clock cap. In memory goes through the official MCP client over an in memory transport (service and projection, no network). HTTP is a JSON-RPC `tools/call` with a bearer token against the built app's `/api/mcp`, which adds the proxy, token lookup, a fresh MCP server per request and serialisation. Re-baselined on the hosted runner (perf run on #51): 2 times the median, rounded up to 10 ms.

| Measure | Hosted median | Budget | Reason |
|---|---|---|---|
| get_trip in memory | 55.4 ms | 120 ms | An assistant waiting on a tool call should not feel it |
| get_trip over HTTP | 67.4 ms | 140 ms | Same, plus the request path |

## First load JavaScript per route

The gzipped size of every script the browser loads for a route on first visit: the shared main files from the route's `build-manifest.json` plus the scripts in its `page_client-reference-manifest.js` (layouts and page), each counted once. The `nomodule` polyfill file is excluded because current browsers do not fetch it. Stylesheets are not counted. The parser is tested on a recorded manifest in `scripts/bundle-budget.test.ts`.

Sizes are bytes, and the kB in the CI report is 1024 bytes (137.3 kB is 140,6xx B). Budget is the measured size plus 7 percent, rounded up to the next 1000 bytes: enough that a rebuild with different chunking does not trip it, small enough that one new library does. Adding a client import of `city-timezones` raised the trip routes from 137 kB to 385 kB and failed every one of them.

Measured on Dec 4 with Node 22 on main at 324a8fa plus the next/link fix below (`npx next build` with throwaway secrets as in the `measure` job, then `npx tsx scripts/bundle-budget.ts`). The earlier column dated from before about 10 kB of creep; the trip page row said 140,651 B while main measured 150,892 B before #138 and 151,974 B after it.

| Route | Measured (gzip) | Budget |
|---|---|---|
| / | 141,079 B | 151,000 B |
| /_global-error | 135,888 B | 146,000 B |
| /_not-found | 136,055 B | 146,000 B |
| /not-on-your-account | 139,357 B | 149,000 B |
| /sign-in | 137,901 B | 148,000 B |
| /trips/[tripId] | 148,672 B | 151,100 B |
| /trips/[tripId]/add | 168,365 B | 178,000 B |
| /trips/[tripId]/activity | 141,357 B | 155,000 B |
| /trips/[tripId]/connect | 142,737 B | 151,000 B |
| /trips/[tripId]/deadlines | 142,447 B | 150,000 B |
| /trips/[tripId]/ideas | 143,848 B | 151,000 B |
| /trips/[tripId]/import | 141,359 B | 154,000 B |
| /trips/[tripId]/import/google | 141,307 B | 155,000 B |
| /trips/[tripId]/inbox | 145,034 B | 151,000 B |
| /trips/[tripId]/items/[itemId] | 145,246 B | 151,000 B |
| /trips/[tripId]/items/[itemId]/edit | 168,365 B | 183,000 B |
| /invite/join | 136,055 B | 146,000 B |
| /invite/lost | 139,357 B | 150,000 B |
| /invite/problem/[kind] | 136,055 B | 146,000 B |
| /trips/[tripId]/share | 143,959 B | 153,000 B |
| /account | 142,051 B | 155,000 B |
| /trips/[tripId]/settings/delete | 141,397 B | 155,000 B |
| /trips/[tripId]/settings | 142,803 B | 156,000 B |
| /trips/new | 140,162 B | 150,000 B |
| /v/[token] | 146,385 B | 154,000 B |

About 132 kB (132,369 B) of every route is the React and Next.js runtime; the add form adds about 25 kB, and the edit page loads the same form, so it measures the same as /add (168,365 B for both in the same build).

### One copy of next/link

`src/app/not-found.tsx`, the root not-found boundary, links back to `/` with a plain `<a href="/">`, not `next/link`. Turbopack gives that boundary its own client entry. While it imported `Link`, that entry got a 3,302 B chunk holding only the five `next/link` modules, and every route that also counts the not-found entry and has a `Link` in its own chunks (the trip layout's `TripNav`, for example) shipped `next/link` twice. Leaving a 404 with a full page load costs nothing that matters. `@next/next/no-html-link-for-pages` flags the plain anchor and inline disables are off, so `eslint.config.mjs` turns that one rule off for that one file only. Do not add `next/link` back to the root not-found page; a route that needs client navigation there should get its own not-found under a layout that already loads `next/link`.

The fix took 3,299 to 3,312 B off 22 of the 25 routes, for example `/trips/[tripId]` 151,974 → 148,672 B, `/` 144,380 → 141,079 B and `/trips/[tripId]/inbox` 148,346 → 145,034 B. `/_global-error` does not count the not-found entry, and `/invite/lost` and `/not-on-your-account` have no layout `Link`, so their one copy of `next/link` is the one their own page needs; those three are unchanged. Checked on the built app (`perf/serve.ts`, signed in): `/`, `/trips/[tripId]`, `/trips/[tripId]/inbox` and the 404 page each load at most one chunk holding `next/link`.

### Why the trip page budget was not raised (architect, Dec 4)

WP-55 (#138) put `/trips/[tripId]` at 151,981 B, 981 B over its 151,000 B budget, for a fair 1,089 B feature cost. The documented rule (measured plus 7 percent, rounded up to the next 1000) would have allowed 163,000 B. The rule sets a ceiling for a measured raise; it does not grant one. Main still shipped 3.3 kB of duplicate `next/link` and had already spent its margin on about 10 kB of unnoticed creep, so the honest choice was to remove the duplicate and keep the budget. After the fix, main with #138 measures 148,672 B, and with #139 (about 257 B) is projected near 148,930 B, about 2 kB under 151,000 B: one new library still fails it, which is what the budget is for. No number in `perf/budgets.json` changed. If a later change needs more, it is re-measured then.

### Keep what loaded (WP-62)

WP-62 puts `/trips/[tripId]` at 150,913 B, 87 B under its 151,000 B budget: about 1,980 B over main's projected 148,930 B. Most of it is in every route: the connection provider and its line in the root layout (about 1,050 B), the not saved wrapper that every form uses (about 1,050 B), and the `Link` wrapper that reports a pending navigation (about 250 B). `/trips/[tripId]/deadlines` is 145,624 B and `/trips/[tripId]/inbox` 147,015 B. There is no headroom left on the trip page: the next change that adds client code to it has to remove some first, or re-measure and argue for a raise here.

The round 1 fixes (the cross-tab account message, one refresh on reconnect, the exact network error messages) added about 230 B to the trip page. To stay inside the budget without raising it, the `Added` marker and the flash status line moved their three rules from `item-form.module.css` to a small `marks.module.css`: the trip page's client code imported the whole item form class map for those two classes. The trip page now measures 150,907 B, 93 B under its budget; deadlines 145,805 B, inbox 147,196 B.

### Trip page +100 B for the Added row scroll (WP-74, Dec 5)

WP-74 (#159) scrolls the "Added" row into view after an add. On a phone the day panel starts far down the trip page, and audit finding 6 measured the Added row 1,165 px below the top of the screen, so the person could not see what they had just added. Main measured 150,972 B against the 151,000 B budget, 28 B of headroom. With the scroll, the trip page measures 151,026 B (`npx next build`, then `npm run perf:bundle`).

The scroll was trimmed before asking for more. It is a ref callback on the marker rather than `useRef` and `useEffect`, so the marker's module no longer imports React. It scrolls the marker itself rather than looking up its row, and it exports nothing extra. The leanest scroll measured, with no wait for the next frame and no reduced motion check, is +42 B (151,014 B), still over. The shipped version is +54 B because both of those are required: Next scrolls the page segment into view in the same commit, so the marker waits a frame to scroll after it, and reduced motion gets an instant jump. Sharing one scroll helper with `phone-overview` cost +74 B, more than the duplicate it removed, because gzip already shares the repeated text inside the chunk.

The trip page budget goes from 151,000 B to 151,100 B, and no other route changes. That leaves 74 B of headroom. The next change that adds client code to the trip page has to remove some first, or re-measure and argue for a raise here.

### Got it on every tip and sleep warning, inside the budget (WP-60, Dec 5)

WP-60 adds "Got it" with "Hidden. Undo" to every travel tip and Where you'll sleep line. As first built, the trip page measured 151,580 B, 480 B over. Two removals paid for it without touching the budget. `startOf` (the first eight words used in button names) moved out of the Deadlines page's `check-controls.tsx` into its own `start-of.ts`: the trip page imported that client module for this one function and so shipped the Deadlines page's Show again component (-366 B). And Hide tips like this now goes through the same server action as Got it (`flagAction`), so the trip page carries one server action reference instead of two and the tip buttons lost their own result handling (-131 B). The trip page measures 151,080 B (`npx next build`, then `npm run perf:bundle`), 20 B under its 151,100 B budget; Deadlines measures 146,048 B. No number in `perf/budgets.json` changed. After review, "I have somewhere" reaching the sleep panel was done on the server only (`loadSleepPlan`), and the 320 px button wrap is CSS; with main merged the trip page measures 151,079 B and Deadlines 146,048 B.

## Lighthouse

`lighthouserc.json` (mobile) and `perf/lighthouserc.desktop.json` (desktop preset), five runs each on the December trip page, deadlines and inbox, signed in as the demo traveller: `perf/prepare-db.ts` writes a session row for the demo user into the throwaway database and the cookie is sent as a request header. The server is the built app started by `perf/serve.ts` on 127.0.0.1 in production mode with the production environment checks on (a placeholder https `APP_URL`, throwaway keys, `TRUST_PROXY=0`); the dev sign in route is not used, because production mode forbids it. `perf/summary.ts` fails the job if any run was redirected away from the page it asked for (a dropped cookie would otherwise measure the sign in page).

Measured on the first CI run with Lighthouse 12.6.1 (`@lhci/cli` 0.15.1, three runs per page). The job now runs `@lhci/cli` 0.16.1, which bundles Lighthouse 13.6.0, to match the Chrome 157 on the runner (the older Lighthouse intermittently failed with `NO_NAVSTART`); if the medians move under the new version, the budgets are re-baselined with the 2 times the median rule. Per page medians on 12.6.1, then the budget:

| Assertion | Mobile CI medians | Mobile budget | Desktop CI medians | Desktop budget |
|---|---|---|---|---|
| Performance score (median run) | 97 to 99 (one outlier run scored 84) | at least 0.9 | 100 | at least 0.95 |
| Largest contentful paint | 1832 to 2343 ms | at most 3000 ms (28 percent over the slowest median, above the slowest single run at 2377 ms) | 577 to 649 ms | at most 1000 ms (54 percent over the slowest run) |
| Cumulative layout shift | 0 | at most 0.1 | 0 | at most 0.1 |
| Total blocking time | 68 to 120 ms (one outlier run at 615 ms) | at most 300 ms | 0 to 39 ms | at most 100 ms |

Layout shift is 0 everywhere, so 0.1 is the Core Web Vitals "good" threshold, not a margin over a measurement; any real shift is visible against 0. Runs were raised from 3 to 5 and every assertion uses the median, so one noisy run on a shared runner does not fail the job. After the next CI run, re-check these medians and tighten if the margins stay large.

Installability is not a Lighthouse assertion: Lighthouse 12.6.1 (the version measured above) has no `installable-manifest` audit, so an assertion on it can never pass. Instead `perf/manifest.perf.test.ts` fetches `/manifest.webmanifest` from the built app, requires a name, short name, start URL, a standalone, fullscreen or minimal-ui display and at least one icon, and requires every icon it names to be served with the right content type. Icon sizes (192 and 512 PNG) belong to WP-15, which should extend that test.

## Proving a budget can fail

Each budget was shown to fail on a deliberately slowed function, locally, not committed:

- An 80 ms busy wait at the top of `projectTrip` failed both `projectTrip` budgets (80.1 and 80.3 ms against 0.04 and 0.15), `get_trip` in memory (116 ms against 100) and over HTTP after a rebuild (121 ms against 110).
- A 5 ms busy wait in `runChecks` failed `runChecks` on the packed trip (7.6 ms against 6); it stayed inside the december budget of 28 ms, as it should.
- A client side import of `city-timezones` failed first load JavaScript on every trip route.
- `buildTripGrid`, `buildDays` and `planCalendarImport` use the same harness and the same check, so a slowdown over 2 times their measurement fails them identically.
