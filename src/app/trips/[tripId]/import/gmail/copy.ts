export const GMAIL_COPY = {
  heading: "Bookings from Gmail",
  off: "Gmail adds flight and hotel bookings to your Google Calendar. Seecha can read only those, for this trip's dates, and send new ones and changes to your review inbox.",
  offHint: "Read only. Only you see what it finds until you add it. You can stop it any time.",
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
  firstCheckUnfinished: "Gmail sync is on, but the first check didn't finish. Seecha will try again next time you open the trip.",
} as const;

export function waitingText(waiting: number): string {
  return waiting === 1 ? "1 booking from Gmail is in your review inbox." : `${waiting} bookings from Gmail are in your review inbox.`;
}

export function checkedText(waiting: number): string {
  return waiting === 0 ? "Checked. Nothing new." : `Checked. ${waitingText(waiting)}`;
}
