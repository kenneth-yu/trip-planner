# Getting a trip in

Importing should take minutes and never make a mess. Everything imported lands in the review inbox first. Nothing overwrites an existing item without a person approving it.

## 1. Quick add (phase 0)
The fallback for everything, and the way to fix imports.
* **Flight:** airline, flight number, date, from and to airports, local departure and arrival times. Duration is computed. Travelers and seats per traveler.
* **Stay:** property name, address or city, check in date and time, check out date and time (defaults 3pm and 11am, marked estimated), travelers. A check-out date in the details is used only when it falls after check-in and within 3 days of the calendar's check-out; otherwise the calendar's date stays and the entry says "The calendar dates and the check-out date in the details disagree."
* **Plan:** title, place, start and end local times.
* **Transfer:** from, to, start and end (train, ferry, border crossing, car).
* Optional, collapsed: confirmation code, phone, price, notes, deadlines.
* Times are entered as local times at that place. The zone comes from the airport or location. Never ask the user for a UTC offset.

## 2. Google Calendar (phase 2)
* OAuth with the read only calendar scope, requested only when the user picks this import.
* While the app is used by a handful of people, keep the Google project in testing mode with them added as test users. This avoids Google's verification review until the app goes public.
* The user picks which calendars and a date range.
* Map each event:
  * Timed events: use the event's start and end with their time zones.
  * All day events that look like stays: dates plus default check in and check out times, marked estimated.
  * Events whose title or description contains a flight number pattern (two letter or digit airline code plus 1 to 4 digits, for example "NH159", "CX 509") become flight candidates. Fill airports from the description or location when present (IATA codes, "JFK", "Haneda").
  * Events created from Gmail often have almost no details. Import what is there and mark them needs review.
  * **Gmail end dates.** Google's all-day end dates are exclusive, and the events Gmail creates for a booking run through the check-out day. So for an all-day event with `eventType: fromGmail` that spans 2 or more dates, the check-out day is the end date minus one day (Dec 10 to end Dec 14 is check-out Dec 13). A one-day Gmail event stays a plan. Every other event keeps its end date as the check-out day, because people who make their own event usually set the end to the check-out day. `eventType` is read only to map the event: it is dropped before the raw event is sealed, and is never stored.
  * **A check-out date in the details wins.** A labelled check-out date in the description ("Check-out: Tue Dec 15", "Checkout: Sun Dec 13, 11:00am") is used instead of the calendar's end, for every event type, with the year taken from the event's dates. If it is more than a day from the calendar's check-out, the date from the details is kept and the proposal says "The calendar dates and the check-out date in the details disagree."
  * **Lines are sentences.** A description is read line by line as well as sentence by sentence, so "Check-in: Sun Dec 13 after 3:00pm" and "Check-out: Tue Dec 15" on separate lines each give their own time (the check-out is estimated at 11:00, never the check-in's 3:00pm).
  * **Which dates to trust.** An explicit check-in or check-out in the details is trusted over a default (non-Gmail) event's dates, which are trusted over a Gmail event's dates. When two records for one booking disagree on a date, the inbox shows both and preselects the more trusted one (`Difference.preferred`); a record already on the trip with exact times counts as details.
* Keep the original event (title, description, location, times, calendar name, link) on the ImportedItem for reference.

## 3. .ics files and links (phase 2)
* Upload a file or paste an .ics URL. Covers Apple Calendar, Outlook and TripIt exports.
* Same mapping rules as Google Calendar.

## 4. Pasted or forwarded confirmation emails (phase 4, built in WP-33, WP-34 and WP-35)
* **Built.** The trip's "Bring in bookings" page (`/trips/[id]/import`, editors only) leads with "Paste a booking email or message": any booking text, an email body, its "show original" source, a message a friend sent, or text copied from a screenshot with Live Text or Lens (the page never reads the clipboard; the person pastes into a plain textarea). Then one file picker, "Or choose a file (.eml or .ics)", then a calendar link, then Google Calendar. One closed "Only these dates" disclosure, defaulting to the trip's dates, applies to calendar files and links; emails keep their own dates and go to the inbox for review. Both the paste and the file post to `POST /trips/[id]/import/email`, which checks the trip id, the same site and the session in the .ics route's order, caps the body while it streams, and hands a file to `importEmailFile` or text to `importEmailText` (`src/server/import/email-import.ts`). A file that starts with `BEGIN:VCALENDAR` or is named as a calendar goes to the existing `importIcsText` with its dates and rules; anything else, and a paste that starts with mail header lines, goes through `readEml`. The rest of a paste is read as plain text. No bookings found writes no batch and the page says so, with a link to add it by hand.
* Many booking emails include machine readable reservation data (schema.org `FlightReservation`, `LodgingReservation`, `EventReservation`, usually as JSON LD or microdata). Parse that first. It is reliable and needs no AI.
* If none is present, extract only what simple patterns can find reliably (flight number, dates, confirmation code, "free cancellation until ...") and show a prefilled form for the user to complete.
* Forwarding by email (a per user inbound address) is a later addition; pasting the email text or uploading the .eml file comes first.
* Code: `src/domain/import/email/` (contract in `types.ts`; `parseReservations`, `extractFromText`, `planEmailImport`), and `readEml` in `src/server/import/eml.ts`, the only file that imports `postal-mime`. All of it runs on the server.
* Structured data: JSON LD (`<script type="application/ld+json">`) only. Microdata needs an HTML parser and is left out until an email that needs it turns up.
* Flight zones come from the airports' IATA codes in the dataset, never from the offset in the email or the reader's zone. An unknown airport leaves a problem on the proposal ("Which airport does this flight leave from?"), as for calendar events.
* A cancelled reservation (`ReservationCancelled`, or a "has been cancelled" sentence in the text) makes no proposal. Removing the item stays a person's choice.
* A date without a year takes the year that puts it inside the trip's dates; if none does, the next such date on or after the email's sending time. A pasted "show original" source and an uploaded .eml carry their `Date:` header. A pasted body without headers (and an email without a readable `Date:`) has no sending time, so the time of the import stands in for it (Dec 4 decision). Every result still waits in the review inbox, so a wrong year is caught before it reaches the trip. The inbox entry's "Year assumed: 2026" line needs the year's origin carried in the sealed payload and is not built yet.
* The email itself is never stored: only what was extracted is sealed in `imported_items.raw`. Free text from the email never becomes notes. The one exception is the text fallback's `unparsed` list: at most 10 short booking sentences it could not read, with no link or address in them, are sealed so the inbox can show them. Nothing from the email is logged or put in a URL; pasted and uploaded emails are capped at 2 MB and share the per person `emailImport` rate rule.

## Review inbox
Each imported item shows:
* what it will become (type and title), with the type changeable
* the key fields in the same format as the day view
* a match, if it looks like something already in the trip, and the fields that differ, side by side
* actions: Add, Merge into match, Edit, Discard

Bulk actions: "Add all without conflicts".

## Matching and duplicates
An imported item matches an existing item when:
* **Flights:** same flight number and same local departure date. Times within 2 hours count as the same flight with a time difference to resolve.
* **Stays:** overlapping nights and a similar property name (normalize case, punctuation, common words like "hotel"), or a strong signal that it is the same booking: the same full street address (house number plus street name, after normalising: "528 Nathan Rd" is "528 Nathan Road"; building names, districts, postcodes and unit, floor or shop prefixes are never part of it, so "Tokyo 110-0005", "Shop 3" or "Floor 2" never match and "528 Nathan Road" is not "380 Nathan Road"), the same confirmation code or booking reference, or the same normalised property name (`sameBookingSignal` and `streetOf` in `matching.ts`, also used by the "Same booking, two records" check). A similar address on its own is not a match.
* **The same stay booking:** a stay that strongly matches one already on the trip reads "Looks like {stay}, which you already have." with "Same booking, keep the one I have" (discards the newcomer, logged as kept). Anything extra it brings (a check-in time, a code, a different date) is offered as "Update {stay}" with the changes listed. The record with fuller details (exact times, address, code) is the one offered first: when the newcomer is fuller, Update leads.
* **Plans:** same local date, overlapping times and similar title.

When matched records differ:
* If the difference is a per traveler field (seat, confirmation code) and the travelers differ, it is **not a conflict**. Merge as one flight with two travelers. (This is the NH159 case in the fixture.)
* If a shared field differs (departure time, dates), show both values and let the user choose. Never pick silently. (This is the CX509 case: 8:50am vs 9:00am.)

## Deadlines from text
Look for these patterns in descriptions and emails and propose a Deadline marked "check terms":
* "free cancellation until/before [date] [time]"
* "non refundable after [date]"
* "cancel or change by [time] [date]"
* "partial refund if cancelled before [time] [date]"

Resolve the zone from the item's location unless the text names one ("Japan time", "Shenzhen time"). If the date or time cannot be read with confidence, do not create the deadline; show the sentence in the review inbox so the user can add it.
