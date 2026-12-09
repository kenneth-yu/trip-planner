# Architecture

This file explains intent. The code carries no comments (see `docs/ENGINEERING.md`); when you need to know why something is the way it is, it should be here or in a test name.

## Goals this architecture serves

1. **The app is the single source of truth for the trip.** Google Calendar, Gmail and AI assistants feed it or copy it. They never hold the master copy.
2. **Anyone can put details in, nothing goes in unreviewed.** People type into quick add. Calendars, files and AI assistants (Claude, ChatGPT) send proposals to a review inbox. A person approves.
3. **Each person sees only what they may see, everywhere.** One function decides visibility, and every screen, API, feed, calendar mirror and assistant goes through it.
4. **Times are honest.** Every instant is stored in UTC with the zone of the place it happens. Display is always local to that place.
5. **Every rule is testable without a browser, a network or a database server.**

## System context

```mermaid
flowchart LR
  subgraph People
    K[Kenny<br/>owner]
    J[Jacob<br/>editor]
    V[Family<br/>viewer or view link]
  end
  subgraph Assistants
    C[Claude]
    G[ChatGPT]
  end
  subgraph App[Seecha]
    UI[Web app / PWA]
    MCP[MCP endpoint<br/>/api/mcp]
    INBOX[(Review inbox)]
    TRIP[(Trip: items, travelers,<br/>deadlines)]
  end
  GC[Google Calendar<br/>one calendar per member]
  GM[Gmail]

  K & J -->|quick add, approve| UI
  V -->|read| UI
  GM -. read by .-> C
  C & G -->|propose items<br/>read trip| MCP
  MCP --> INBOX
  UI -->|approve / merge / discard| INBOX
  INBOX -->|on approval only| TRIP
  UI -->|quick add| TRIP
  TRIP -->|one way mirror| GC
```

What changed from how the trip was planned before: Jacob's Claude used to read Gmail and write Google Calendar events directly. Now it writes to the app through MCP. Those proposals wait in the inbox, and Google Calendar becomes a read only copy that the app keeps up to date.

## Layers

```mermaid
flowchart TB
  subgraph Web[src/app: Next.js pages, server actions, route handlers]
    P[Pages]
    A[Server actions]
    R[Routes: /api/mcp, /api/google/*]
  end
  subgraph Adapters[src/server: adapters]
    WEB[web.ts / app-context.ts<br/>session to Requester]
    MCPS[mcp/server.ts<br/>tools to services]
    GAPI[google/calendar-api.ts<br/>REST client + fake]
    OAUTH[google/oauth.ts]
  end
  subgraph Services[src/server/services: use cases]
    TS[trip-service]
    IS[inbox-service]
    MS[mirror-service]
    AS[assistant-service]
  end
  subgraph Persistence[src/server/repo + db]
    REPO[trip-repo]
    DB[(Postgres or PGlite<br/>Drizzle schema + migrations)]
  end
  subgraph Domain[src/domain: pure, no I/O]
    VIS[visibility/project<br/>THE permission function]
    TIME[time: places, format,<br/>flight cards, days]
    IMP[import: patterns, calendar mapping,<br/>matching, quick add schema]
    CHK[checks]
    DL[deadlines]
    MIR[mirror: desired events + diff]
  end

  P & A --> WEB --> Services
  R --> MCPS --> Services
  R --> OAUTH
  Services --> REPO --> DB
  Services --> Domain
  MS --> GAPI
```

Dependency rule: arrows point inward. `src/domain` imports nothing from `src/server` or `src/app`, and does no I/O. Inside the domain, time rules are pure and sit below import: `src/domain/time` never imports the import layer (`src/domain/import`, `src/server/import`, `src/server/import-trip`), while import uses time freely. Services get everything external (database, clock, id generator, Google client, the change hook) through `ServiceContext`, so tests pass a fresh embedded database, a fixed clock and a fake Google.

| Layer | Tested with | Why it is shaped this way |
|---|---|---|
| Domain | Plain unit tests against the fixture trip | The hard rules (time zones, visibility, matching) must be correct before any UI sits on them |
| Services | Integration tests on in-memory PGlite (real Postgres SQL) | Transactions, constraints and races are real; no database server needed |
| MCP | The official MCP client over an in-memory transport | Proves the assistant experience, not just the functions |
| Routes and pages | Running the app and calling `/api/mcp` over HTTP | Thin glue only |

## The permission boundary

```mermaid
flowchart LR
  REQ[Requester<br/>member user id or view link<br/>no role field] --> PROJ
  AGG[(TripAggregate<br/>everything stored)] --> PROJ{{projectTrip}}
  PROJ --> VIEW[TripView<br/>only what this requester may see]
  VIEW --> DAYS[Day view]
  VIEW --> DLS[Deadlines]
  VIEW --> CHECKS[Checks]
  VIEW --> MIRROR[Google mirror events]
  VIEW --> MCPOUT[Assistant get_trip]
  VIEW --> MATCH[Import matching]
  VIEW --> HOME[Your trips list]
```

