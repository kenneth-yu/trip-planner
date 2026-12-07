# Checks and deadlines

Checks are simple rules that run whenever the trip changes. Each finding is one plain sentence saying what is wrong and what to do. Each is phrased as the question it raises and answers it with one fast fix and one dismiss worded as the true answer (see "Fixes and dismissals" below, never a generic "This is fine"). Every flag the app shows can be dismissed (WP-60, "Dismissing tips and sleep warnings" below). A dismissed check stays hidden until the items involved change. Dismissals belong to the trip, not a person. Every key holds the version of each item involved, so editing one of them brings the check back. "Night with nowhere to sleep" involves every stay on the trip, so changing or removing any stay brings its nights back. "Records that disagree" has no item in its key: it stays hidden until the entry is decided in the review inbox, which removes the finding.

Checks run per viewer, using only the items that viewer can see (see `SHARING.md` for hidden items and busy blocks). Viewers only see checks if they can see deadlines.

**Your view only (WP-68).** Checks and deadlines run on the items you are on plus the group's (DATA_MODEL.md, Item), never on items only other people are on. Comparisons still only pair items that share a traveler, and a group item shares with everyone. A check or deadline on items only Lwin is on goes to Lwin's Deadlines, alert and counts, and shows on that item's page for anyone who opens it, because the item page runs checks in the view of the people on the item. A fix or a dismiss is accepted from any of these views. People with no traveler of their own see the whole visible trip, as before.

## Checks for v1

**Overlapping stays**
Two stays for the same traveler overlap by at least one night.
"Two stays overlap Dec 10 to 13: Cordis 555 Shanghai Street and 'Stay at Total (USD) $1,276.45'." Then the question: "Is one a duplicate?"

**Same booking, two records** (`likely_duplicate_stay`)
Two stays in the same city whose nights overlap and that share a strong signal (the same full street address, house number plus street name, after normalising; the same confirmation code; or the same normalised property name) are one booking, not two. A shared street, postcode, district, unit or floor on its own is not a signal.
"These look like the same booking: Cordis, 555 Shanghai Street." The overlap line is not shown for that pair while this line is open; after "They're different" the overlap comes back. The record offered to keep is the one with fuller details (booked first, then exact times, address and code).

**A stay that outlasts its city** (`stay_after_leaving`)
A stay continues past the start of a flight or transfer that leaves its city, on an earlier day than its check-out, and nothing brings the traveler back before the stay ends. Usually a calendar end date read one day late.
"Cordis, 555 Shanghai Street runs to Mon Dec 14, but you fly to Tokyo on Sun Dec 13." While it shows, the overlap for the same nights is not listed again (one fact, one place); marking it right brings the overlap back.

**Night with nowhere to sleep**
A night where the traveler is on the ground with no stay covering it.
"Nowhere booked for the night of Dec 8 in Shenzhen."
It asks only about nights you are on the trip: from your first tagged flight's landing to your last tagged flight's departure (WP-68). Someone who lands mid-trip gets no gaps before they land. While others have tagged flights, a traveler with no flights gets none. "Sleeping in" and "You need a place to stay" follow the same nights and use your stays only; nights outside your range show the group's stay plainly.
A flight still in the air at 11:30pm makes the night one on the plane only when it leaves on or before that date and lands on a later one, the same nights "On the plane" draws (WP-98). One that lands that evening leaves you on the ground where it lands, and one that leaves after midnight in its own zone leaves you where it starts, so the night asks for a bed like any other.
The night is named for the city you are in at 11:30pm that night. A flight counts as landed by then only when it both leaves and lands on or before that date, each in its own zone, so the night before an early-morning flight is spent in its departure city (WP-100): NH148 leaving Haneda at 3:30am Wed Dec 16 and landing 9:55pm Tue Dec 15 in New York leaves the night of Dec 15 in Tokyo, not New York. That holds when nothing earlier is known too (a view link that sees only that flight): with no landing and no stay before it, the night is in the next flight's departure city. A flight that leaves and lands the same evening leaves you where it lands.

