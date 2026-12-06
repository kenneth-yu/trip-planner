import { defineMachine } from "./machine";

export type GmailSyncState = "Off" | "On" | "Paused";
export type GmailSyncEvent = "connect" | "refused" | "disconnect";

export const machine = defineMachine<GmailSyncState, GmailSyncEvent>({
  name: "gmail-sync",
  title: "Gmail bookings sync connection (per person)",
  initial: "Off",
  finals: [],
  transitions: [
    { from: "Off", event: "connect", to: "On", guard: "consent with offline access, refresh token sealed" },
    { from: "On", event: "connect", to: "On", guard: "connected again, the new token replaces the old" },
    { from: "On", event: "refused", to: "Paused", guard: "invalid_grant or 401: every sync for the person stops" },
    { from: "Paused", event: "connect", to: "On", guard: "Connect again" },
    { from: "On", event: "disconnect", to: "Off", guard: "token revoked, every row deleted" },
    { from: "Paused", event: "disconnect", to: "Off", guard: "token revoked, every row deleted" },
  ],
});
