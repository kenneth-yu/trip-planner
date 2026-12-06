export const FLASH_COOKIE = "trip-flash";

export const FLASH_KINDS = ["saved", "deleted", "fixed", "tip_hidden_airport", "tip_hidden_bags", "tip_hidden_sleep", "tip_hidden_arrival", "tip_hidden_border", "tip_hidden_same_room"] as const;

export type FlashKind = (typeof FLASH_KINDS)[number];

export function flashPath(tripId: string): string {
  return `/trips/${tripId}`;
}

export interface FlashLink {
  label: string;
  href: string;
}

export interface FlashMessage {
  lead: string;
  link?: FlashLink;
}
