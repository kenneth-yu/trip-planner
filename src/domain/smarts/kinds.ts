export const TIP_KINDS = ["airport", "bags", "sleep", "arrival", "border", "same_room"] as const;

export type TipKind = (typeof TIP_KINDS)[number];

export const LISTED_TIP_KINDS = ["airport", "bags", "sleep", "same_room"] as const;

export const VIEWER_TIP_KINDS = ["same_room"] as const satisfies readonly TipKind[];

export const TIP_KIND_LABELS: Record<TipKind, string> = {
  airport: "When to leave for the airport",
  bags: "Storing bags around check-in and check-out",
  sleep: "Sleep on long flights",
  arrival: "Plans right after a long flight",
  border: "Border crossings",
  same_room: "Back-to-back bookings at one hotel",
};

export const TIP_KIND_NAMES: Record<TipKind, string> = {
  airport: "Airport",
  bags: "Bag storage",
  sleep: "Sleep",
  arrival: "Arrival day",
  border: "Border crossing",
  same_room: "Back-to-back booking",
};

export function kindsOffAfterSave(currentOff: readonly TipKind[], shown: readonly string[]): TipKind[] {
  const listed: readonly TipKind[] = LISTED_TIP_KINDS;
  return TIP_KINDS.filter((kind) => (listed.includes(kind) ? !shown.includes(kind) : currentOff.includes(kind)));
}
