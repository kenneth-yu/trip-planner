# UX: what we show, when, and how

This sits beside `DESIGN.md`. DESIGN.md says how things look. This file says which facts reach the screen, at what moment, and in what order. The UX lead owns it. Specs in `.pipeline/specs/` apply it to each package, and the UX review checks every user-facing PR against it.

The people using this app are travelers. Some are glancing at a phone in a taxi, at an airline counter or in a hotel lobby, often tired and on bad data. Some are planning at a desk at home. The phone case decides. The desktop uses its extra width to show the shape of the trip, never to show more detail.

Standards we cite: WCAG 2.2 AA as the floor; Nielsen's ten heuristics; Apple HIG and Material for touch, navigation and safe areas; progressive disclosure.

## Rules

1. **The fact a person came for is the largest thing on the screen.** On a trip that is a time; at a counter it is a code. Titles are smaller than the times they belong to.
2. **One level of disclosure.** A row either answers the question or opens the page that does. Never a tap that reveals a link to tap.
3. **Show each fact once per screen.** When the day header says "Tokyo", the rows under it do not. A check that a bubble already shows is not repeated in a list beside it.
4. **Time decides what is visible.** Each kind of information has a moment it starts to matter and a moment it stops. Between those moments it can be seen. Outside them it waits behind a tap or is gone. The table below lists the moments.
5. **State decides what is highlighted.** The warning color means "act within 3 days". A problem further away is plain text in its own place. Nothing is tinted just because it exists.
6. **Navigation never loses your place.** Going into something and coming back returns you to the same day, scrolled to where you were. Choosing a day shows that day without a scroll.
7. **One filled button per view.** It is the thing most people should do next. Everything else is quiet. Destructive actions are never the filled button, and never sit right next to the thing that cancels them.
8. **Controls exist only for people who can use them.** No disabled buttons, nothing greyed out, no "Only editors can..." in place of a control. Viewers see a trip, not a list of things they cannot do.
9. **Every message says what happened and what to do,** in the words of DESIGN.md's copy rules.
10. **Phone first, then widen.** Phones: one column, at most one alert, at most three upcoming things before the day. Desktop: the trip grid across the top, then two columns. Text columns never wider than 40rem.

## When information appears and disappears

| Information | Hidden until | Visible at a glance | Gone or folded when |
|---|---|---|---|
| Decision deadline | always listed on Deadlines, counted in its section and, until the person has opened Deadlines, in the nav (WP-56) | in the warning color, on the trip page, when within 3 days | it passes, or an editor marks it "Done" or "Decided" (with Undo): folds into "Done or passed" on Deadlines and leaves every count |
| Check (overlap, missing transfer, airport switch, late arrival, wrong city, hours with no place to be) | always listed on Deadlines | on the trip page when it concerns the next 14 days, or the trip starts within 14 days | dismissed with its worded answer ("Both are right", "That's right", WP-49), fixed, or the items change so it no longer applies; counted in "Worth a look" and, until the person has opened Deadlines, in the nav (WP-56) |
| Inbox entries | none | one alert on the trip page while any are pending; the nav shows "Inbox (2)" | the last one is decided: the alert and the count vanish |
| Up next (phone) | none | before and during the trip: the next three things with "in 4 days" or "in 2 hours" | after the trip: replaced by one line, "You were back on Dec 15." |
| Countdown | none | before the trip: "You leave in 4 days" | the trip starts: becomes "Day 3 of 15" |
| Codes, seats, phone, price | the item's details page, one tap from any row | never on rows, grid or Up next | never |
| Home time | none | small and secondary, after the local time, only where the place's zone differs from home (DESIGN.md, Event row); the day name only when the home date differs | never |
| Past days | a tap on the folded day | no | at the end of each local day they fold |
| Past nights in Sleeping in (WP-98) | none | during the trip, a past night with nothing booked is blank: it needs no decision, so no "Need a bed", and a past "On the plane" night is blank too. Nights from today on (or from the first night, before the trip) always show a stay, "On the plane" or "Need a bed" | the night passes |
| A night covered only by a stay in "Not sure yet" (WP-98) | none | drawn in Sleeping in in the stay's city and colour, with a dashed outline and "not sure yet" in its text, title and accessible name; Trip at a glance adds "not sure yet" after the city. Never the no-city look, which means "we can't tell which city" | the stay is confirmed or removed |
| "Added" marker | none | on the row just added | the next navigation |
| "Saved", "Deleted", "You joined as an editor." | none | once, at the top, `role="status"` | the next navigation or tap |
| Invite link | none | once, right after it is made | the page is left: it can never be shown again |