**Hours with no place to be** (`no_base_gap`, WP-59)
A stretch during the trip, on the ground, when the traveler is not travelling and has no stay to be at. Bases are stays from check-in to check-out. Travel is a flight, train or other transfer plus the time to reach it (the stay's time to the airport, then 3 hours before an international flight, 2 before a domestic one, 1 before a transfer) and to get away from it (90 minutes after an international landing, 45 after a domestic one, 1 hour after a transfer). A window is from the end of one base or trip to the start of the next.
"8 hours with no room on Wed Dec 2: land at 5:25am, check-in from 3:00pm." With an estimated check-in or check-out: "Probably 8 hours with no room on Tue Dec 15: check-out at 11:00am, be at the airport by 7:55pm."
* Ending at a flight, the sentence says "be at the airport by {time}" (the airline's lead time) unless the stay has a time to the airport, and only then "leave for the airport around {time}", so it never calls the time to be at the airport a time to leave. While the check is open and shown on the trip page, that flight's airport tip ("Be at the airport by 7:55pm." or "Leave the hotel by ...") is left out there (`withoutRepeatedTips`), so the day card and Worth a look do not say the same thing twice; it comes back when the check is dismissed or fixed.
* Thresholds, in `src/domain/checks/no-base.ts` and nowhere else: `NO_BASE_CHECK_HOURS = 3` (a check in Worth a look, counted), `NO_BASE_TIP_HOURS = 2` (the bag storage tip, not counted, wording unchanged, only for its two shapes: landing before check-in, check-out before a flight). Under 2 hours, nothing. A window of 3 hours or more is the check's alone: the tip never repeats it, and stays quiet when a plan fills the window or the check is dismissed.
* It catches every shape with one rule: check-out then a late departure, a landing then a later check-in, a hotel switch in the same city, a train day with nothing booked at either end, a long layover outside the airport.
* Overnight windows (crossing local midnight, or including 11:30pm, the hour "Nowhere booked" looks at) belong to "Night with nowhere to sleep", not here. A window between stays in two different cities with nothing booked between them is held under "City change with no transport" while that line is open (one fact, one place). A dismissal hides only its own finding (WP-99): "Already sorted" on the city change brings the window back as this check ("Probably 3 hours with no room on Sun Dec 6: check-out at 11:00am, check-in from 2:00pm."), and "I have a plan for it" on this check leaves the city change showing. The window is never lost with the city change. Between two cities it is dropped only when the city change's rule (below) finds a connecting move inside the gap, from the first stay's check-out to the second stay's check-in. However the city change goes away (a move outside the window, a dismissal), the window shows if it is long enough. A stay's base starts when you reach its city: at your first arrival into that city after check-in time, or at check-in when you are already there (the first move during the stay leaves the city, or none arrives). A day trip out and back later in the stay does not move it. With a train to Shenzhen at 4:00pm after the 2:00pm check-in, the window runs from check-out to an hour before the train ("Probably 4 hours with no room on Sun Dec 6: check-out at 11:00am, leave for the station around 3:00pm."). With a train at 2:30pm that is 2 hours 30, under the 3 hour check.
* No check when plans the traveler is on, and the person can see, fill at least 80 percent of the window. A stay inside the window (a day room) is a base, so it splits the window.
* Per traveler: each traveler's own items plus the group's, inside their time on the trip (first tagged landing to last tagged departure). A stay only Jacob is on makes no window for Kenny. A window two travelers share is listed once. Hidden items are not in the projected view, so a hidden plan never clears a viewer's check and is never named, and a hidden stay never shapes a window.
* Its key holds the two items the window sits between, so changing either asks again.
* Two back-to-back bookings at one hotel are not a window (WP-121). They are one when a stay's check-out day is the next stay's check-in day, they are the same property (the same normalised property name or the same street address, `sameProperty` in `src/domain/places/property.ts`, which `likely_duplicate_stay` also uses), their cities are not two different readable cities (a quickly typed extra night with no readable city still matches by property), the same travellers are on both in the view being worked out (a booking with no travellers is everyone's, so it matches one tagged with every traveller), and no flight or transfer that a traveller on both is on, and that you can see, leaves the first stay's city on the check-out day (local, from the start of that day) and before the next booking's check-in, unless a move back into the city follows it that same day. A move after the next check-in leaves that booking, not the first one, so it counts only when the next booking's city can't be read: an extra night or a day room with a flight home that evening is still one stay. A move within the city, such as a taxi within the city when its destination can be read, does not count; when neither booking's city can be read, any move does. A move hidden from you is as if it did not exist. The gap is worked out per traveller, so a traveller on both bookings gets no window between them, and a traveller on only one keeps their own windows. The whole-trip view (people with no traveller of their own) needs exactly the same travellers on both. View link visitors never learn who is on which item, so for them two bookings are never one stay and the window is asked about as before. Different hotels, two different readable cities, or a night between the bookings are asked about as before. `sameHotelHandovers` in `src/domain/time/days.ts` is the one rule; the gap check, the tip and Day by day all use it.

**A stay with no readable city** (`stay_city_unknown`, WP-96)
A confirmed stay (not one in "Not sure yet") whose city cannot be read from its place: no city is set and the address and name resolve to no city. Stays whose place is already flagged as unsure get "Unsure place" instead. The stay still fills its nights in "Sleeping in" under its own name, in a neutral colour with a muted outline, linking to the stay; Trip at a glance and the day strip draw its nights with a neutral bar. It is listed after the booking problems, since the zone is known and no times change. City-states and special regions whose name is the city people use (Hong Kong, Macau, Singapore) resolve to that city, so "…, Kowloon, Hong Kong" is Hong Kong.
"We can't tell which city Kestrel Hotel is in. Add the city so it shows in the right place."

Editing a place never drops a city that still applies: when the stay had a city and the new address resolves to no city but to that city's time zone, the city is kept (`keptCity`, applied by the edit form and by `changeItem`). Otherwise the city is left empty and this check asks for it.

**Different airport for the next flight**
A flight lands at one airport and the next departure in the same city leaves from another.
"You land at Haneda on Dec 2 but fly out of Narita on Dec 5."

**City change with no transport**
Consecutive stays are in different cities with no flight or transfer between them.
"Nothing booked to get from Hong Kong to Shenzhen on Dec 6."
Whether a move connects the two stays is one rule, `moveBetweenStays` in `src/domain/checks/move-between.ts` (WP-116). The gap check above uses the same rule with its own window. The rule asks whether a booked move gets you from the first stay's city into the second stay's city for the second stay:
* Moves count from the first stay's check-in to the second stay's check-out. So a train before the 11:00am check-out counts, and so does a flight that lands after check-in time.
* Your own moves are followed in time order from the first stay's city: each one that leaves where you are takes you where it arrives. A move that arrives somewhere that can't be read (a taxi to "Asakusa" or "Kowloon", a flight to an airport code we don't know) leaves you where you were, so it never makes a later booked move look missing. That stops applying once you have reached the second stay's city before the moving day: a move from there to somewhere that can't be read (a train back to "Lo Wu" on Dec 8) leaves you anywhere, so the day trip is not the move. From anywhere, the next move that leaves the first stay's city puts you back on the way, so the Dec 10 train to Hong Kong still covers the change. No other move does: after that day trip, a Dec 9 train from Guangzhou to Hong Kong does not cover it, and a Dec 9 taxi from Shenzhen to "Futian" puts you back in Shenzhen, not in Hong Kong. One narrow case still shows the line although the move is booked: arriving in the second stay's city a night early (a train to Hong Kong on the evening of Dec 9, before the Shenzhen check-out) and then taking a local taxi there to somewhere that can't be read ("Kowloon") that evening. "Already sorted" answers it. A connection through Taipei counts. The change is covered when you end up in the second stay's city.
* Following stops at the first move that leaves the second stay's city at or after its check-in, since by then you must already be there.
* So a round trip never counts as the move, whichever stay it falls in. A train from Shenzhen to Guangzhou and back on Dec 7 leaves "Nothing booked to get from Shenzhen to Hong Kong on Dec 10." showing. So do a day trip to Hong Kong and back during the Shenzhen stay, and a day trip from Hong Kong to Shenzhen and back on Dec 11.
* A move booked only for others counts only as one direct move between the two cities (WP-101): booked, confirmed and visible to you. Other people's legs are never chained into a journey. Their moves to somewhere that can't be read follow the same "you could be anywhere" rule, so Kenny's booked day trip to Hong Kong and back to "Lo Wu" on Dec 8 does not clear Lwin's Dec 10 line. A move that is not booked, is Not sure yet, or is hidden from you never counts.
* The line names the leg that is really open (WP-120, `openLeg` in the same file). Usually that is the first stay's city to the second's. When one of your moves took you out of the first stay's city one way to somewhere readable, and your booked moves after it still go from the first stay's city to the second's, the open leg is the way back: a one-way train from Hong Kong to Shenzhen on Dec 12, with the Dec 13 flight to Tokyo booked, reads "Nothing booked to get from Shenzhen to Hong Kong on Dec 13." and asks "How are you getting to Hong Kong?", and its fixes add a move from Shenzhen to Hong Kong. The date is still the second stay's check-in day. Only moves you can see are followed, so a hidden move never names a city. When you could be anywhere, or nothing booked goes on from the first stay's city, the line names the two stays' cities as before.
* A transfer's from and to are read from its own place: the city typed, then the address and name, through the same place reading as stays. So "Shekou Cruise Center, Shenzhen" is Shenzhen. If one of your own moves still has an end that can't be read ("Lo Wu", "Kowloon", a ferry with no from or to), it keeps covering the change. That holds when it falls on the moving day (from the start of the first stay's check-out day to the end of the second stay's check-in day) and any end that can be read is the right city. An unreadable end never makes two places the same city; it only means the move may be the connection. This does not apply to moves booked for others.

Two places are in the same city when both cities are known and their names match, ignoring case, accents and extra spaces (`sameCity` in `src/domain/time/places.ts`, WP-117; the airport lookup by city uses the same normaliser). An unknown city is never the same as another city, and never a different one. There are no aliases: "Kowloon" is not "Hong Kong" and "NYC" is not "New York". The checks, the travel smarts, the day order, the trip grid's missing transfers, the ideas page's city zone, the sleep plan and the personal view all compare cities this way.

**Records that disagree**
Two sources for the same item disagree on a shared field (from the review inbox, if not resolved).
"Two records for CX562 disagree on departure: 8:50am and 9:00am."

**Late arrival at a hotel**
On a stay's check in day, the last flight or plan before you would get there ends after the hotel's late arrival cutoff (when one is recorded). Count a flight as ending 90 minutes after landing, for immigration and bags. The fix is either checking in earlier in the day or telling the hotel, so say both.
"Your head spa ends at 10pm and Hotel Kikyo asks to be told about arrivals after 9pm. Let them know, or make time to check in first."
It warns only when you cannot check in first (WP-97). You are free to check in from the later of check-in opening and your last arrival into the stay's city that day, in the stay's zone (a flight's landing plus 90 minutes, or a transfer's end). An arrival is a journey from outside the stay's city (from another zone when the stay's city is unknown), so a taxi within the city is not one; a journey with no known start counts, so a late arrival is never missed. Only a journey that sets off before that plan starts counts: a train that gets in after the plan has started still means you can't check in first, but a taxi to the hotel that leaves during or after the plan is not that arrival. If you have at least 30 minutes free (`CHECK_IN_WINDOW_MS`, about the time to drop bags at the desk) before the first plan that ends after the cutoff, there is no warning: on the December trip check-in opens at 3pm, you landed at 5:25am and the head spa starts at 6:30pm, so it is quiet. It still warns when a flight gets you out of the airport after the cutoff, or when plans run with no such gap from your arrival until after the cutoff. Once the check-in day is over in the stay's zone (and you are out of the airport, for a landing after midnight), the line goes.

**Nothing for what is over (WP-97).** A check about a moment goes once that moment has passed for the viewer: late arrival when the check-in day ends, tight and risky connections and an airport switch when the next item starts, hours with no place to be when the gap ends (the next stay or journey starts), a plan outside the trip's places, a wrong time or a busy overlap when the plan ends. Checks about the records themselves stay until fixed or dismissed, even after the trip: overlapping stays, the same booking twice, a stay that outlasts its city (each a wrong record that still feeds the grid and Where you'll sleep), nowhere to sleep and a city change with no transport (the sleep plan and the grid's travel row draw these from the trip, not from the check, so the line keeps a way to answer them), records that disagree (decided in the inbox), an unsure place and a stay with no readable city. The checks are given `now`; they never read the clock.

**Plan outside the trip's places**
A plan happens in a city where the traveler is not at that time.
"Marlowe Tailor is in Hong Kong, but you are in Shenzhen at 5pm on Dec 7."

**Tight connection**
Less than a fixed buffer between landing and the next timed item (default 2 hours for anything after an international arrival, 1 hour after a domestic one).
"You land at 1:25pm and your next plan is at 2:30pm. That may be tight after immigration."

**Wrong time of day** (travel smarts)
A plan whose title says dinner, drinks, a show or a concert starts at 6:30am or earlier (breakfast, brunch or lunch at 4:00am or earlier), or a plan lands in the small hours when the same clock time in the traveler's home zone would be a normal waking hour. One tap fixes it ("Change to 6:30pm", "Use New York time"), keeping the plan's length.
"Dinner at 6:30am? Did you mean 6:30pm?"

**Risky connection** (travel smarts)
Under 60 minutes between flights on one booking at an international hub (under 90 for a change of terminal), under 3 hours between flights on separate bookings (only shown to people who can see booking details), or under 4 hours when the second flight leaves from a different airport in the same city.
"Tight: 55 min to change planes at HKG."

**Back-to-back bookings at one hotel** (tip `same_room`, WP-121) is a tip, not a check: "Back-to-back bookings at Hotel Kappa Ueno: ask to keep the same room." (the next booking's property name, else its title), under that booking's check-in row on the trip page and its item page, with Why? ("One booking usually checks out at 11:00am and the next usually checks in from 3:00pm on Tue Dec 15.", "usually" only for an estimated time, then that most front desks can keep you in the same room or merge the bookings if asked). There is one tip per handover, so three bookings in a row get two. It follows the rule above in the person's own view: a traveller on both bookings gets it, and an editor with no traveller of their own gets it only when both bookings are for exactly the same travellers. It is built from the person's projected view, so when either booking is hidden from them there is no tip and nothing that names or counts the other booking: the view is the same as if that booking did not exist, apart from the Busy entry a "Show as busy" booking already gives. Like every tip it is for editors only, dismissed with Got it for that person, and turned off with Hide tips like this ("Back-to-back booking tips are off. Turn them back on in Account."). Viewers on both bookings getting it is WP-122. Like other tips it is not listed on Deadlines; once dismissed it shows only in that page's Hidden group, with Show again.

The sleep tip (jet-lag window, travel smarts item 13) is a tip, not a check: a flight of 7 hours or more crossing 5 or more zones, a window from the later of 2 hours after takeoff and 8:00pm destination time to the earlier of 90 minutes before landing and 6:00am destination time, shown only when it lasts 3 hours or more and starts at night. It is general guidance, not medical advice.

Both are ordinary checks: warning color, a worded dismiss for the whole trip, a "Why?" explanation, and a place in Worth a look. Travel tips (leave the hotel by, bag storage, back-to-back bookings) are separate: secondary color, a per person switch and per kind off switches in the Travel smarts section on `/account#travel-smarts` (only kinds that have tips are listed), shown only to editors, never to viewers or view links, and never a replacement for a check.

Leave out of v1: visa and entry rules. They change and depend on nationality. Do not generate advice about them.

## Fixes and dismissals

Editors only (viewers and view links see the sentence and nothing to press, and no question). Buttons use the quiet outlined style, never filled. Fixes come first, then the dismiss. The pure builders are in `src/domain/checks/actions.ts` and each kind is unit tested.

| Kind | Question | Fix | Second fix | Dismiss |
|---|---|---|---|---|
| Overlapping stays | Is one a duplicate? | Delete {B}, one tap, with Undo | Delete {A} | Both are right |
| Same booking, two records | | Keep {A}, one tap (deletes the other), with Undo | | They're different |
| Stay outlasts its city | | End it on {Dec 13}, one tap (check-out that day at 11:00, estimated), with Undo | | That's right |
| Nowhere to sleep | | I'm staying here: {stay}, one tap (adds you to a stay you can see but are not on that covers the night there), with Undo (WP-68) | Add a stay (Add, stay, city, check in and out filled) | I have somewhere |
| City change, no transport | How are you getting to {to}? | Add a train or bus (transfer, from, to, date) | Add a flight | Already sorted |
| Different airport | | Add a transfer (airport to airport, date of the next flight) | | That's planned |
| Records that disagree | | Pick the right one (the inbox entry) | | Decide later (hidden until the entry is decided, which clears it) |
| Late arrival | | Edit check-in (check in time focused) | | I told them |
| Plan outside places | | Change the date (date focused) | | That's right |
| Tight connection | | Move {plan} later (start time focused) | | I'll make it |
| Busy overlap | | Change the time (start time focused, the visible item only) | | Both are right |
| Unsure place | | Fix the place (place focused) | | That's right |
| Stay with no readable city | | Edit place (place focused) | | I know where it is |
| Wrong time | | Change to 6:30pm (one tap, as before) | | That's right |
| Risky connection | | Change the plan (start time focused) | | I'll make it |
| No place to be | | One fix per time field, both opening Edit with that time focused: Set the real check-out (or check-in) time when it is estimated, otherwise Ask for a late check-out (or an early check-in). Estimated ones come first | Add a day room or lounge (Add, stay, city, the day and the window's times filled); Add a plan (Add, plan, city, day, start filled). At most four, in that order | I have a plan for it |

* B in "Delete {B}" is the stay with fewer details (booked, codes, deadlines, notes, a place, late arrival or airport time), then the later created. A stay that is booked is never offered when the other is not. Titles in labels are cut at 32 characters.
* Two kinds of fix. A one tap fix (`apply`) changes data through a server action and only when it has Undo: the delete goes through the normal delete path (activity `deleted`), and the line then says "Deleted {B}." with Undo, which uses the normal undo. "End it on {Dec 13}" goes through the normal update path (activity `updated`) and says "{Stay} now ends Dec 13." with Undo. Every one tap fix and its Undo revalidate the whole trip page, so Sleeping in, the grid and the other lines update at once. The wrong time fix keeps its own flow ("Time changed."). A link fix opens Add or Edit with fields filled and `focus=` naming the field to focus; nothing changes until the person saves.
* The server re-derives the finding by its anchor, checks the person can edit and that the fix still exists on a finding that is showing now. If anything changed since (an item edited or deleted, the check dismissed), nothing is done and the line says "That changed since. Nothing was done."
* Only items the person can see are ever named or deleted. A hidden item is never in a label or link, and "I'm staying here" never offers a stay hidden from you.
* "I'm staying here: {stay}" goes through the normal update path (activity `updated`), adds only your own traveler, and says "You're staying at {stay} now." with Undo. A stay that then lists every traveler is stored as the group's.
* "I'm staying here" is offered only in your own view, never on another traveler's nights or item page, and the join is read inside the item lock (WP-72).
* The same component (`check-actions.tsx`) is used by the trip page panel, the Deadlines page and the lines under rows.

## Dismissing tips and sleep warnings (WP-60)

* Travel tips (leave by, bag storage, sleep on the plane, back-to-back bookings) and the Where you'll sleep warnings and hints (arriving overnight or early, leaving before the front desk opens, a long wait after check-out, a night on the plane, landing the same day or the day before) are advice to one person, so "Got it" hides them **for that person only**. It is an outlined 44 px button on the line, next to "Why?". Viewers can dismiss their own sleep warnings; tips only ever reach editors.
* Tapping it shows "Hidden. Undo" in place for 10 seconds (focus moves to Undo), then the line is gone and the page refreshes, so the next hint takes its place and "and N more" counts again.
* A dismissal is stored against the flag's key. A tip's key holds the flight and stay ids with their `updatedAt` (`tipKey`); a sleep warning's key is its kind, the flight's id and `updatedAt`, and the nights it is about (`sleepWarningKey`). Change a time and the advice can come back; nothing else brings it back.
* "I have somewhere" on a Nowhere booked night is the trip's answer for that night: the Where you'll sleep plan treats a night whose `nowhere_to_sleep` check is dismissed as covered (`sleepPlan`'s `settled`, fed by `loadSleepPlan`). The night leaves "You need a place to stay", its stretch, Night by night, the grid's bed mark (the view link's grid too, keyed on the visitor's own view so a stay hidden from them changes nothing) and the phone overview's "Nowhere booked"; with every night dismissed the panel goes. `buildTripGrid` takes the plan as a required argument, so no caller can build one without the dismissed nights. Show again brings the night back. The key holds every stay's id and `updatedAt`, so adding or changing a stay asks again.
* `src/domain/attention/dismiss.ts` holds every check, tip and sleep warning kind with its dismiss words and the line the Hidden group shows. A test walks every kind and fails, saying what to add, when one has none, so a new kind cannot ship without a dismiss.

## Hidden on the Deadlines page (WP-60)

* At the bottom of the Deadlines page, a folded "Hidden (3)" group lists the dismissed checks the person can see ("Hidden for everyone on this trip." with who and when) and their own dismissed tips and sleep warnings ("Hidden for you."), each with "Show again" (checks: editors only). It is the only place they appear.
* Both lists are computed from the person's own projected view, so a flag about an item hidden from them never appears in the list or its count. Someone else's dismissed tips never appear.
* A viewer who may not see deadlines still sees their own hidden sleep warnings there.

## Deadlines view

* Shows every deadline the viewer can see, sorted by time.
* Each line: what happens, and how long until it happens. "Hotel Kikyo Asakusa becomes non refundable in 2 days."
* Under it, the exact time in the place it applies, and in home time if different: "Sat 11:59pm Tokyo (9:59am Sat New York)".
* Warning color only within 3 days. Passed deadlines fold into "Passed" at the bottom.
* Parsed deadlines not yet confirmed show "Check the booking terms" beside them.

## Where deadlines and checks also appear
* **Now screen:** before the trip, any deadline within 7 days and any open check, at most three lines, with a link to see all.
* **Timeline:** a small marker at each deadline's moment.
* **Item details:** the item's own deadlines.
