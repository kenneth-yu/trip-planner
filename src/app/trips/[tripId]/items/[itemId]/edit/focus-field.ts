import type { ItemType } from "@/domain/types";

const SECRET_TARGETS = ["code", "seat"] as const;
const FIELD_TARGETS = ["start", "end", "date", "place"] as const;

const FIELD_FOR: Record<(typeof FIELD_TARGETS)[number], Record<ItemType, string>> = {
  start: { flight: "departs", transfer: "departs", plan: "starts", stay: "checkInTime" },
  end: { flight: "arrives", transfer: "arrives", plan: "ends", stay: "checkOutTime" },
  date: { flight: "date", transfer: "date", plan: "date", stay: "checkInDate" },
  place: { flight: "from", transfer: "from", plan: "place", stay: "place" },
};

export function focusFieldFor(focus: string | undefined, item: { type: ItemType; travelerIds: string[] }, viewerTraveler: string | null): string | null {
  const field = FIELD_TARGETS.find((t) => t === focus);
  if (field) return FIELD_FOR[field][item.type];
  const target = SECRET_TARGETS.find((t) => t === focus);
  if (!target || item.travelerIds.length === 0) return null;
  const who = viewerTraveler && item.travelerIds.includes(viewerTraveler) ? viewerTraveler : item.travelerIds[0];
  if (target === "seat") return `seat:${who}`;
  return item.travelerIds.length === 1 ? "confirmationCode" : `code:${who}`;
}