## Screens

Each screen answers one question. What follows is what answers it, in order, what waits for a tap, and what is left out on purpose.

### Your trips (`/`)
- **Question:** which trip?
- **Shows:** the small Seecha lockup above the heading, then each trip's name with its dates beneath in secondary text ("Dec 1 to 15", or "No dates yet"). Trips sorted with the current one first, then upcoming by date, then past trips under "Past trips". The current trip says "Now" and upcoming trips say "In 4 days" in secondary text.
- **Primary action:** "New trip", as the one filled button.
- **Left out:** counts of items or travelers, cover images. "Sign out" is a quiet link at the bottom, never a filled button.

### Trip, phone (`/trips/[id]`, under 1000px)
- **Question:** what's next, where am I and when, and what does my day look like?
- **Order:** "‹ Your trips" back link (led by the 24 px Seecha mark, with the word "seecha" beside it from 1000px, both decorative so the link is still named "Your trips"; then a drawn chevron, text color, semibold: it must read as the way back, not a label); trip name, one line of dates and countdown; the nav; the "You need a place to stay" summary, only while a night has no stay, with "Night by night" folded under it; at most one alert; Up next (three rows); Trip at a glance; the day strip; the chosen day in its panel.
- **Trip at a glance:** one row per day: the date (bold with "Today" on today's row), where you sleep that night (a 4px bar in the city's color, the city name on the first row of a run, "On the plane", or "Nowhere booked" in the warning color), and the day's one most important line: travel with its clock change, then a transfer, then a check (a ring marker and the sentence's first clause), else "2 plans" or "Free day". More than one shows "+1", never a second item. Nothing is truncated: the line wraps (the clock change stays whole), and the city name, on the first row of a run, sits above it, so a row is at most three lines and at least 44px. The whole row opens that day in place, like the strip. It starts at today (or the first day before the trip) and shows 7 rows with "Show all 15 days"; earlier days fold behind "Show 3 earlier days"; after the trip, everything folds behind "Show the whole trip". A check drawn on a shown row is not counted again in the alert's "and 2 more". Hidden items count only as plans, never by title. Phone only; an empty trip shows nothing.
- **Where you'll sleep:** an unbooked night outranks every alert, because everything else on the trip depends on a bed (owner decision, Nov 28; `.pipeline/specs/planning-mode.md`). On desktop it heads the attention column, with "Night by night" open.
- **Alert:** when something is pending, one alert. Order of precedence: deadlines within 3 days, then inbox entries, then checks in the next 14 days. It shows the most urgent sentence and "and 2 more" beneath. The warning tint is used only for deadlines within 3 days. Inbox entries and checks use the neutral soft panel.
- **Day strip:** choosing a chip shows the chosen day without leaving the scroll position. It scrolls the day panel into view, or swaps the day in place and keeps the strip pinned. A chip's "needs a look" marker is a shape (a ring) as well as a color (WCAG 1.4.1).
- **Rows:** time (with home time beneath, small, only when the zone differs from home), then title, then a place only when it differs from the day header's place. Tapping a row opens the item's details page (rule 2).
- **Left out:** the route line (the strip's city bars and Trip at a glance carry it), the grid.
- **Change days (WP-58):** a day you check out of one place, travel, and check in somewhere else reads in that order, whatever the clocks say. When a stay checks out at or after the time you leave (the flight minus the airline lead and the stay's time to the airport, or a transfer's start) on a day with a flight, train or transfer out of its city, the check-out sits right before that departure: "Check out of Cordis, 555 Shanghai Street before you leave for the airport" ("before you leave" for a transfer), with the booking's time on the quieter second line, "Check-out is by 11:00am" ("usually by" when estimated). When the stay has its time to the airport, it says "Check out of {stay} before you leave, around 6:30am" (the flight, minus the airline lead, minus that time). The time column stays empty, because the booking's time is not when you go. A check-out before the time you leave keeps its time and its place, as on Tue Dec 15 ("11:00am", "Check out by 11:00am: Hotel Kikyo Asakusa" before a 10:55pm flight), and the day is not a change day. The new stay's check-in sits after the landing: "Check in at Hotel Kikyo Asakusa" with "after" in the time column when you land after check-in opens, or with its time ("3:00pm", "Check in at Kestrel Hotel") when you land before. An estimated check-in time says so: "3:00pm", "Check in at Kestrel Hotel, usually from 3:00pm" (the words carry the uncertainty, which outweighs showing the time once). Under the day header, one quiet line says the day in order: "Check out of Cordis, 555 Shanghai Street, fly CX573 to Tokyo, check in at Hotel Kikyo Asakusa." It is built only from the day's own entries in the person's view, and only when the day has a check-out, a departure and a check-in in that order; a stay hidden from the person never shows in it. Viewers and link visitors see it too. Two back-to-back bookings at one hotel (WP-121, `sameHotelHandovers`) are not a change day: nobody moves, so the check-out and the check-in become one row where the check-out was, "Staying on at Hotel Kappa Ueno (next booking)" (the property name, else the title), with the time column empty (no booking time is when you do anything), opening the next booking. Its tips sit under that row. Each booking in a longer run gets the same row on its own day. The quiet line under the header never says "Check out of Hotel Kappa Ueno, ..., check in at Hotel Kappa Ueno" for such a day, even with a flight out and back that day. A flight or transfer out of the city on the check-out day before the next check-in (or after it, when the next booking's city can't be read), with no move back that day, makes it a real change day again, with both rows; a flight home that evening after an extra night or a day room at the same hotel does not. It is one row only when the same travellers are on both bookings in the view being drawn: your own view merges them when you are on both, the whole-trip view only when both are for exactly the same people, and view link visitors (who never learn who is on which item) always see the check-out and check-in as two rows. When either booking is hidden from the person, the visible one reads as it would alone.
- **Sleeping in on Trip at a glance (WP-58):** the first row of a stay's run names the city and its check-out day, "Hong Kong until Sun Dec 13" (the row's own date is the check-in day), so the row stays within three lines at 320px.
- **Ideas under a day (WP-55):** below a day's entries, behind a top rule, "Ideas for {city}" lists the open ideas `ideasForDay` returns (the city slept in, the other city on a travel day, plus ideas pinned to that date; collapsed free days use the first date), at most 3 per city, then "See all {n} ideas for {city}" to that city's group on Ideas. A row is the title (a link to the idea on Ideas) and a quieter line of place, local time and the first 60 characters of the note. Editors get "Add to {Dec 5}" per row, a quiet underlined text button (44px tall) so the day's bookings stay the main thing; on a day that has passed there is no button. It opens the time form for that day inside the row, tied to it by a left rule (suggested free times as one tap each, a whole free day reading "From 9:00am, free all day"; on a travel day no times are suggested and the form says "You're travelling this day, so there are no times to suggest. Pick a time."; start prefilled from the idea's time, end optional); the date goes in the POST body, never the URL. The success line is "Added {title} to {Thu Dec 3}, {9:00am}." with "See the day", and the idea leaves the list. Viewers see the list without buttons; no section when nothing matches; no add prompt on days.
- **Add to a day on Ideas (WP-55):** each open idea row has a visible "Add to a day" button for editors (no longer behind the menu). It opens one-tap chips for the days from today on that the trip is in the idea's city (past days are not offered) plus "Other day" (which shows a date field); picking a day shows that day's free times as one-tap times beside the start and end fields; "Add" schedules it. An idea with no city offers "Other day" only. Where (WP-73) is a searchable picker: Anywhere first, then the trip's cities (only cities the person can see; a hidden item's city is never offered). Typing filters by substring; text that matches no city offers `Use “text”` last, so a named restaurant still works. Leaving the field with a city typed in any case picks that city ("hong kong" is Hong Kong); a country or a name the trip does not visit stays in Anywhere. The add form opens on the last place picked on this trip in this tab (never a typed place); edit opens on the idea's own place. It is a combobox with a listbox of 44px options, usable by keyboard (Up, Down, Enter, Escape, Tab).

