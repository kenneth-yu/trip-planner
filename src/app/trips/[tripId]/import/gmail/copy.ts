export const GMAIL_COPY = {
  heading: "Bookings from Gmail",
  off: "Gmail adds flight and hotel bookings to your Google Calendar. Seecha can read only those, for this trip's dates, and send new ones and changes to your review inbox.",
  offHint: "Read only. You can stop it any time.",
  turnOn: "Keep in sync with Gmail",
  noDates: "Add a flight or stay first, so Seecha knows which dates to look at.",
  checkNow: "Check now",
  stop: "Stop syncing this trip",
  disconnect: "Disconnect Gmail sync",
  connectAgain: "Connect again",
  unreachable: "Couldn't reach Google. Seecha will try again next time you open the trip.",
  tooMany: "Gmail has more than 500 bookings in these dates, so nothing was read.",
  limited: "Checked a lot just now. Wait a few minutes.",
  stopped: "Gmail sync is off for this trip.",
  disconnected: "Gmail sync is off on all your trips, and Seecha no longer has access.",
  revokeUnconfirmed: "Gmail sync is off and nothing is kept, but Google didn't confirm. You can also remove Seecha in your Google account.",
  pausedInbox: "Gmail sync is paused.",
} as const;

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function checkedText(newBookings: number, changes: number): string {
  if (newBookings === 0 && changes === 0) return "Checked. Nothing new.";
  if (changes === 0) return `Checked. ${plural(newBookings, "new booking is", "new bookings are")} in your review inbox.`;
  if (newBookings === 0) return `Checked. ${plural(changes, "change is", "changes are")} in your review inbox.`;
  return `Checked. ${plural(newBookings, "new booking", "new bookings")} and ${plural(changes, "change", "changes")} are in your review inbox.`;
}
