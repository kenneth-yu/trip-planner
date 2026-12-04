import type { Difference } from "@/domain/import/proposal";
import type { ItemType } from "@/domain/types";
import type { InboxEntry } from "@/server/services/inbox-service";

export type Case = "change" | "same_booking" | "repeat" | "possible" | "new";

export function caseOf(entry: Pick<InboxEntry, "match" | "repeat"> & { proposed?: { type: ItemType } }): Case {
  if (!entry.match) return "new";
  if (entry.match.strength === "possible") return "possible";
  if (entry.repeat) return "repeat";
  return entry.proposed?.type === "stay" ? "same_booking" : "change";
}

const START_LABEL: Record<ItemType, string> = { flight: "Departure", transfer: "Departure", stay: "Check in", plan: "Starts" };
const END_LABEL: Record<ItemType, string> = { flight: "Arrival", transfer: "Arrival", stay: "Check out", plan: "Ends" };

export function fieldLabel(type: ItemType, field: Difference["field"]): string {
  if (field === "start") return START_LABEL[type];
  if (field === "end") return END_LABEL[type];
  return field === "fromAirport" ? "From" : "To";
}

export interface ChangeLine {
  field: Difference["field"];
  label: string;
  was: string;
  now: string;
  aria: string;
  used: boolean;
}

export function changeLines(type: ItemType, differences: Difference[]): ChangeLine[] {
  return differences.map((d) => {
    const label = fieldLabel(type, d.field);
    const was = d.values[0];
    const now = d.values[1];
    return { field: d.field, label, was, now, aria: `${label}, ${was} to ${now}`, used: d.preferred !== 0 };
  });
}

export function disagreementLegend(type: ItemType, field: Difference["field"]): string {
  return `The records disagree on ${fieldLabel(type, field).toLowerCase()}. Which is right?`;
}

const END_BEFORE_START = /ends before/i;
const LEAVES_FROM = /leave from/i;
const LANDS_AT = /land at/i;

export function fixFieldFor(problem: string, type: ItemType): string {
  if (LEAVES_FROM.test(problem)) return "from";
  if (LANDS_AT.test(problem)) return "to";
  if (END_BEFORE_START.test(problem)) {
    if (type === "plan") return "ends";
    return type === "stay" ? "checkOutDate" : "arrives";
  }
  return type === "flight" || type === "transfer" ? "from" : "place";
}