- Roles are always read from the stored membership. The requester never carries a role, so a caller cannot claim one.
- Hidden items are absent from the view, not flagged. Items shown as busy become `BusyBlock`s with a start and an end and nothing else: no id, no title.
- Sensitive fields are absent unless the role is owner or editor. The Google mirror also leaves them out by default, because a Google calendar can be shared beyond the app's control.
- Confirmation codes and booking references go further (WP-69): an owner or editor receives only the codes that are theirs. `codeHolders` decides it per `ItemPrivate` row: a row for one traveler belongs to the member linked to that traveler; a shared row (`travelerId` null) belongs to the members who are travelers on the item, or on the trip when the item is tagged to no one; a traveler with no account (or a shared row whose booking has no member on it) belongs to `addedBy`, the member who saved the code, and passes to the trip owner when that member leaves or deletes their account (the services rewrite `item_private.added_by`, and the projection treats a non-member the same way). A member's own codes are deleted when they leave or delete their account (`privateAfterLeaving`, applied by `dropOwnCodes`). A row for a traveler who is no longer on the item keeps its codes, for that traveler alone. A row whose code you cannot see loses its codes and its private notes (imported free text often repeats the code); if nothing else is left the row is removed, so the client never learns a code exists. `addedBy` itself is never sent.
- Saving never wipes a code the saver cannot see. `updateItem` runs `keepHiddenCodes`: any code a client sends for a hidden row is dropped, and each hidden row's codes and notes are folded into that traveler's one row (`mergeKeptCodes`). Making an item not booked drops only what the saver can see and keeps the rest. The inbox does the same with `importedCodeHidden`, where the importer also sees every code. The edit form gets `keptCodes` (a separate read, not part of the projection) and shows "{name}'s code is kept. Only {name} can see it." in place of the field. Undo refuses a change that would alter a code the person cannot see, and never restores a code that is not stored now unless the person undoing holds it (`restorableCodes`); `dropOwnCodes` strips a leaver's codes from activity snapshots and inbox records in the same transaction, and the activity line only says "booking details" changed when something the reader can see changed.
- Checks, deadlines, the mirror, assistant reads, import matching and the Your trips list all take a `TripView`, so they cannot see more than the person they act for.
- Your trips is the first caller to give `projectTrip` a partial aggregate. `tripOutlinesForUser` builds an outline per trip with only the requester's own membership and only the item columns that visibility and dates need (no titles, places, notes or details). It has no travelers, private rows, deadlines or share link. That is safe because `projectTrip` reads only the requester's membership to set permissions (other members and travelers are read only to decide who owns a private row's code, and the outline has no private rows; travelers also give `viewerTravelerId`, which is null in an outline and unused by the list), and the list reads only booked items' start and end from the view. If `projectTrip` ever reads other members, travelers or item content, the outline would quietly give different answers, so such a change must update `tripOutlinesForUser` too.
- The personal view (WP-68) is a pure step after `projectTrip`: `personalView` in `src/domain/people/personal.ts` splits a `TripView` into yours (items you are on plus the group's) and others' (everything else you can see), using presence ranges derived from tagged flights. The trip page feeds yours to the existing builders and turns others' into lines; `loadAttention` and the nav counts run checks and deadlines on yours (on the item's travelers' view for an item page), and fix, dismiss and restore accept an anchor from any traveler's view. It never widens what `projectTrip` sends, so a hidden item can never become a line, a name or a range. One check reads others' items too: "City change with no transport" counts a booked, confirmed move between the two cities that is only for others (`notYours`, WP-101), because it asks whether the move is booked at all, not whether you are on it. That check and the gap between two cities ask the same question through one function, `moveBetweenStays` in `src/domain/checks/move-between.ts` (WP-116), and differ only in the window they pass. The trip grid's stay-to-stay "No way to X booked" bubbles read the same rule (WP-126): `openChanges` in the same file walks consecutive stays through `openLeg`, and both `cityChangeNoTransport` and the grid's `missingTransfers` (`stayChangeGaps` in `src/domain/timeline/trip-grid.ts`) call it on the same view, `notYours` included, so a bubble shows exactly when the line does. `openLeg` returns the leg's two cities, `via` (your one-way move out, for the way back, WP-120), `toward` (the onward move into the second stay's city from a third city, WP-125) and `by` (the onward departure when it is before the next check-in); the check's key adds `via` or `toward` to the two stays, so a leg that changed is a new finding and an unchanged one keeps its answer.
- Checks run on a `PersonalTripView` (WP-72), never a bare `TripView`: `personalView`, `itemPerspective` and `viewFor` return one, carrying `notYours` and a `perspective` (`travelerIds`, `own`), so `allFindings`, `loadChecks` and `visibleFindings` cannot be called without deciding whose view it is. Only your own perspective offers "I'm staying here". `perspectives` yields your own view first, then each other traveler's, and `findAnchored` stops at the first one holding the anchor. `wholeTripView` is the explicit no-one's view (no personal offers) used by MCP `get_trip`. `changeItem` also takes a patch callback, run inside the item lock on the locked item, for read-modify-write fixes such as joining a stay.

## Getting data in: one pipeline, many sources

```mermaid
flowchart LR
  QA[Quick add form] -->|ItemInput schema| QP[inputToProposal]
  AI1[Assistant add_items] -->|ItemInput schema| QP
  GCAL[Google Calendar import] --> MAP[mapCalendarEvent]
  ICS[.ics file] --> MAP
  AI2[Assistant import_calendar_events] --> MAP
  EML[Pasted email or .eml] -->|readEml on the server| EIN[EmailInput]
  EIN --> JSONLD[parseReservations<br/>schema.org JSON LD]
  EIN -->|none found| TXT[extractFromText<br/>labelled patterns]
  QP --> PROP[ProposedItem]
  MAP --> PROP
  JSONLD --> PROP
  TXT --> PROP
  PROP --> CONS[consolidate<br/>merge duplicates inside the import]
  CONS --> MATCH[matchAgainst<br/>existing visible items]
  MATCH --> INBOX[(Inbox entries)]
  QA -. typed by a person .-> ITEM[(Item)]
  INBOX -->|person approves| ITEM
```

- A person typing into quick add is trusted and goes straight in. Everything else goes to the inbox.
- One fact, one place in the checks: a finding may carry `coveredBy`, the key of a finding that says the same thing better. `allFindings` drops it while the covering finding is open (not dismissed), and `runChecks` then drops dismissed ones. A stay that outlasts its city covers the overlap for the same nights; two stays that look like one booking (`sameBookingSignal`, shared with import matching in `matching.ts`) replace the overlap line for that pair outright. Its property half, `sameProperty` (same street, or same normalised name), lives in the leaf module `src/domain/places/property.ts` with `streetOf` and `normalizeName`, so `time/` never imports `import/`. It also decides when two stays that meet on one day are back-to-back bookings at one hotel: `sameHotelHandovers` in `src/domain/time/days.ts` (WP-121) is read by `noBaseWindows` (no window between them), `sameRoomTips` (the tip) and `buildDays` (one "Staying on at" row), so the three cannot disagree. `handoverScope` says whose travellers must match: the perspective's travellers, the exact sets in the whole-trip view, and never for view link visitors. A gap between two cities (`no_base_gap` across two stays in different cities) is held under the city change for that pair while the change is open; dismissing either hides only itself, and a move inside the gap is the only thing that drops it (WP-99). `liveFindings` gives the live findings (gated on `canSeeDeadlines`, expired ones removed) before covers and dismissals; `allFindings` applies the covers on top of it, and `runChecks` the dismissals. The services load dismissals before computing findings so the dismissed list, dismiss, restore and fixes all see the same set.
- Calendar `eventType` is read by `mapCalendarEvent` to place a Gmail stay's check-out and to rank which dates to trust, then `planCalendarImport` drops it before the raw event is sealed. Only the outcome is kept: the dates on the proposal and, on a difference, the index of the preferred option.
- Travel smarts live in `src/domain/smarts`. `smartChecks` (wrong time of day, risky connection) run inside `runChecks` as one more entry in `CHECKS`, so they are dismissed, anchored and listed like every other check; a finding may carry a `why` and a `fix` (new start and end). `smartTips` (leave by, sleep window, bag storage, back-to-back bookings at one hotel) never enter `runChecks`: `loadTipsForPage` (`smarts-service`) returns them to editors, and to a viewer only the kinds in `VIEWER_TIP_KINDS` (`same_room`, in `kinds.ts`) and only in their own traveller's perspective (`tipsFor` filters `smartTips` by `tipKindsFor`, both in `tips.ts`, and runs before any preference read), filtered by the person's switch and kinds (`users.tips_on`, `tip_kinds_off`, `tips_intro_seen`, read and written by `preference-service`). `applySmartFix` recomputes the finding by its anchor and applies the fix through `updateItem`, so permissions and activity are the normal ones. `arrangeRows` picks at most one line per day row (checks first, the rest as "Also:"), and `SmartRow` renders it under the row on the day list and the item page. `sleepWindow` is a pure function of a flight's two zoned times and the home zone (7 hours or more, 5 or more zones, between the meal services, 8:00pm to 6:00am destination time), and `stayAwake` is its counterpart for such a flight with no window that is mostly in the destination's daytime, with its own `awake|` key so its Got it is separate; `sleepTips` gives the window, else stay awake, both as the `sleep` kind; `kinds.ts` holds the one list of tip kinds, the ones Account lists, and their labels, and the flash messages after Hide tips like this carry their Account link as data (`FLASH_MESSAGE`). Shared leave and arrival timings are in `src/domain/timeline/travel-times.ts`, used by both the sleep plan and the tips. Hours with no place to be (`src/domain/checks/no-base.ts`) use the same timings: `noBaseWindows` turns each traveler's stays and padded travel into spans, merges them, and returns the gaps of 2 hours or more; `noBaseGap` raises the 3 hour ones as checks, and `bagTips` keeps to the 2 to 3 hour band, so the tip and the check never say the same thing.
- Personal dismissals (WP-60): tips and sleep warnings are advice to one person, so "Got it" writes a `flag_dismissals` row for that person only. `flag-store.ts` holds `flagAnchor` and the person's hidden set; `loadTipsForPage` and `loadSleepPlan` (`flag-service.ts`) leave hidden flags out (`sleepPlan` takes a `hidden` predicate, so a hidden hint frees its slot and "and N more" stays right). `dismissFlag` accepts only an anchor of a flag computed now for the requester across their perspectives (`tipsForPerson`, `sleepFlags`); `restoreFlag` deletes only the requester's own row; `listHiddenFlags` feeds the Hidden group on Deadlines. One server action, `flagAction`, carries Got it, Undo, Show again and Hide tips like this, and spends `flagChange`; Hide tips like this goes through `hideTipKindAccountWide`, which refuses a kind outside `tipKindsFor(view.permissions)`, so a viewer can turn off only `same_room`; it writes the requester's account-wide `users.tip_kinds_off`, never a per-trip setting. The client side is one hook, `useFlag` (`flag-dismiss.tsx`), used by `SmartLine` and `WhyHint`. Every kind's dismiss words live in `src/domain/attention/dismiss.ts`; the check action builders read their labels from it, and a test walks every kind.
- The quick add form is `/trips/[id]/add`: the page renders `ItemForm` (client), which posts to the `addItem` server action; `parseItemForm` (domain) turns the fields into `ItemInput`, and `quickAddItem` (service) checks permissions and writes. The form's idempotency key makes a repeated submit return the same item. On blur, the member only `placeHint` action resolves a place through `resolvePlace` and `placeContextFor` so the form can say whose time a field is in.
- The trip's "Bring in bookings" page is `/trips/[id]/import`. Its paste box and its one file picker post to the route `/trips/[id]/import/email`; its calendar link posts to `/trips/[id]/import/ics`. Both routes share `readCapped`, `readForm`, `sameSite` and `redirectTo` from `src/app/trips/[tripId]/import/request.ts`. The email route checks the trip id, same site and session, caps the body while it streams (2 MB plus 64 KB for the form) and the field itself (2 MB, in UTF-8 bytes for a paste), then calls `importEmailText` or `importEmailFile` (`src/server/import/email-import.ts`). These check the editor, refuse a body over 2 MB, then hand a calendar file (it starts with `BEGIN:VCALENDAR`, or is named `.ics` or `text/calendar`) to `importIcsText` with the page's dates; anything else spends the per person `emailImport` rule (refusing to run without it), goes through `readEml` when it is a file or a paste that starts with mail headers, and ends in `importEmail` (`inbox-service.ts`), which writes a batch only when `planEmailImport` found something. A missing `receivedAt` becomes the time of the import. Problems go back to the page as fixed codes (`import/email/problems.ts`, plus the .ics codes for calendar files); success goes to the inbox with counts only.
- The .ics route `/trips/[id]/import/ics` checks the request is same site, reads the file (2 MB cap) or the pasted link, and calls `importIcsText` or `importIcsUrl` in `src/server/import/ics-import.ts`. `parseIcs` (`src/domain/import/ics.ts`, the only file allowed to import `ical.js`, enforced by lint) turns the text into `CalendarEvent`s: a named zone becomes local time with its offset, UTC keeps its Z, a floating time stays floating, an unknown zone is skipped and counted, never guessed; cancelled events and changed copies of repeating events are skipped and counted. A link goes through `fetchCalendar` (`src/server/import/fetch-guard.ts`): https only, the name resolved once, every address required to be public, the connection made to the checked address, each redirect checked again (max 3), 10 seconds, 2 MB, no cookies; it refuses to run without its rate limit rule and never stores or logs the link. Both paths end in `importCalendarEvents`, so the result is inbox entries and nothing else.
- Emails are read in `src/domain/import/email/` (pure, server only: `src/lint/client-bundle.test.ts` fails if a client component reaches it). `types.ts` holds the contract: `EmailInput` (`html`, `text`, `receivedAt` as a UTC instant or null), `EmailParseResult` (proposals, sentences it could not read, and a count of cancelled reservations, so an email that cancels a booking never falls through to the text fallback) and the 2 MB `MAX_EMAIL_BYTES`. `parseReservations` (`reservations.ts`) reads schema.org JSON LD reservations; `extractFromText` (`text.ts`) is the fallback for emails with none; both take the calendar import's `MapContext`. `planEmailImport` (`plan.ts`) builds that context from the trip's visible items, prefers structured data, and ends in `planProposals`, so an email becomes inbox entries and nothing else. A `.eml` upload is turned into an `EmailInput` by `readEml` (`src/server/import/eml.ts`, the only file allowed to import `postal-mime`, enforced by lint), with a size cap and part, nesting and header limits, and fails with a fixed `EmlError` that holds no email text. The email itself is never stored: each entry's sealed `raw` is the proposal extracted from it (the text fallback also seals a few short sentences it could not read, with no link or address), and a cancelled reservation makes no proposal.
- Zones come from airports and cities, never from the source's claimed zone. Gmail events often carry the calendar owner's zone; the fixture's CX562 claims New York.
- When a zone cannot be known, the proposal carries a `problem`, is marked needs review, and is never added in bulk.
- Two kinds of disagreement are kept apart:
  - `differences`: records inside one import disagree (CX562 at 8:50am vs 9:00am). A person must pick before adding.
  - `match.differences`: the import disagrees with an item already on the trip. A person must pick per field to merge.
- Per traveler fields (seat, confirmation code) never conflict. They become one private row per traveler, which is the NH147 case.
- A traveler is removed only when no item lists them or gives them a seat. `saveItem` holds every traveler an item names with `FOR SHARE`, and `removeTraveler` locks the traveler row `FOR UPDATE` and re-reads all items, so an edit and a removal at the same time can never leave an item pointing at a missing traveler (the edit is refused with `UnknownTraveler`). The removal check reads every item, hidden ones included; only the visible items leave the service.

## State charts

Every state chart is generated from the transition tables in `src/domain/state/*.machine.ts`, and written to [STATECHARTS.md](STATECHARTS.md) by `npm run docs:statecharts`. CI fails when that file is stale. Where a machine is enforced (table below), services get the next state only from `transition`, which throws `InvalidTransition` for an event the state does not allow.

| Machine | Status | Where it is enforced |
|---|---|---|
| `assistant-token` | Enforced | `assistant-service.ts`: revoking works only from Active, a second revoke throws `InvalidTransition` (the Disconnect action treats it as already disconnected), a revoked token never resolves |
| `calendar-mirror` | Enforced | `mirror-service.ts`: the state is derived from the row (`enabled`, `lastError`, `lastSyncedAt`) and every change goes through `transition`. `TornDown` is never read back, because a member who left is stored as `enabled = false`, which reads as Off. `Connecting` is only seen between enabling and the first sync |
| `inbox-entry` | Specification | `inbox-service.ts` claims an entry with one conditional `UPDATE ... WHERE state = 'pending'`, which has the same effect for Pending. Wired to the machine in WP-14 |
| `item-visibility` | Specification | `projectTrip` reads `visibility`, `visibleToUserIds` and `showAsBusy`. Editing them goes through the machine in WP-10 |
| `session` | Specification, checked | `adapter.ts` `lookupSession` derives the state from the stored row; `session-machine.test.ts` walks the machine against real rows |
| `invite` | Specification | Invites are not built yet (WP-09) |
| `view-link` | Specification | The view link is not built yet (WP-16) |
| `gmail-sync` | Enforced | `gmail-sync-service.ts` and `pauseGmailSync`: the connection's `state` (ok or reconnect) and its trip rows give Off, On and Paused; connect, a refused refresh and disconnect go through `transition` |
| `gmail-sync-event` | Enforced | `reconcile` in `services/gmail-sync.ts` takes each event's next state from `transition`, reading what became of its inbox entry (added, merged, kept, discarded) and whether its item is still there on the next sync. `settle` maps what one sync wrote to the next state, and `persist` writes it with a conditional update on the version and state it read, so a concurrent check loses with `SyncRaced` instead of writing twice. The sync first marks its trip row in the same transaction, so a role change or removal that deletes the row makes the sync write nothing |

- Inbox entry: the second of two concurrent decisions finds nothing to claim and fails. "Add all without conflicts" applies Add only to entries with no match, no differences and no problems.
- Item visibility: the chart is the creator's setting, `visibility` (everyone, only me, specific people) plus `showAsBusy`. A hidden item is a Busy block for people who cannot see it when `showAsBusy` is on, and absent for them when it is off. Only the creator can change it, and that includes the owner, who cannot see or edit an item someone else hid from them.
- Google Calendar mirror: sync is a diff. `buildMirrorEvents(view)` gives the events the calendar should hold, and `planMirrorSync` compares them with `mirror_events`, the event map of what was last pushed and its hash. The result is the minimal set of creates, updates and deletes. If someone deletes an event in Google, it is recreated on the next change: Google is a copy, the app is the source.
- Session: Auth.js with database sessions. The cookie holds 32 random bytes and is issued for 400 days (the browser maximum); `auth_sessions` stores only the SHA-256 hash and the expiry, and that row is authoritative. The stored expiry rolls to 30 days from now at most once a day when a session is used more than a day into its window, so an active traveler stays signed in and an unused session ends 30 days after its last use. Sign out deletes the row and the cookie. There is no absolute lifetime yet (sign out everywhere is planned with WP-08).
- Deep links through sign in: a signed out request is sent to `/sign-in?next=<path>`. The path comes from the `x-request-path` request header, which `src/proxy.ts` sets from the real URL (path and query) on every request, replacing any value the client sent; `requireUser` still passes it through `safeNextPath`. Without the header `loadTripPage` falls back to `/trips/<id>`.

## Sequences

### Jacob's Claude adds a booking from Gmail

```mermaid
sequenceDiagram
  actor Jacob
  participant Claude
  participant Gmail
  participant MCP as /api/mcp/{token}
  participant Inbox as inbox-service
  actor Kenny
  participant Trip as trip items
  participant Mirror as mirror-service
  participant GCal as Google Calendar

  Jacob->>Claude: "Add my Tim Ho Wan booking to the trip"
  Claude->>Gmail: search confirmation email
  Claude->>MCP: get_trip(trip_id)
  MCP-->>Claude: itinerary in local times (Jacob's view)
  Claude->>MCP: add_items([{type: plan, city: Hong Kong, startLocal: 2026-12-11T11:00}])
  MCP->>Inbox: importProposals (zone from city, match against trip)
  MCP-->>Claude: "Sent 1 item to the review inbox."
  Kenny->>Inbox: Add
  Inbox->>Trip: save item, log activity
  Trip-->>Mirror: onTripChanged (after response)
  Mirror->>GCal: insert event (11:00 Asia/Hong_Kong, no reminders)
```

### Connecting Google Calendar

```mermaid
sequenceDiagram
  actor Kenny
  participant App
  participant Google as Google OAuth
  participant GCal as Google Calendar API
  Kenny->>App: Mirror to Google Calendar
  App->>Google: authorize (scope calendar.app.created, signed state)
  Google-->>App: code
  App->>Google: exchange code (refresh token)
  App->>App: encrypt refresh token (AES-256-GCM), store
  App->>GCal: create "Asia, December 2026 (Seecha)" calendar
  App->>GCal: insert one event per visible item
```

The scope `calendar.app.created` lets the app manage only calendars it created. It cannot read or change anything else in the person's Google Calendar.

### Keeping a trip in sync with Gmail bookings (WP-51)

```mermaid
sequenceDiagram
  actor Kenny
  participant App
  participant Google as Google OAuth
  participant GCal as Google Calendar API
  Kenny->>App: Keep in sync with Gmail
  App->>Google: authorize (calendar.readonly, offline, no identity scopes, signed state, mode sync)
  Google-->>App: code
  App->>Google: exchange code (refresh token; access token dropped)
  App->>App: seal refresh token, store, turn on for this trip
  Kenny->>App: open the trip (or Check now, or the daily cron)
  App->>GCal: events.list primary, fromGmail, trip dates +-2 days, fields mask
  GCal-->>App: bookings (id, status, updated, summary, times, place)
  App->>App: reconcile by HMAC of id and updated time
  App->>App: new, changed and cancelled bookings to the review inbox
```

The Gmail read uses a separate grant from the mirror (`calendar.readonly`), asked for only when a person turns sync on. The sync on open is registered by the trip layout before any await and runs after the response (`after()` in `syncGmailAfterOpen`). A layout is reused across soft navigations, so it runs when the trip layout renders (a hard load, entering the trip, or a revalidation after an action), not on every page. It is throttled to once in 15 minutes per person and trip by a conditional update on `last_checked_at`, so two tabs never read twice. The daily cron (`/api/cron/daily`, `vercel.json`) reads every on pair, oldest full read first, within 200 pairs and 50 seconds; each pair's token refresh and reads get only the time left (an `AbortSignal`), and the refresh has its own 10 second limit. When Google cannot be reached on open the next try is 3 minutes later; more than 500 events keeps the full 15 minute wait.

Layers: the deciding code is a service (`src/server/services/gmail-sync.ts`), the row helpers that other services share (`deleteTripSync`, `deleteUserGmailRows`, `markConnectionPaused`, `takeUnusedConnection`) are in `src/server/repo/gmail-sync-repo.ts`, and Google is reached only through `ctx.gmail` (`GmailGoogle` from `calendar-api.ts`), the same seam the mirror uses. Nothing in `src/server/google/` imports a Gmail sync service. Who sees Gmail entries has one point of truth, `src/server/services/import-privacy.ts`: `importsShownTo` (the SQL filter for lists and counts), `importShownTo` (one entry or batch: open, decide, decided), `batchesHiddenFrom` (activity lines) and `forgetPersonalImports` (leaving a trip, deleting an account, through the repo helpers `deleteTripGmailEntries` and `deleteGmailBatches`). `leaveTripSync` in `gmail-sync.ts` pairs it with `deleteTripSync` for every path that takes a person off a trip. `placeContextFor` takes an optional `AbortSignal`, so a sync's address lookups share its time budget.

## Screens and layout

Phone first, one question per screen. From 1000px wide, the trip page combines three answers side by side.

```mermaid
flowchart TB
  subgraph Desktop["Trip page, 1000px and wider"]
    direction TB
    H["Trip name, route, dates, countdown"]
    T["Trip grid: one column per day, at most three plans per cell<br/>click a day to choose it"]
    subgraph Cols[" "]
      direction LR
      A["Left: new items to look over,<br/>decide soon, top three to look at,<br/>See N more"]
      D["Right: the chosen day in detail<br/>(Show every day on request)"]
    end
    H --> T --> Cols
  end
  subgraph Phone["Phone"]
    direction TB
    Q1["Alerts: new items, decide soon"] --> Q2["Up next: the next three things"] --> Q3["Day strip: one chip per day,<br/>city bar, plan dot, red dot"] --> Q4["The chosen day in its own panel"]
  end
```

- `buildTripGrid(view)` in `src/domain/timeline` builds the grid from a `TripView`, so it obeys the same visibility rules as everything else. Hidden items show only as Busy.
- Every column header and block links to that day.
- Trip grid: every night from the sleep plan's first night on is exactly one of a stay block, "On the plane" or "Need a bed" (WP-98). During a trip the plan starts at today, so past nights need no decision and stay blank, past plane nights included; before the trip it starts at the first night. A night covered only by stays in "Not sure yet" draws as a not-sure block of its own (`unsure` on the span): the stay's city and that city's colour, a dashed outline and "not sure yet" in its text, title and accessible name, linking to the stay. It is a normal state, not a fallback, and raises no "can't tell which city" finding. `sleepRow` then checks the rest while it builds the row: a night a confirmed stay you can see covers but no block drew is drawn anyway with WP-96's no-city block, under the stay's name, and counted in `fallbackNights`. No known shape reaches it, so `fallbackNights` is 0 on every normal trip. Pages build the grid through `tripGrid` (`src/server/trip-grid.ts`, enforced by `no-restricted-imports` in `src/app`), which logs the fixed event `grid_invariant_fallback` with nothing else (no trip, item, user or count) when it is above 0, so any log line is a real break. The rule itself is the property test `nights-accounted.property.test.ts` over generated trips (address-only stays, unknown cities, city-states, overlapping and adjacent stays, not-sure stays, flights over midnight) for every viewer, with `night-invariants.ts` as the checker: it requires `fallbackNights` to be 0, builds the share link's screens the way `/v/[token]` does, and takes hidden items from the independent oracle (`oracleFor`), not from the projection. `e2e/98-trip-invariants.spec.ts` checks the same at 1440 px. The page starts the plan at today in the viewer's zone, which the spec does not control, so the spec lets a night be blank only before today where the date is furthest ahead (UTC+14); every night from there on must hold a block or a mark whatever the viewer's zone and whenever it runs.
- Trip grid missing transfers (WP-126): `missingTransfers` is the stay-to-stay gaps from `openChanges` (the city change check's rule, see the personal view above) plus `edgeGaps`, a time-ordered walk of your confirmed moves before the first stay's check-in and from your first move out of the last stay's city (or its check-out) on. No move between those two points feeds the walk, so the grid and the check can never disagree about a pair of stays. The one place the walk reads past the first check-in is its last step into the first stay (WP-127): it asks `reachesFirstStay` in `move-between.ts`, which runs `moveBetweenStays`'s rule (`staysOf` and `connected`) with the walk's city as the from city and a window from the start of the walk's last move to the first stay's check-out, so a move into the first stay's city after check-in counts by the same rule as between two stays. The walk's first step out of the last stay mirrors it (WP-133): `leavesLastStay` runs the same `staysOf` and `connected` from the last stay's city to the city the next confirmed move leaves from, over a window from the last stay's check-in to that move's departure, so your own Not sure yet move and a booked move only for others count there too, and on that step a move drawn on the grid is never next to a bubble saying it is missing. Only the step that starts at the last stay asks it (`movesOut` matches the step's `since` to the last stay by id); later closing steps still read your confirmed moves only. The walk sorts a move before a stay that starts at the same minute. `travelOn` merges gaps to one city on one day into one bubble. Each stay-to-stay gap carries its change's identity (WP-129, `changeId` in `move-between.ts`: the two stays' ids plus the id of the leg's `via` or `toward` move, the same items the check's key names), and `travelOn` puts the identities of the gaps it merges on the bubble (`changes`). `cityChangeNoTransport` puts the same identity on its finding (`leg.change`), so `gridChecks` links a stay-to-stay bubble to the line with an identity it carries, the first one still open, and hides it only when every such line is dismissed. The ids are of items in the view the grid was built from, so they are never hidden from the viewer, and view links drop the bubbles as before. Bubbles before the first stay and after the last carry no identity and have no line; `gridChecks` still links them to a line by city and day, as before WP-129.
- On a phone the page opens on what is next (PRODUCT.md, Now screen): alerts, then `upNext`, then the day strip (`dayStrip`), then one day. The strip replaces the grid on phones and is about 70px tall. Each chip shows the date, a bar in the color of the city you sleep in, a dot when something is planned and a red dot when something needs a look.
- Every day sits in its own soft panel with a sticky date, so days never run together.
- Each fact appears once on a screen. The grid is the overview, the chosen day is the detail, and the left column lists only what needs a decision soon plus the three most important things to check (`byImportance`). Everything else is one click away on the Deadlines tab.
- The chosen day lives in the URL (`?day=2026-12-05`, or `?day=all` for every day), so it survives a reload and can be shared. Without one, the page opens on today during the trip and on the first day before it or after it (`pickDay`).
- The day strip keeps scroll restoration itself (`day-strip.tsx`) and works per URL, not per day: tapping the day already chosen (today, when the page opened on it) still adds a history entry, so Back and Forward between the bare URL and `?day=` each return to their own place even though the day does not change. Its effect handles each URL once, so React's development remount of an effect cannot clear a place just restored. When the page being restored is taller than the one just left (Forward onto a longer day), the scroll would clamp to the old height, so the restore waits up to 2 s for the page to grow and stops early if the person scrolls (by any means, including a scrollbar drag or find in page), taps or types.
- Consecutive free days in the same place merge into one row in the day list ("Mon Dec 7 to Wed Dec 9, Free days").
- Deliberately left out: a row of big-number tiles (DESIGN.md lists those as a pattern to avoid) and visa or entry advice (CHECKS.md says not to generate it).

### How the overview evolved

1. A Gantt-style chart with lanes on real elapsed time. Accurate, but it read like a database.
2. A single journey line on real elapsed time. Friendlier, but labels floated at many heights and short things were slivers.
3. The trip grid, one column per day. People plan trips by day, so the overview now does too.
4. Overview plus one day. Showing the grid, every day in full and every check at once repeated each fact three times. Desktop now shows the grid, one chosen day, and a short list of what needs attention.
5. On phones, the grid became a day strip and the page opens on what is next. A full grid or a full list was too much to take in on a small screen.

## Bad connections (WP-62)

Nothing is stored on the device for offline use. What stays on screen comes from the page already rendered and from Next's in-memory router cache, which ends with the tab.

```mermaid
flowchart TB
  N["Navigation"] --> K{"Hard? reload, fresh load,<br/>or from another site"}
  K -- yes --> H["sw.js: network with a 15 s cut-off<br/>then the cached /offline page"]
  K -- "no: in-app (Next fell back<br/>to a browser navigation)" --> S["sw.js: network, no cut-off"]
  S -- fails --> E["204: the page stays,<br/>postMessage navigation-failed"]
  E --> L["ConnectionProvider: the line"]
  W["Server action or fetch"] -- "TypeError from the network" --> NS["useSend: not sent, form keeps input,<br/>Not saved words, lost()"]
  NS --> L
  O["window offline"] --> L
  L -- "online event, Try again, or backoff timer" --> P{"HEAD /offline<br/>no cookies"}
  P -- ok --> R["router.refresh() once, line clears"]
  P -- fails --> L
```

- `ConnectionProvider` (`src/app/ui/connection/connection.tsx`) wraps the root layout. It renders the empty `role="status"` slot on every page so the announcement is heard when it fills. It never refreshes without a successful probe: a refresh that fails makes Next fall back to a browser navigation, and that stalls the router queue until the next successful refresh.
- `ShownAt` (a server component on every `page.tsx`, a test checks) passes the render time to the provider, so the line says when the page on screen loaded, also when it was served from the router cache.
- `useSaveAction` and `SendForm` (`src/app/ui/connection/save.tsx`) wrap `useActionState`. React resets an uncontrolled form after every action, so the wrapper keeps a copy of the `FormData` when a send fails and `NotSaved` puts the typed values back in that form only (a hidden `keep:form` field marks which). Calls outside forms go through `useSend`. Only a `TypeError` from the network counts; any other error still reaches the error boundary. The `.ics` upload is a native multipart post, so it checks `navigator.onLine` before sending.
- `@/app/ui/link` wraps `next/link` (lint forbids importing `next/link` elsewhere in `src/app`) and reports a pending navigation through `useLinkStatus`, which drives the 3px cue.
- `experimental.staleTimes.dynamic = 300` lets a page seen in the last 5 minutes open from the router cache, offline or not. Back and forward ignore the limit. `router.refresh()` and server action revalidation clear it, so nothing refreshes without a change to show: `MarkSeen` on Deadlines refreshes (to clear the nav count) only when `markAttentionSeen` newly marked a key, and does so even when the person has already left Deadlines, so no cached page keeps a stale count. A second visit served from the router cache marks nothing new and keeps the cache. Next disables prefetching in dev, so in dev only pages the router already knows the route tree of open offline; the e2e test for it runs on the production build.
- A cached page is the person's own projected view, held in that tab's memory. Signing out deletes the session cookie inside a server action, which makes Next drop the router cache of that tab, and every sign in ends in a full page load (OAuth callback, email link). Other open tabs keep their own router cache, so sign out, account deletion and the start of a sign in (a provider button or a demo account) post a message on a `BroadcastChannel` named `account`, and `ConnectionProvider` in every other tab reloads on it. One channel object per tab both sends and listens, because a channel never receives its own messages, so the tab that signs out does not reload itself. The message goes out once the server action has answered with its redirect (a thrown redirect, not a network `TypeError`), so a sign out that never reached the server reloads nothing. Sign in always starts signed out (the sign in page redirects a signed in person), so a reload it causes lands signed out or in the new account.
- How `sw.js` tells an in-app navigation from a hard one: Next's own client navigations are RSC fetches (`mode: "cors"`, header `RSC: 1`), which the worker does not touch. A `mode: "navigate"` request reaches it only when Next falls back to a browser navigation after an RSC fetch fails, or on a real load. The fallback is `location.assign` from inside the router's render, with no hook to mark it, so the worker can only tell it from a typed address, a bookmark or a link from another site by its same-origin referrer. That is why `/v/` and `/invite/`, which carry a token in the URL, send `Referrer-Policy: same-origin` rather than `no-referrer`: the token still never goes to another site, and taps on a share link keep the page like everywhere else.
- Reconnecting refreshes exactly once. The `online` event only moves the next probe to 1 second; probes come from the backoff timer or Try again, one at a time, and after a probe succeeds no other probe runs until the connection is lost again.
- `isConnectionFailure` matches the browsers' exact network messages ("Failed to fetch" in Chrome, "Load failed" in Safari, "NetworkError when attempting to fetch resource." in Firefox), or any `TypeError` while the phone reports offline, so a code bug that mentions `fetch` still reaches the error boundary.
- A lost response is possible: the request reached the server and saved, but the answer never arrived. Adds are not idempotent (there is no request key), so resending could make a duplicate. The words therefore say "May not have saved" rather than promising nothing was saved. Making adds idempotent would need a client generated key stored with each item, a follow up.
- `experimental.useOffline` is not used: it replays server actions after reconnecting, which queues writes.

## Data model (stored)

```mermaid
erDiagram
  users ||--o{ memberships : has
  trips ||--o{ memberships : has
  trips ||--o{ travelers : has
  trips ||--o{ items : has
  items ||--o{ item_private : "per traveler, sensitive"
  items ||--o{ deadlines : has
  trips ||--o{ import_batches : has
  import_batches ||--o{ imported_items : contains
  trips ||--o| share_links : has
  trips ||--o{ invites : has
  trips ||--o{ activity : logs
  users ||--o{ assistant_tokens : owns
  users ||--o| google_connections : has
  trips ||--o{ calendar_mirrors : "one per member"
  calendar_mirrors ||--o{ mirror_events : "event map"
  users ||--o| gmail_sync_connections : "sealed read only token"
  trips ||--o{ gmail_sync_trips : "per person with sync on"
  gmail_sync_trips ||--o{ gmail_sync_events : "event key and version"
  gmail_sync_events }o--o| imported_items : "entry it made"
  gmail_sync_events }o--o| items : "item it became"
```

## Decisions

| Decision | Why | Revisit when |
|---|---|---|
| AI assistants connect over MCP, and the app makes no LLM calls | Keeps the v1 rule "no AI features" inside the app: the assistant is a client, like a calendar import. People use the Claude or ChatGPT they already have | An AI layer inside the app is planned (PHASES.md, Later) |
| Assistant writes always go to the review inbox | "Imports never overwrite silently". Also protects against an assistant misreading an email | Never, for writes. Reads are fine |
| Assistant auth is a secret link (token in the URL), also accepted as a Bearer header | Claude and ChatGPT custom connectors accept a URL with no auth or with OAuth; a secret URL works in both today. Tokens are hashed, scoped to a trip, read or propose, and revocable | Add OAuth 2.1 to the MCP endpoint so connectors can sign in without a secret link |
| Google mirror is one way, app to Google, one calendar per member | One source of truth. Per member, because visibility differs per member | Two way sync is not planned: edits belong in the app |
| Mirror scope `calendar.app.created` | Least privilege: no access to the person's other calendars | n/a |
| Gmail sync reads `events.list` with `eventTypes=fromGmail` and `updatedMin`, never a sync token, under its own `calendar.readonly` grant without identity scopes (WP-51) | Google does not allow a sync token with `eventTypes`; the window is small (one trip plus 2 days), so a full read once a day plus `updatedMin` reads on open are cheap. Keeping no Google email or account id is least data | Google lets `syncToken` work with `eventTypes`, or the app gets Gmail API access (it should not) |
| A cancelled Gmail booking that was added is a remove entry in the inbox, never a silent delete (WP-51) | "Imports never overwrite silently": Delete (with Undo) or Keep is the person's choice; the entry is made only for an item everyone can see, and changes or matches to an item that is not visible to everyone are recorded quietly, so no entry or count names a hidden item | n/a |
| Gmail sync entries are visible only to the person whose Gmail they came from until they act on them (Dec 5, decided for the owner) | Privacy first: every booking in that person's Gmail for those dates, personal ones included, would otherwise reach every editor without a tap | The owner wants everyone on the trip to see synced bookings at once: flip `GMAIL_INBOX.onlyForImporter` in `import-privacy.ts` |
| Mirrored events have no reminders and do not include codes or seats by default | v1 has no notifications; a Google calendar can be shared beyond the app's permissions | Per member setting `includeSensitive` exists and is off |
| Places resolve offline first (airports, city-timezones, countries-and-timezones), then optionally by address lookup (OpenStreetMap, cached, `ADDRESS_LOOKUP=openstreetmap`); unclear results are saved as flags on the item and shown as checks | Times must be right without asking for offsets; when unsure, say so rather than guess | Off by default because it sends booking addresses to OpenStreetMap |
| PGlite for dev and tests, Postgres in production | Same SQL and migrations; nobody installs a database to run tests. Each test process migrates one in-memory database, snapshots it, and every test database starts from that snapshot, so tests do not each rerun every migration. Vitest runs one worker per two logical cores: every worker starts its own WebAssembly Postgres, and with one per logical core those starts competed until first tests timed out. Within a test file, `testContext` reuses one PGlite and empties every table before each test (`src/server/db/test-pglite.ts`): starting a PGlite costs about a second, emptying and reseeding a few hundred milliseconds. A second database in the same test still gets its own instance | Never for prod: PGlite is single process |
| Every test run gets its own temp folder (`src/testing/temp-guard.ts` sets `TMPDIR`), tests make folders with `makeTempDir` (`src/testing/temp-dir.ts`), which removes them after the test or file even when it fails, through the same registry that closes test databases (`src/testing/test-closers.ts`), and the run fails if anything but node's and tsx's own caches is left behind | Leaked `fake-gh-*` and `review-state-*` folders once filled `/tmp`'s inodes and every test run failed; a killed run now leaves one folder, not thousands | n/a |
| Property tests run a quarter of their runs locally and the full count in CI (`runsFor` in `src/testing/arbitraries.ts`). No timeout is raised, globally or per file: a test that runs the merge gate more than once is split so each test runs it once | Local runs on a loaded machine timed out at 5 s while CI keeps the full search; a higher limit would hide a real slowdown | n/a |
| One proxy (`src/proxy.ts`) sets security headers with a per request CSP nonce and applies rate limits before any page or route runs; limits are fixed windows in Postgres (`rate_limits`), keyed by an HMAC of rule and client address (or user id for signed in actions) | One place for every response's headers and every abuse limit, with no extra service to run | Many serverless instances or heavy traffic: move the counters to Redis (DEPLOY.md, optional) |
| Every page renders per request: the root layout awaits `connection()` | A nonce based CSP needs the nonce in every script tag, which a page prerendered at build time (the framework's 404 among them) cannot have | A page needs to be static for speed and can be served without scripts |
| `getDb` caches the opening promise, and forgets it if opening fails | One open per process, but a database outage or missing key at start must not keep every later request failing until a restart | n/a |
| Item details read only `getTripView` output; `CopyButton` is the only client component and gets sensitive values only when the server rendered them for an owner or editor; `item.notes` is projected for owners and editors only | One projection decides what anyone sees; a component never hides data the server sent | n/a |
| `deletion-service.ts` is the only code that deletes a trip or an account; `TRIP_DATA_TABLES` lists every table with a `trip_id`, and a test fails when a new one is missing. Google calendars are torn down before the database transaction, so a transient Google failure deletes nothing | Deletion must be complete and retryable; later packages extend the list instead of writing their own deletes | n/a |
| Postgres migrates as a build step (`vercel-build` runs `db:migrate`), never on first request; `serverEnv()` validates secrets once at startup from `src/instrumentation.ts` and names a missing variable, never its value | A request must not race a migration, and a misconfigured deployment must refuse to serve instead of half working | Many deployments share one database: move migration to a separate release job |
| On a bad connection, keep what loaded in memory only; no device cache (WP-62 part 6 not built) | Privacy first: a lost or shared phone must not hold trip data the person did not save | A traveler asks to open a trip that was never loaded on this device while offline |
| In-app navigations that fail get a 204 from `sw.js`, so the page stays; only hard navigations get the offline page and the 15 s cut-off | Slow is not offline, and a tap must never blank a page that loaded | Next exposes a client hook for failed RSC navigations |
| `staleTimes.dynamic` is 300 s, so "seen this session" means seen in the last 5 minutes in this tab | Long enough to go back and forth between Trip and Deadlines; short enough that "in 2 hours" on a reused page, an edit by the other traveler, a removed member or a newly hidden item is at most 5 minutes stale while online | Travelers edit the same trip at the same time and expect each other's changes at once (collaborative freshness), or the owner asks that every page seen this session reopen offline, whatever its age |
| Other tabs reload on a `BroadcastChannel` message at sign out and sign in | The router cache is per tab and in memory; a message between open tabs stores nothing, and a reload is the only public way to empty another tab's router cache | Next exposes a way to clear the router cache without a reload |
| `buildDays`, `buildTripGrid` and `nightStatuses` each make one `Lookups` (`lookups()` in `src/domain/time/lookups.ts`) per call and pass it down: `localDateKey`, `instantMs` and the city an address-only item resolves to, remembered by `memo` and keyed on the text they read (zone and instant, ISO instant, the item's address and name joined). Helpers others call (`itemCity`, `whereAt`, `inTravelOrder` and the like) take it as a last argument and fall back to `direct`, which remembers nothing. There is no cache at module level: a `Lookups`, whether from `lookups()` or passed in as `buildDays`' `lookups` option, never outlives the call that made it, so it is never stored, returned or made at module level (`src/lint/call-scoped-lookups.test.ts` fails on a module-level `lookups()` or `memo()`) | They are pure, and one call asks for them once per day for every item: on the December trip that was most of `buildTripGrid`, since each answer is a Luxon zone conversion or a city-timezones search (WP-93, PERFORMANCE.md). Scoped to one call, so no address, place or time outlives the request that read it (SECURITY.md rule 9) and one request never sees another's answers. Keyed on text, so an item edited within a call still gets a fresh answer | A conversion starts depending on something other than its text (the default zone, the clock, a setting), or a call becomes async and could interleave |
| Signed cookie session with a dev sign in | Lets the app run and be tested now | Replace with Auth.js (Google, Apple, email link) per CLAUDE.md before anyone but the builders uses it |

## Open questions (need an answer from the trip owner)

1. **"Where you are" order.** TIME_RULES says most recent arrival beats a covering stay. On Dec 6 to 10 there is no transport to Shenzhen, so that rule would say "Hong Kong" while sleeping in Shenzhen. The code uses whichever is newer, the arrival or the stay's check in. Confirm.
2. **The Gmail "Bright 2BR flat" stay.** The fixture says it should merge into the Airbnb, but IMPORT.md's matching rules (similar name or address) do not match it. It is shown as a possible match for a person to merge. Confirm that is the intended behavior.
3. **The $1,276.45 stay and the second Kikyo Asakusa booking.** Answered Dec 4 (WP-57): the overlap on Dec 13 was a phantom night. Gmail's all-day booking events end the day after check-out, so the $1,276.45 stay checks out Dec 13 and no longer overlaps the Kikyo. The fixture's Gmail events carry `eventType: fromGmail` and its expected item ends Dec 13.
4. **Whose seat is it?** When a shared calendar record has a seat but several travelers, the seat goes to the one traveler on that record who has no seat yet. Otherwise it stays unassigned. That is how NH147 resolves to 41F Kenny, 41D Jacob.

## Encryption at rest

`item_private.sealed`, `activity.sealed` and `imported_items.sealed` hold AES-256-GCM envelopes (`k1.iv.tag.body`) keyed by `DATA_ENCRYPTION_KEY`, with the purpose and row id as authenticated data. The key is checked when the database opens, so a missing or all-zero key stops the process at start with the setup message. Rows written by older code are sealed on start by `sealLegacyRows`. Inbox entries decided before deciding stripped the import payload are stripped by `settleDecidedImports` in the deploy step (`scripts/migrate.ts`, which `vercel-build` runs before the build), never at database open, the same way `claimEntry` strips a new decision: no raw records, unread lines, codes, notes or address, only the name, kind and time. It walks decided rows in id order, 200 to a batch and one transaction per batch, writes only rows not yet stripped (so a second deploy writes nothing), and skips a row that will not open or parse, logging its id only, so one bad row never stops a deploy.

A failed query never carries its values. drizzle builds its query error with the SQL and its `params`, and the driver's error can quote a value, so anything that escaped a server action would put typed text and ids in the function log. `src/server/db/query-errors.ts`, installed when `src/server/db/client.ts` loads, wraps the one place drizzle runs every query on both drivers (`PgPreparedQuery.queryWithCache`, transactions included) and rethrows `QueryFailed`: a fixed message naming only the SQLSTATE or network error code and, for builder queries, the statement kind and table names (for example `A database query failed (23505) on insert into trips.`), which are schema, not data; no SQL, no params, no cause. The tables come from drizzle's `queryMetadata`; the kind comes from the first keyword of the SQL text (`select`, `insert`, `update` or `delete`, else no statement is named), because drizzle 0.45 tags its update builder's metadata `insert`. Only that keyword is read, and the SQL is never kept. `src/server/db/query-errors.test.ts` proves a failed insert or update of personal text leaves none of it in anything a log would print, and that an update is labelled an update.

Imported free text is never copied into a plaintext column. A denylist of wordings ("confirmation code is", "Booking ID", hyphenated codes) will always miss one, so the design avoids the question:

```mermaid
flowchart LR
  D["Event description"] --> E["extractPrivate: code, seat, price"]
  D --> N["whole description"]
  E --> P["item_private (sealed)"]
  N --> P
  D --> U["sentences it could not read"] --> S["imported_items.sealed"]
  D --> C["deadline consequence: fixed text per kind"]
```

- The description becomes the private `notes` field, sealed with the other booking details. Only owners and editors see it ("From the booking" in the day details). `items.notes` stays empty for imports.
- Deadline consequences from imports are the fixed text for the deadline kind, never a sentence from the description.
- Sentences the parser could not read live in the sealed import payload and show only in the inbox.
- Text a person types themselves (quick add notes, assistant `add_items` notes) stays in `items.notes`. The private fields exist for codes; putting one in a shared note is the person's choice.
