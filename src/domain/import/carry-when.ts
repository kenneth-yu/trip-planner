import type { ItemType } from "../types";

type WhenFields = { date: string; start: string; endDate: string; end: string };

const WHEN_NAMES: Record<ItemType, { [K in keyof WhenFields]: string }> = {
  flight: { date: "date", start: "departs", endDate: "", end: "arrives" },
  transfer: { date: "date", start: "departs", endDate: "", end: "arrives" },
  plan: { date: "date", start: "starts", endDate: "", end: "ends" },
  stay: { date: "checkInDate", start: "checkInTime", endDate: "checkOutDate", end: "checkOutTime" },
};

export function carryWhen(live: Record<string, string>, from: ItemType, to: ItemType): Record<string, string> {
  const out = { ...live };
  for (const key of ["date", "start", "endDate", "end"] as const) {
    const source = WHEN_NAMES[from][key];
    const target = WHEN_NAMES[to][key];
    const value = source ? live[source] : undefined;
    if (value && target && !out[target]) out[target] = value;
  }
  return out;
}
