import { buildFixtureTrip } from "./december-trip";
import type { TripAggregate } from "../domain/types";

export const ADDRESS_ONLY_PLACES: Readonly<Record<string, string>> = {
  "Hotel Kikyo Asakusa": "Hotel Kikyo Asakusa, 2-14-3 Asakusa, Taito-ku, Tokyo 111-0032, Japan",
  "Head spa, Kaze Scalp Studio": "Kaze Scalp Studio, 3F Ebisu Terrace, 3-8-12 Ebisu, Shibuya-ku, Tokyo 150-0013, Japan",
  "Kestrel Hotel": "Kestrel Hotel, 42 Fife Street, Mong Kok, Kowloon, Hong Kong",
  "Marlowe Tailor": "Marlowe Tailor, Room 3, 7/F, 61 Wellington Street, Central, Hong Kong",
  "Lucky Star Cards": "Lucky Star Cards, Shop 5, G/F, 9 Spring Garden Lane, Wan Chai, Hong Kong",
  "Lychee Hotel Luohu": "No.88 Jianshe Road, Luohu District, Shenzhen, China 518010",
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
