import { createHash } from "node:crypto";
import { tripCities } from "@/domain/ideas/ideas";
import { placeOptions, type PlaceOption } from "@/domain/ideas/where-options";
import type { Day } from "@/domain/time/days";
import type { TripView } from "@/domain/visibility/project";

export const sha256Hex = (text: string): string => createHash("sha256").update(text).digest("hex");

export function ideaPlaceOptions(view: TripView, days: Day[]): PlaceOption[] {
  return placeOptions(view.trip.id, tripCities(view, days), sha256Hex);
}