- **People on different itineraries (WP-68, UX lead decision Dec 4):** yours in full, everyone else's as one line.
  - **Yours** is what you are on plus the group's (DATA_MODEL.md, Item). It renders as everywhere else in this section: cards, rows, Up next, Trip at a glance, the grid, Sleeping in, Deadlines and counts.
  - **Others'** is anything you can see but are not on. Each becomes one quiet line in time order in the day panel, in the Arrival line's style: 14px, secondary color, the first names bold in the text color, the rest underlined in the rule color, at least 44px tall. The whole line is one link to the item page.
  - **Copy:** "2:15pm Lwin lands from Bangkok · CX 736" at the landing, or "9:40am Lwin flies to Bangkok · CX 737" at the departure when it leaves a city you are in that day; "{Names} leave for {city} · {mode or title}"; "{Names} {plan title}"; "{Names} check in at {stay}" and "check out of {stay}". Names are first names, "Kenny and Jacob", then "Maya, Lwin and 1 more". Verbs agree with the names.
  - Others' lines never take an Up next slot, a day-strip dot, the alert, the nav count or Deadlines. Others' stays never draw in Sleeping in. Trip at a glance puts others' travel ("Lwin lands 2:15pm") after your travel, transfer and checks, before "2 plans". On the desktop grid, others' travel is an outlined bubble with the name in bold; others' plans and stays are not drawn.
  - **Your first day into a stay under way:** one row after your landing, time column "after", "Staying at {stay}" with the place under it, opening the stay.
  - **No traveler of your own** (viewers and members not linked to a traveler): the whole visible trip, as before, with an item for some travelers led by first names ("Lwin · CX 736").
  - **View link visitors:** the whole visible trip as the group's, with no names on any item. Who is on which item is never sent to a link (owner decision).
  - Hidden items are dropped by `projectTrip` before any of this, so they never become a line, a name, a bubble, a count or a range. No toggle, no person filter, no URL state, nothing on the device and no new client JS.

