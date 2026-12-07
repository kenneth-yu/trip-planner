# Sharing, accounts and visibility

Sharing has to be the easiest part of the app. One tap to share, nothing to explain.

## Signing in
* Google, Apple, or a one time email link. No passwords.
* Signing in never asks for calendar access. Calendar access is requested separately, only when someone chooses to import from Google Calendar.
* After sign in from an invite, the person lands directly on the trip.

## Roles

**Owner** (exactly one)
* Everything editors can do
* Invite and remove people, change roles
* Turn the view link on or off, rotate it, choose whether it shows deadlines
* Choose whether viewers see deadlines
* Rename the trip, transfer ownership, delete the trip

**Editor** (signed in)
* Add, change, delete items they can see
* Import from their own calendar or emails into the review inbox, and approve inbox items
* See sensitive fields on items they can see, except other people's confirmation codes and booking references: each person sees only their own (see below)
* See deadlines and checks
* Open Settings and manage travelers: add, rename, link a traveler to a member who has none, and remove a traveler who is on no item

**Viewer** (invited and signed in, or anyone with the view link)
* See Now, Trip (day by day) and Timeline
* See deadlines only if the owner allowed it (separate switches for invited viewers and for the view link)
* Never see sensitive fields
* Cannot edit anything. An invited viewer changes only their own settings: their tip and sleep warning dismissals (Got it, Undo, Show again), that they have seen the one-time tips intro, and their own travel tip switches, which apply to all their trips (Hide tips like this on one trip turns that kind off on every trip, as on Account). The only tip a viewer gets is the back-to-back bookings one, when they are a traveller on both bookings (WP-122), so Hide tips like this works for that kind only, whether or not the tip is showing for them now. The server refuses any other kind and a Got it for any flag not computed for them; Undo and Show again delete only the person's own dismissal row, whatever anchor is posted. Nothing is ever written for anyone else or for the trip.

Inviting is owner only in v1.

Settings: the owner decided that editors can open Settings and manage travelers, because the person adding Maya to a train is often the editor. Only the owner renames or deletes the trip, and only the owner manages members and roles. Viewers and view link visitors get the same not found answer as for a missing trip, from the page and from every action. A traveler cannot be removed while any item lists them or gives them a seat. The refusal names only items the requester can see; when everything left is hidden from the requester it says only that the traveler is still on something, with no title and no count.

## Invites
1. Owner taps Share, picks a role (editor or viewer) and, optionally, which traveler the person is, then creates an invite link and sends it however they like. The app never sends email.
2. Whoever opens the link signs in (an account is created by signing in) and is added to the trip with that role, then lands on the trip.
3. A link works once and expires after 7 days. It is shown once; the owner sees pending invites without the link, can revoke them, and makes a new link instead of re-sending.
4. Opening a link never changes the role of someone already on the trip.
5. The owner can pick a person from "People from your trips" instead of making a plain link. The list holds only people who are members now of a trip the owner is a member of now, minus the owner and minus this trip's members. It shows names only (no emails, trip names, counts or dates), sorted by first name, then full name, then a keyed hash of the id, so order never reflects trip history. A person whose account name is an email address is not listed. Picking a name makes exactly the same single-use link as "Create invite link", not bound to that person, and adds nobody to the trip; "Send this link to Jacob." is only text. The button carries an opaque keyed token, never a user id, and the server re-derives the list on every pick and refuses anything outside it with the same text as a bad id.

## The view link
* One switch: "Anyone with the link can see this trip", on the Share page, owner only.
* Opens straight to the Now screen. No account needed. A visitor never reaches the inbox, checks or member names beyond first names, whichever switches are on.
* A visitor never learns who is on which item (owner decision, WP-68). `projectTrip` sends link visitors every item they can see with no travelers on it, so each shows as the group's: no first names on an item, no per-person lines and no "Staying at" row. Two back-to-back bookings at one hotel stay two rows for them, a check-out and a check-in, and are not treated as one stay anywhere in their view, since that would tell them both bookings are for the same people (WP-121). Members, including invited viewers, still see who each item is for.
* Only a hash of the link is stored, so the link is shown once, when the owner turns the switch on or makes a new link. Turning the switch off and on again makes a new link; the old one stays dead.
* "Make a new link" replaces the old link atomically; the old one stops working on the next request.
* A turned off, replaced, unknown or malformed link all show the same page: "This link no longer works. Ask whoever sent it for a new one."
* Its own "Show deadlines" switch, off by default.
* Visitors see the trip in their device's time zone as the home reference, shown as "your time". The zone comes from a short lived cookie set by the page, parsed as an IANA zone, never stored; without it the page leaves "your time" out.
* "Viewers see deadlines" is a separate switch for invited viewers; neither switch changes the other.

## Confirmation codes are personal
* A code stored for one traveler is seen only by the member linked to that traveler. Not the owner, not other editors.
* A code shared by the whole booking (one Airbnb code for the group) is seen by the members who are travelers on that item; if the item is tagged to no one, by every member who is a traveler on the trip.
* A traveler with no account (a child, a friend who never signs up): their code is seen by the member who added it, and passes to the owner if that member leaves or deletes their account.
* A member who leaves the trip or deletes their account takes their own codes with them: their traveler's codes, and a shared code no other member holds, are deleted, not handed to the owner. Their seat and other details stay. The codes also go from the trip's history, so Undo cannot bring them back.
* Taking someone off an item keeps their code. It stays visible only to them and is deleted with the item, or when that traveler is removed from the trip. A kept code alone never stops a traveler being removed. Nothing tells the editor who untagged them, because that would hint that a code exists.
* Marking an item not booked clears the booking details you can see and keeps the codes you cannot see. It is never refused.
* Undo never brings back a code that has since been deleted, unless it is your own.
* Viewers and view link visitors never see codes, as before.
* Someone who cannot see a code sees no code field and nothing that hints a code exists. The edit form is the exception: in place of the field it says "Lwin's code is kept. Only Lwin can see it.", and saving keeps the code as stored.
* On an item with several travelers, a code typed into one person's field is that person's; the same code typed into every field is the booking's shared code.
* In the review inbox an imported code is seen by the person who imported it and by the traveler it belongs to.
* Seats, phone, price and booking site stay visible to all owners and editors.

## Hidden items
Each item has a visibility:
* **Everyone on the trip** (default)
* **Only me**
* **Specific people** (the creator picks members)

Rules:
* Hidden means hidden from everyone not chosen, **including the owner**. Otherwise a surprise for the owner is impossible.
* The creator can choose **Show as busy**. Others then see a plain "Busy" block at that time, with no title, place or details.
* Checks never reveal hidden items to people who cannot see them. If a visible item overlaps a hidden busy block, others may see "You have something else at 7pm" at most. If the hidden item is not shown as busy, it is ignored entirely in their checks.
* Hidden items are left out of counts, the calendar feed, the view link and activity history for people who cannot see them.
* If the creator leaves the trip, their hidden items are removed from the trip (ask them first).

## What the server sends (enforce in one place)
Write a single function that takes the requester (user and role, or view link) and returns the items, fields, deadlines and checks they may see. Every endpoint, page and feed uses it. Test it directly with cases for each role, hidden items, busy blocks and both deadline switches.

## Security basics
* Invite and view link tokens: at least 32 random bytes, sent once, stored hashed.
* Rate limit invite acceptance and view link access.
* All write endpoints check role on the server.
* The view link page is marked noindex.

## Later, not v1
* Letting editors invite
* A calendar subscription feed per member (respects visibility). This is phase 3 in `PHASES.md`.
