import { buildFixtureTrip } from "./december-trip";
import type { TripAggregate } from "../domain/types";

export const ADDRESS_ONLY_PLACES: Readonly<Record<string, string>> = {
  "Hotel Resol Ueno": "Hotel Resol Ueno, 7-2-9 Ueno, Taito-ku, Tokyo 110-0005, Japan",
  "Head spa, Belle Cheveu Hiroo": "Belle Cheveu Hiroo, 2F Confort Minami Azabu, 4-5-47 Minami-Azabu, Minato-ku, Tokyo 106-0047, Japan",
  "Stanford Hotel": "Stanford Hotel, 118 Soy Street, Mong Kok, Kowloon, Hong Kong",
  "Jantzen Tailor": "Jantzen Tailor, Room D-E, 5/F, On Lok Yuen Building, 25-27 Des Voeux Road Central, Central, Hong Kong",
  "Sun Kai Tat": "Sun Kai Tat, Shop B07, B/F, Lee Tung Avenue, 200 Queen's Road East, Wan Chai, Hong Kong",
  "Mumian Hotel Luohu": "No.1001 Baoan South Road, Luohu District, Shenzhen, China 518001",
  "Cordis, 555 Shanghai Street": "Cordis Hong Kong, 555 Shanghai Street, Mong Kok, Kowloon, Hong Kong",
};

export const ADDRESS_ONLY_SLEEP: readonly { where: string; from: string; nights: number }[] = [
  { where: "Tokyo", from: "2026-12-02", nights: 3 },
  { where: "Hong Kong", from: "2026-12-05", nights: 1 },
  { where: "Shenzhen", from: "2026-12-06", nights: 4 },
  { where: "Hong Kong", from: "2026-12-10", nights: 3 },
  { where: "Tokyo", from: "2026-12-13", nights: 2 },
];

export function buildAddressOnlyTrip(): TripAggregate {
  const agg = buildFixtureTrip();
  agg.items = agg.items.map((item) => {
    const address = ADDRESS_ONLY_PLACES[item.title];
    return address ? { ...item, location: { name: item.title, address } } : item;
  });
  return agg;
}