### Trip, desktop (1000px and wider)
- **Question:** where am I, and when?
- **Order:** "‹ Your trips" back link; trip name with dates and countdown; nav; the grid at full content width; below it, the chosen day (left, wider column) and the attention panel (right, narrower).
- **Grid:** fits the trip without sideways scrolling whenever the window can hold every day at the minimum day width. The content cap widens to the window for the grid only. Text in cells is never under 13px (DESIGN.md type floor).
- **Attention panel:** at most five lines: deadlines within 3 days, then checks in the next 14 days, then "See 6 more" to Deadlines. A check that the grid already shows as a bubble (a missing transfer, a second booking) is not repeated here (rule 3). The bubble is where it belongs, and it links to the check.
- **Grid band (WP-58):** Sleeping in runs each stay from the middle of its check-in day to the middle of its check-out day (DESIGN.md, Trip grid), so check-out shows on the day it happens and a change day shows both places. The bar's label stays "3 nights, Cordis, 555 Shanghai Street"; its accessible name and title read "Hong Kong, Thu Dec 10 to Sun Dec 13, 3 nights, Cordis, 555 Shanghai Street".
- **Left out:** the route line under the title (the Sleeping in row is the route).

### Item details (`/trips/[id]/items/[itemId]`)
- **Question:** what do I need to show or say about this booking?
- **Order:** "Back to Sat Dec 5"; title with its subtitle ("NH147 to Tokyo", then "ANA"); times in the day view's hierarchy; place and address; for owners and editors: your confirmation code first and largest, other travelers' codes, seats on one line, booking reference, phone, price, notes; then the item's deadlines; then Edit and Delete for people who may use them.
- **Codes** use the monospace face, the one allowed second face, so 0 and O, 1 and l stay apart at a counter. Every code has Copy (44 by 44, result announced).
- **Someone else's item (WP-68):** under the subtitle, only when you are not on it, "Lwin's flight" or "Kenneth and Jacob's plan". A code you hold for another traveler is labeled "{Name}'s code", is never first and never largest.
- **Left out:** who added it and when, edit history, empty labels.

