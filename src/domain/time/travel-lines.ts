import type { DayEntry } from "./days";

export const MAX_TRAVEL_LINES = 2;

export interface TravelLines {
  lines: string[];
  more: string | null;
}

function lineFor(entry: DayEntry): string | null {
  if (entry.kind === "flight") return `${entry.card.label} · leaves ${entry.card.depart.time}`;
  if (entry.kind === "arrival") return `${entry.label} · lands ${entry.time}`;
  return null;
}

export function travelLines(entries: DayEntry[]): TravelLines {
  const all = entries.flatMap((e) => lineFor(e) ?? []);
  const extra = all.length - MAX_TRAVEL_LINES;
  return {
    lines: all.slice(0, MAX_TRAVEL_LINES),
    more: extra > 0 ? `and ${extra} more ${extra === 1 ? "flight" : "flights"}` : null,
  };
}
