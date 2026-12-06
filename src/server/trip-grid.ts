import { buildTripGrid, type TripGrid } from "@/domain/timeline/trip-grid";

export function tripGrid(...args: Parameters<typeof buildTripGrid>): TripGrid | null {
  const grid = buildTripGrid(...args);
  if (grid && grid.fallbackNights > 0) console.error("grid_invariant_fallback");
  return grid;
}
