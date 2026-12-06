import { defineMachine } from "./machine";

export type GmailSyncEventState = "Unseen" | "Waiting" | "Added" | "Already" | "Discarded" | "Cancelled";
export type GmailSyncEventEvent = "entry" | "alreadyThere" | "approved" | "discarded" | "changeKept" | "changed" | "cancelled" | "itemGone";

export const machine = defineMachine<GmailSyncEventState, GmailSyncEventEvent>({
  name: "gmail-sync-event",
  title: "A Gmail booking event synced into a trip (per person, per trip)",
  initial: "Unseen",
  finals: ["Discarded", "Cancelled"],
  transitions: [
    { from: "Unseen", event: "entry", to: "Waiting", guard: "mapped and not on the trip: an inbox entry" },
    { from: "Unseen", event: "alreadyThere", to: "Already", guard: "matches an item and adds nothing new" },
    { from: "Waiting", event: "approved", to: "Added", guard: "the entry was added or merged" },
    { from: "Waiting", event: "discarded", to: "Discarded", guard: "the entry was discarded and no item stands behind it" },
    { from: "Waiting", event: "changeKept", to: "Added", guard: "a change to an item was discarded; the item stays" },
    { from: "Waiting", event: "changed", to: "Waiting", guard: "updated time differs: the waiting entry is replaced" },
    { from: "Waiting", event: "alreadyThere", to: "Already", guard: "the new version matches an item and adds nothing: the waiting entry is removed" },
    { from: "Waiting", event: "cancelled", to: "Cancelled", guard: "the waiting entry is removed; a cancelled entry if an item stands behind it" },
    { from: "Added", event: "changed", to: "Waiting", guard: "an entry matched to the item, with what changed" },
    { from: "Already", event: "changed", to: "Waiting", guard: "an entry matched to the item, with what changed" },
    { from: "Added", event: "cancelled", to: "Cancelled", guard: "a cancelled entry for the item" },
    { from: "Already", event: "cancelled", to: "Cancelled", guard: "a cancelled entry for the item" },
    { from: "Added", event: "itemGone", to: "Discarded", guard: "the item was deleted from the trip" },
    { from: "Already", event: "itemGone", to: "Discarded", guard: "the item was deleted from the trip" },
  ],
});