### Add and edit (`/trips/[id]/add`, `/items/[itemId]/edit`)
- **Question:** what is it, and when?
- **Shows:** the type's essential fields only. "More details" is closed for a new item and open when editing an item that has private values. Notes about time zones appear under a field once a place is recognised, never before.
- **Primary action:** "Add flight" or "Save changes" in a sticky bar on phones. The bar never covers the focused field.
- **Who's on this (WP-68):** after the type's date and time fields, outside More details, only on a trip with two or more travelers. Legend "Who's flying", "Who's staying" or "Who's going". One real checkbox per traveler as a 44px chip with the first name. Flights and transfers tick the person adding (everyone if they have no traveler); stays and plans tick everyone. None ticked: "Pick at least one person." It never changes "Who can see this", which stays in More details and defaults to everyone.
- **Status line (WP-68):** when the saved item is for some travelers only, "Added {title}. Everyone on the trip can see it.", "Only you can see it." or "{Names} can see it."; on edit it starts "Saved.". An item for everyone keeps today's line.

### Deadlines (`/trips/[id]/deadlines`)
- **Question:** what do I have to decide, and by when?
- **Order:** "Decide soon" (warning color); "Later"; then checks under one name everywhere: **"Worth a look"**. The phone alert, the desktop panel and this page all use it. "Done or passed" folds at the bottom.
- **Counts (WP-56):** each section heading carries the number of open items in it, "Decide soon 2", "Later 1", "Worth a look 3", in the small muted size after the heading. Open means not passed, not done and not dismissed, seen or not, so the page still says how much is there. A section with nothing open has no heading and no count. Counts come from the person's own view, so a hidden item or a check on one never adds to anyone else's numbers. They change at once when an item is dismissed or Undo is tapped.
- **Done and Decided (WP-56):** each deadline has a quiet outlined button for editors, "Decided" for a cancellation, refund or change deadline and "Done" for any other. It marks the deadline for everyone on the trip, says "Marked as decided." with Undo in place (focus moves to Undo), and the deadline then lives in "Done or passed" with its own Undo. A done deadline also leaves the view link's "Decisions" list, and the assistant's `get_trip` lists it under "Deadlines already handled" instead of as open. Viewers see no button. The button is 44 px tall like the check buttons.
- **Worth a look (WP-49):** every check is a sentence, sometimes a question ("Is one a duplicate?"), one fast fix and a dismiss worded as the true answer, never "This is fine". Fixes either change data in one tap with Undo (delete a duplicate stay) or open Add or Edit with the fields filled and the field that needs attention focused. The trip page panel and the Deadlines page show the same buttons; the phone alert links to the Deadlines page. Viewers see the sentence only. The buttons are outlined (rule 7), 44 px tall, and wrap on a 320 px screen. Hours with no place to be (WP-59, 3 hours or more) are a check: listed here and in the phone day list on the day of the gap ("… and 1 more"), with no grid bubble. The bag storage tip under the row is left out for that window, and while the check is open on the trip page the flight's airport tip is too, so one window is one line.
- **Hidden (WP-60):** a folded "Hidden (3)" group at the bottom lists the dismissed checks (for everyone) and the person's own dismissed tips and sleep warnings (for them only), each with "Show again". It is the only place dismissed flags appear, and it never names an item the person cannot see.
- **Times:** say "midnight" and "noon", never "12:00am". A deadline at local midnight reads "by the end of Fri Dec 4".

### Travel tips (trip page, item page)
- **Shows:** a tip is a yellow callout under its row: role note named Tip, a small icon by kind, the first sentence bold, "Why?" and "Got it" at the right edge of the line (below 360 px they wrap onto their own line under the sentence, still right-aligned), "Also:" and "Hide tips like this" inside. "Got it" hides that one tip for you: "Hidden. Undo" for 10 seconds, then it is gone until its flight or stay changes (WP-60). The same "Got it" sits after each Where you'll sleep warning and hint. "I have somewhere" on a Nowhere booked night takes that night out of "You need a place to stay", the grid and the phone overview for everyone; with every night answered the panel goes, and Show again brings a night back. A check under the same row stays a plain warning line. Viewers get only the back-to-back bookings tip, when they are a traveller on both bookings, with the same Got it and Hide tips like this (WP-122); view link visitors see no tips. Meaning is in the words, never in the color or icon alone.

