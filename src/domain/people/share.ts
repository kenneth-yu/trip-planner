import type { VisibleItem } from "../visibility/project";

export function sharesTraveler(a: Pick<VisibleItem, "travelerIds">, b: Pick<VisibleItem, "travelerIds">): boolean {
  return !a.travelerIds.length || !b.travelerIds.length || a.travelerIds.some((t) => b.travelerIds.includes(t));
}
