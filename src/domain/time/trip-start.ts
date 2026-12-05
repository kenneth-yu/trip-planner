import type { TripView } from "../visibility/project";

export function tripStart(view: Pick<TripView, "items">): string | undefined {
  return view.items.map((i) => i.start.at).sort()[0];
}

export function isBeforeTrip(view: Pick<TripView, "items">, now: Date): boolean {
  const firstStart = tripStart(view);
  return !firstStart || now.toISOString() < firstStart;
}