### Review inbox (`/trips/[id]/inbox`)
- **Question:** is this imported stuff right?
- **Reached** from the alert or from the nav entry, which shows the count only while entries wait. With nothing waiting, the page says "Nothing to review. Items from calendars and assistants arrive here first." at body size, not in small muted text.
- **Each entry says what it thinks should happen, and makes that one tap (rule 7: only one button is filled).** Under the title, type, time and "From {source}" comes the case's sentence and buttons:
  - **A change** (a strong match that differs): "This looks like a change to {title}, already on the trip." A list of `field  old → new` lines, each with a checked checkbox ("Use 9:00am"), then the filled "Update {title}" and quiet "Add as a new item", "Edit first", "Discard". With every box unchecked the filled button reads "Keep {title} as it is" and discards the import without touching the item. After an update the status line says "Updated {title}." with Undo.
  - **A repeat** (a strong match with nothing different): "Already on the trip as {title}. Nothing is different." The filled button is "Discard"; "Add as a new item" and "Edit first" are quiet. Repeats count as clean for "Add all without conflicts" and are dropped, not added ("1 repeat removed.").
  - **A possible match:** "Is this {title}, already on the trip?" with the filled "Yes, update it" (which shows the change view) and quiet "No, add it as new", "Edit first", "Discard".
  - **No match:** the filled "Add", quiet "Edit first" and "Discard".
- **Records that disagree** keep their radio choice under "The records disagree on {field}. Which is right?" and are not preselected yet, because the importers do not carry an updated time to pick the newest record by.
- **Problems on an entry** ("Which airport does this flight leave from?", "Could not read: ...") end with a quiet "Fix" that opens Edit first at that field.
- **Edit first** opens in place under the entry: the item form, prefilled from the proposal, with "This is a:" Flight, Stay, Plan, Transfer at the top. Its buttons are "Add" (or "Update {title}" when matched) and "Cancel". Focus goes to the type choice, or to the field a Fix named. Entries are typed in local time at the place, parsed as in quick add. The raw record stays sealed.
- **After a decision,** focus goes to the status line. There are no confirm dialogs; Undo covers it.

### Share (`/trips/[id]/share`, owner only)
- **Question:** who can see this trip, and how do I add someone?
- **Order:** "Invite someone"; "People on this trip"; "Pending invites", newest first.
- **After creating a link,** the result replaces the form until "Create another link" is pressed. The form and the link it made are never on screen together.
- **Member actions** ("Change role", "Remove") appear after tapping a member's row, not on every row at once.

### Connect (`/trips/[id]/connect`)
- **Question:** how do I hook up an assistant or my Google Calendar?
- **A setup screen** used about once per trip. It is not a primary destination: on phones it lives under a "More" entry with Share, not in the main nav. Every input has a visible label (the placeholder "Name, like Jacob's Claude" is not a label).

### Sign in and invites
- **One question each:** "how do I get in?" and "do I want to join this trip?" The invite screen names the trip and the inviter, and has one button.
- **Sign in order:** the Seecha lockup (mark and wordmark), "Sign in", why (from a trip or invite link), the providers, the email form, demo accounts where allowed, then one small secondary line: "Seecha comes from 時差, Cantonese for the time difference."
- **Every dead end has one way out.** The lost invite page has "Go to your trips" for a signed-in visitor. In the installed app there is no back button.

### View link and Now for visitors (`/v/[token]`, WP-16)
- See `.pipeline/specs/WP-16.md`. Visitors see Now, the strip and one day. They see no nav to pages they cannot open, and no controls.

