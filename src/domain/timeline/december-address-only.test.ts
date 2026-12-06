import { describe, expect, it } from "vitest";
import { ADDRESS_ONLY_PLACES, ADDRESS_ONLY_SLEEP, buildAddressOnlyTrip } from "@/fixtures/december-address-only";
import { buildFixtureTrip, FIXTURE_TODAY_MS, USERS } from "@/fixtures/december-trip";
import { present } from "@/testing/present";
import { tripScreens } from "@/testing/night-invariants";
import { projectTrip } from "../visibility/project";
import type { Requester } from "../types";

const VIEWERS: [string, Requester][] = [
  ["Kenny", { kind: "member", userId: USERS.kenny.id, homeZone: USERS.kenny.homeZone }],
  ["Jacob", { kind: "member", userId: USERS.jacob.id, homeZone: USERS.jacob.homeZone }],
  ["a view link visitor", { kind: "link", homeZone: USERS.kenny.homeZone }],
];

describe("the December trip with every place saved as an address only (WP-98)", () => {
  it("has no stay or plan with a city, the shape left after editing a place", () => {
    const placed = buildAddressOnlyTrip().items.filter((i) => ADDRESS_ONLY_PLACES[i.title]);
    expect(placed.length).toBe(8);
    for (const item of placed) expect(item.location).toEqual({ name: item.title, address: ADDRESS_ONLY_PLACES[item.title] });
  });

  it.each(VIEWERS)("sleeps in Tokyo, Hong Kong on Dec 5, Shenzhen, Hong Kong Dec 10 to 13 and Tokyo, for %s", (_, viewer) => {
    const grid = present(tripScreens(projectTrip(buildAddressOnlyTrip(), viewer), FIXTURE_TODAY_MS).grid);
    expect(grid.sleep.map((s) => ({ where: s.where, from: grid.days[s.from].key, nights: s.nights }))).toEqual(ADDRESS_ONLY_SLEEP);
    expect(grid.sleep.every((s) => s.city === s.where && s.stayId === null)).toBe(true);
  });

  it.each(VIEWERS)("draws the same Sleeping in row, colours and phone overview as the fixture with cities, for %s", (_, viewer) => {
    const withCities = tripScreens(projectTrip(buildFixtureTrip(), viewer), FIXTURE_TODAY_MS);
    const addressOnly = tripScreens(projectTrip(buildAddressOnlyTrip(), viewer), FIXTURE_TODAY_MS);
    const row = (s: ReturnType<typeof tripScreens>) => present(s.grid).sleep.map(({ city, cityIndex, from, to, nights }) => ({ city, cityIndex, from, to, nights }));
    expect(row(addressOnly)).toEqual(row(withCities));
    expect(present(addressOnly.overview).rows.map((r) => [r.key, r.night, r.city])).toEqual(present(withCities.overview).rows.map((r) => [r.key, r.night, r.city]));
    expect(present(addressOnly.grid).nights).toEqual(present(withCities.grid).nights);
  });
});
