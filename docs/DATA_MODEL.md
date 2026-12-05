# Data model

Field names are suggestions; keep the meaning. All ids are random (UUID or similar), never sequential.

## User
* `id`
* `name`
* `email` (unique)
* `homeZone` (IANA zone, suggested from browser on sign up)
* `showHomeTime` (boolean, default true)
* `createdAt`

Sign in methods are handled by the auth library's own tables.

## Trip
* `id`
* `name`
* `ownerId` (User)
* `viewersSeeDeadlines` (boolean, default false). Applies to invited viewers.
* `createdAt`, `updatedAt`

Start and end dates are derived from items, never stored.

## Membership
* `tripId`, `userId` (unique together)
* `role`: `owner` | `editor` | `viewer`
* `createdAt`

Exactly one owner membership per trip, matching `Trip.ownerId`.

## Invite
* `id`
* `tripId`
* `role`: `editor` | `viewer`
* `travelerId` (optional; the trip's traveler the invitee becomes, set null if that traveler is deleted)
* `tokenHash` (store a hash, never the raw token)
* `createdBy` (User)
* `expiresAt` (default 7 days)
* `acceptedAt`, `acceptedBy` (nullable)
* `revokedAt` (nullable)

## ShareLink
* `tripId` (one active link per trip)
* `tokenHash`
* `enabled` (boolean)
* `showsDeadlines` (boolean, default false)
* `createdAt`, `rotatedAt`

Rotating creates a new token and invalidates the old one immediately.

## Traveler
People on the trip, who may or may not have accounts (a child, a friend who never signs up).
* `id`
* `tripId`
* `name`
* `userId` (nullable, link when they join)

**Time on the trip is derived, never stored (WP-68).** A traveler's range runs from their first tagged flight's landing to their last tagged flight's departure. A traveler with no tagged flights is on the whole trip. With only one tagged flight, place decides whether it is the way in or the way out: it is the way in when it lands where the trip's other items are after it, and the way out when it leaves where they are before it. When that doesn't settle it, the city of any other item is tried, and only then the trip's midpoint. The range is worked out after `projectTrip`, from the flights the reader can see, so a hidden flight never sets anyone's range. There is no joins or leaves field and no settings step.

## Item
* `id`
* `tripId`
* `type`: `flight` | `stay` | `plan` | `transfer`
* `title` (for flights, generated from flight number if empty)
* `start`: `{ at: UTC instant, zone: IANA }`
* `end`: `{ at: UTC instant, zone: IANA }`
* `startIsEstimated`, `endIsEstimated` (booleans, for defaulted stay times)
* `location` (name, address, optional coordinates). Flights use `fromAirport` and `toAirport` instead.
* `travelerIds` (list of Traveler). Who is on it, never who can see it.
  * An empty list means the group. Stays and plans saved with every traveler ticked are stored empty, so they stay the group's when someone joins later. That includes a solo trip, where a new stay or plan is stored empty. A save that left a removed traveler off keeps its exact list. Flights and transfers store the exact list.
  * A stay or plan is also the group's when it lists every traveler present at its start. While anyone has tagged flights, a traveler with no flights does not count for this.
  * A flight or transfer is the group's only when the list is empty.
  * A member's own view (WP-68) is the items they are on plus the group's. Everything else they can see is a line, not a card. This is a view, not a permission (`src/domain/people/personal.ts`).
* `visibility`: `everyone` | `only_me` | `specific`
* `visibleToUserIds` (list, used when `specific`)
* `showAsBusy` (boolean, default false; when hidden, others see a "Busy" block)
* `status`: `confirmed` | `needs_review`
* `notes` (plain text)
* `createdBy`, `createdAt`, `updatedBy`, `updatedAt`

### Flight fields
* `airline`, `flightNumber`
* `fromAirport`, `toAirport` (IATA codes)

### Stay fields
* `propertyName`, `kind` (`hotel` | `rental` | `other`)

### Sensitive fields (never sent to viewers or share link visitors)
Stored per traveler where it differs between travelers:
* `confirmationCode`, `bookingReference`
* `seat`
* `phone`
* `price` (amount and currency)
* `bookingSite` (for example "Priceline trip 157 845 216 25")

Suggested shape: `ItemPrivate { itemId, travelerId (nullable), addedBy (nullable User), confirmationCode, seat, ... }`. Two travelers on the same flight are one Item with two ItemPrivate rows.

`confirmationCode` and `bookingReference` are personal (WP-69): a row's codes go only to the member linked to its traveler, a shared row's (null `travelerId`) to the members on the booking, and a row for a traveler with no account to `addedBy`, the member who saved it (the trip owner once that member is gone). `addedBy` is stored as a plain column (`item_private.added_by`, set null when the account is deleted) and is never sent to a client. Each traveler has one row per item: codes kept for someone the last editor could not see are folded into that traveler's row, and reads fold older split rows (`oneRowPerTraveler`). A row can name a traveler who is no longer on the item: untagging keeps their codes and notes for them alone until the item is deleted.

## Deadline
* `id`
* `itemId`
* `kind`: `free_cancellation` | `partial_refund` | `change` | `other`
* `at`: `{ at: UTC instant, zone: IANA }`
* `consequence` (short text: "Non refundable after this", "First night charged")
* `source`: `manual` | `parsed` (parsed ones show "check terms" until a user confirms)
* `confirmedBy` (nullable)

## ImportBatch and ImportedItem
* `ImportBatch { id, tripId, userId, source: google_calendar | ics | email | manual, createdAt }`
* `ImportedItem { id, batchId, raw (original data, kept for reference), proposed (an Item shaped object), matchItemId (nullable), differences (list of field level disagreements), state: pending | approved | merged | discarded }`

## CheckDismissal
* `tripId`, `checkKey` (stable key for that specific finding), `dismissedBy`, `dismissedAt`
* A deadline marked done (WP-56) is a row here too, with `checkKey` = `deadline|<deadline id>`. It hides the deadline for everyone on the trip until Undo deletes the row.

## AttentionSeen (WP-56)
* `tripId`, `userId`, `seenKey` (a deadline id or a check anchor, nothing else), `seenAt`. Primary key is all three of the first.
* One row per person per thing they have seen on the Deadlines page. It drives the "new to you" count on the nav and holds no title or text. It is per person, deleted with the trip, with the member when they are removed, and with the account.

## FlagDismissal (WP-60)
* `tripId`, `userId`, `flagAnchor` (16 hex of SHA-256 of the trip id and the tip's or sleep warning's key, nothing else), `dismissedAt`. Primary key is the first three.
* One row per person per tip or sleep warning they tapped "Got it" on. It hides that flag for them only; the key holds the items' versions, so a changed time brings the flag back under a new anchor. Deleted with the trip, with the member when they are removed, and with the account.

## Activity
* `id`, `tripId`, `actorId`, `at`
* `action` (`created`, `updated`, `deleted`, `imported`, `merged`, `invited`, `role_changed`, ...)
* `itemId` (nullable)
* `before`, `after` (JSON, sensitive fields removed for anyone not allowed to see them when displayed)

Activity on a hidden item is only visible to people who can see that item.