### No connection and slow connections (WP-62)
- **What is on screen stays on screen.** A failed refresh, save or navigation never swaps the page for an error or a blank. The offline page ("Your trip can't load right now.") appears only on a fresh load or a reload with no connection, of any page, because nothing is kept on the device. A tap inside the app never shows it, for signed in people and share link visitors alike.
- **One quiet line says so.** At the top, above the trip name, in the page's flow (it never covers content): "No connection. Showing what loaded at 3:42pm." with a "Try again" button (44px). It is `role="status"`, soft background, normal text color: not red, not a toast, no animation. The time is when the page on screen was rendered, in the device's clock, and the line names nothing else (no trip, person or place). When the connection comes back the app refreshes once on its own and the line goes away; while it is gone, it checks again after 2, 4, 8, 16 and then every 30 seconds.
- **Pages seen this session still open.** Tapping back to a page already shown in the last 5 minutes shows it from the browser's memory, with the line. A page not yet seen keeps the current page on screen, with the line.
- **Writes are never queued.** A form sent with no connection stays open with everything typed, and next to it says "May not have saved. No connection. Your changes are still here." ("May", because a request can reach the server and lose only its answer.) Sign out says "Not signed out. No connection." instead. Every form and button that saves does this; nothing is retried behind the person's back.
- **Slow is not offline.** A slow tap keeps the old page with a thin 3px bar at the very top after 400ms, and no line. Only a fresh load or reload gives up, after 15 seconds, with the offline page.
- **Nothing is kept on the device.** The browser's in-memory page cache ends with the tab; no page, trip or personal data is written to storage for offline use.
- **Another account never shows.** When someone signs out or starts signing in in one tab, every other open tab reloads, so no tab keeps the previous account's pages.
- **Known limits.** "Seen this session" means seen in the last 5 minutes in this tab: after that a tap keeps the current page with the line, and while online an edit by the other traveler can take up to 5 minutes to show on a reused page unless something refreshes it. The `.ics` upload checks only the phone's online flag before sending, so on a connection that fails while the phone says online it shows the browser's own error; posting it with `fetch` is a follow up.

## Density limits

| Where | Limit |
|---|---|
| Phone, first screen (390 by 844) | title block, nav, one alert, three Up next rows, the strip, the start of the chosen day |
| Phone, alerts | one; the rest summarised as "and 2 more" |
| Desktop attention panel | five lines, then "See N more" |
| Grid cell | three plans, then "+N more" |
| Any list row | two lines of text, three when a title wraps |
| Filled buttons per view | one |

## Mechanical checks (asked of the architect)

- **Type floor:** no `font-size` under 13px (0.8125rem) in any CSS module. Stylelint rule, or a test over the CSS modules.
- **Targets (enforced):** `e2e/a11y.spec.ts` checks that every visible link, button, summary and input is at least 44 by 44 CSS px on every page of the demo trips, apart from inline links inside running text.
- **One filled button:** in the e2e phone project, at most one visible filled button per page state.
- **Copy (enforced):** the `copy/copy` lint rule over `src/app/**/*.tsx` rejects emoji, "please", "simply", "successfully", "N/A", "!", "12:00am" and "12:00pm", and title case in headings and buttons.
- **Contrast:** form field borders need 3:1 against their ground, in both modes (enforced in `e2e/a11y.spec.ts`). A unit test over every text and background token pair at 4.5:1 is still to do.
- **axe (enforced):** `e2e/a11y.spec.ts` runs axe on every page of the four demo trips in light and dark: zero serious or critical. It visits only each page's default state (plus `?day=all` on the trip page), so open menus, validation errors, expanded details and other states need their own test.

## Anti-patterns in this app

Each was seen in the running app on Nov 27 (screenshots in `.pipeline/scratch/ux/audit/`).

1. **The same fact in three places.** On the December trip's desktop page, the overlap of the Airbnb with "Stay at Total (USD) $1,276.45" appears as a "Not sure yet" bubble, then twice more as "Two stays overlap..." lines in Worth a look. "No way to Shenzhen booked" is a red bubble and also "Nothing booked to get from Hong Kong to Shenzhen on Dec 6." **Instead:** the grid bubble carries it and links to the check; the panel lists only what the grid cannot show.
2. **Repeating the header on every row.** On Tue Mar 9 (packed week, phone) all nine rows say "Tokyo" under a header that says "Tokyo". **Instead:** show a row's place only when it differs from the day's place, or name the venue.
3. **A disclosure that discloses nothing.** In WP-10a's day view, tapping a row revealed "Open details" and a "Travelers" line identical on every row. **Instead:** the row opens the details page.
4. **Losing the person's place.** Tapping a day chip on a phone reloads the page at the top. On the packed week the chosen day starts at the bottom edge, below the alert and Up next. "Back to the trip" returns to the first day, not the one you came from. **Instead:** keep position (rule 6).
5. **The loudest control is the one nobody wants.** On "Your trips", "Sign out" is the only filled button, and "New trip" is a plain link. **Instead:** rule 7.
6. **Urgent color for something months away.** On the packed week, 101 days out, the phone alert "3 things worth a look" uses the warning tint. **Instead:** the warning tint only for deadlines within 3 days (rule 5).
7. **A form that contradicts its own result.** On Share, after creating a viewer link for Maya, the form resets to Editor and Someone new while the text below says "as a viewer". **Instead:** the result replaces the form.
8. **Placeholder as label.** On Connect, the only label for the assistant name field is the placeholder "Name, like Jacob's Claude". It disappears as you type (WCAG 3.3.2). **Instead:** a visible label "Name", with the example as a hint underneath.
9. **Two names for one thing.** Checks are "Worth a look" in the panel, "Worth double-checking" on the page, and live under a nav item called "Deadlines". **Instead:** "Worth a look" everywhere, and the page title says "Deadlines and checks".
10. **Text too small to read in a taxi.** Grid bubble subtext ("leaves 12:55am", "5:25am, clocks +14h") is 11.67px. **Instead:** 13px minimum, and let the cell wrap.
11. **A time without its meaning.** Chicago shows "4:00pm Check in: Thompson Chicago" after a flight that departs at 5:00pm, as if you check in before you leave. Deadlines say "Sat Dec 5, 12:00am Shenzhen". **Instead:** "Check in from 4:00pm" placed after the landing on that day; "by the end of Fri Dec 4".
12. **Copy built from data without care.** "Your omoide Yokocho ends at 10:30pm" lowercases a proper name. "'Stay at Total (USD) $1,276.45'" is quoted while the stay next to it is not. **Instead:** never change the case of a title, and quote titles consistently or not at all.
13. **Meaning carried by color alone.** On the day strip, "needs a look" is a red dot next to a grey "something planned" dot, the same size and shape. **Instead:** a ring or a different shape, as well as color.
14. **Setup screens in the main nav.** "Connect" sits beside "Day by day" and wraps alone onto a second nav line on every phone screen. "Review inbox" stays in the nav when there is nothing to review. **Instead:** primary nav is Trip, Ideas, Add, Deadlines (Add for editors only); "Inbox (3)" appears with its count only while entries wait; Activity, Connect and Share go under "More". A quiet "Your trips" link above the trip name goes back to `/`. The Deadlines link carries one small count of things new to this person (WP-56): "Deadlines 3", named "Deadlines, 3 new" for screen readers. The pill shows at most "9+" (named "Deadlines, 9+ new"), so even in bold on the Deadlines page it fits the 320px row. New means an open deadline or an open check the person has not yet seen; opening the Deadlines page marks everything listed there as seen and the count goes away, and a new deadline or check brings it back. It is a quiet pill (soft background, normal text color, no animation), takes the warning color only when a new deadline is within 3 days (rule 5), is absent at 0, and never makes the nav wrap. Link visitors see no nav count, and a viewer who may not see deadlines gets none. "Inbox (3)" sits in the row only from 560px wide, where six targets fit with "Deadlines 9+" in bold and a three digit inbox count with more than 100px to spare. Below that, on every phone, it is the first link in the More panel, and More carries a small dot (6px, text color, placed in the corner of its 44px target so it takes no width) and is named "More, Inbox (3)" for screen readers. The row then holds five targets, with at least 10px to spare at 320 (column gap 16px from 410px, 8px from 361px, 4px from 341px, 2px below), so the nav never wraps on any platform's fonts, and the trip page's alert still leads with waiting entries.

## Owner decisions (Nov 27)

1. **Rows open a details page instead of expanding.** Approved. DESIGN.md's Event row says so, and rule 2 above applies.
2. **Home time stays as DESIGN.md has it:** small and secondary, after the local time, only where the place's zone differs from home. It is not added to rows where the zones match, and it is not removed from plan rows.
3. **The route line under the trip title is removed on desktop** (the UX lead's call, delegated by the owner). The Sleeping in row directly below it already says the route, with each city's nights, so the line repeated it (rule 3). Phones never showed it; the day strip's city bars carry the shape there.
