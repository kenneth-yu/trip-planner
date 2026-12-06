import { describe, expect, it } from "vitest";
import { keptCity, resolvePlace } from "./resolve-place";

const TOKYO = "Asia/Tokyo";

describe("resolving a place to a time zone", () => {
  it("is sure about trip cities from the city name or the address", () => {
    expect(resolvePlace({ city: "Shenzhen" })).toMatchObject({ status: "sure", zone: "Asia/Shanghai" });
    expect(resolvePlace({ address: "No.88 Jianshe Road, Luohu District, Shenzhen, China 518010" })).toMatchObject({ status: "sure", zone: "Asia/Shanghai" });
    expect(resolvePlace({ address: "Hotel Kikyo Asakusa, 2-14-3 Asakusa, Taito-ku, Tokyo 111-0032, Japan" })).toMatchObject({ status: "sure", zone: TOKYO });
    expect(resolvePlace({ address: "Cordis Hong Kong, 555 Shanghai Street, Mong Kok, Kowloon, Hong Kong" })).toMatchObject({ status: "sure", zone: "Asia/Hong_Kong" });
  });

  it("reads a city-state's name as its city (WP-96)", () => {
    const hongKong = { status: "sure", zone: "Asia/Hong_Kong", city: "Hong Kong" };
    expect(resolvePlace({ address: "Cordis Hong Kong, 555 Shanghai Street, Mong Kok, Kowloon, Hong Kong" })).toMatchObject(hongKong);
    expect(resolvePlace({ address: "Kestrel Hotel, 42 Fife Street, Mong Kok, Kowloon, Hong Kong" })).toMatchObject(hongKong);
    expect(resolvePlace({ address: "Eaton HK, 380 Nathan Road, Yau Ma Tei, Hong Kong" })).toMatchObject(hongKong);
    expect(resolvePlace({ address: "Hotel Lisboa, 2-4 Avenida de Lisboa, Macao" })).toMatchObject({ status: "sure", zone: "Asia/Macau", city: "Macau" });
    expect(resolvePlace({ address: "Hotel Lisboa, 2-4 Avenida de Lisboa, Macau" })).toMatchObject({ status: "sure", zone: "Asia/Macau", city: "Macau" });
    expect(resolvePlace({ address: "The Fullerton, 1 Fullerton Square, Singapore" })).toMatchObject({ status: "sure", zone: "Asia/Singapore", city: "Singapore" });
    expect(resolvePlace({ address: "Lychee Hotel, 88 Jianshe Road, Luohu District, Shenzhen, China" })).toMatchObject({ status: "sure", zone: "Asia/Shanghai", city: "Shenzhen" });
  });

  it("keeps a typed city over the city-state's name", () => {
    expect(resolvePlace({ city: "Kowloon", country: "Hong Kong" })).toMatchObject({ zone: "Asia/Hong_Kong", city: "Kowloon" });
  });

  describe("keeping a city when the place is edited (WP-96)", () => {
    it("keeps the old city when the new address has no city but the same time zone", () => {
      expect(keptCity({ city: "Tokyo" }, { name: "Hotel Kikyo", address: "2-14-3 Asakusa, Taito-ku, Japan" })).toEqual({ name: "Hotel Kikyo", address: "2-14-3 Asakusa, Taito-ku, Japan", city: "Tokyo" });
    });

    it("drops the old city when the new address is in another time zone", () => {
      expect(keptCity({ city: "Tokyo" }, { address: "12 Some Road, South Korea" })).toEqual({ address: "12 Some Road, South Korea" });
    });

    it("drops the old city when the new address names another city in the same time zone", () => {
      expect(keptCity({ city: "Tokyo" }, { address: "245-2 Kurumayacho, Nakagyo-ku, Kyoto, Japan" })).toEqual({ address: "245-2 Kurumayacho, Nakagyo-ku, Kyoto, Japan" });
      expect(keptCity({ city: "Tokyo" }, { address: "1-1-1 Namba, Chuo-ku, Osaka, Japan" })).toEqual({ address: "1-1-1 Namba, Chuo-ku, Osaka, Japan" });
    });

    it("drops the old city when the new address cannot be read", () => {
      expect(keptCity({ city: "Tokyo" }, { address: "12 Nowhere Lane" })).toEqual({ address: "12 Nowhere Lane" });
    });

    it("takes the new address's own city", () => {
      expect(keptCity({ city: "Tokyo" }, { address: "Cordis Hong Kong, 555 Shanghai Street, Mong Kok, Kowloon, Hong Kong", city: "Hong Kong" })).toMatchObject({ city: "Hong Kong" });
    });
  });

  it("finds cities that have no airport", () => {
    expect(resolvePlace({ city: "Kyoto" })).toMatchObject({ status: "sure", zone: TOKYO, city: "Kyoto" });
    expect(resolvePlace({ address: "245-2 Kurumayacho, Nakagyo-ku, Kyoto, Japan" })).toMatchObject({ status: "sure", zone: TOKYO });
  });

  it("uses the country when the city is unknown and the country has one time zone", () => {
    expect(resolvePlace({ city: "Nara", country: "Japan" })).toMatchObject({ status: "sure", zone: TOKYO, source: "country" });
  });

  it("does not trust a lone match far from the trip; it uses the trip's time and flags it", () => {
    const r = resolvePlace({ city: "Nara" }, { contextZone: TOKYO });
    expect(r).toMatchObject({ status: "check", zone: TOKYO, source: "trip" });
    expect(r.status === "check" && r.reason).toContain("Mali");
  });

  it("flags names shared by several places, preferring the one near the trip", () => {
    const near = resolvePlace({ city: "Springfield" }, { contextZone: "America/Chicago" });
    expect(near).toMatchObject({ status: "check", zone: "America/Chicago" });
    expect(near.status === "check" && near.reason).toContain("near where you are");
    expect(resolvePlace({ city: "Springfield" })).toMatchObject({ status: "check" });
  });

  it("is sure when a named country removes the ambiguity", () => {
    expect(resolvePlace({ city: "Paris", country: "France" })).toMatchObject({ status: "sure", zone: "Europe/Paris" });
  });

  it("says what is missing when it cannot tell", () => {
    expect(resolvePlace({ city: "Nowheresville" })).toEqual({ status: "unknown", reason: "We could not tell where Nowheresville is. Add the city and country." });
    expect(resolvePlace({ city: "Nowheresville", country: "United States" })).toMatchObject({ status: "unknown" });
  });

  it("trusts an address lookup, and flags it when the city name disagrees", () => {
    const kyoto = { lat: 35.0116, lng: 135.7681, label: "Kyoto, Japan" };
    expect(resolvePlace({ address: "Some lane, Higashiyama" }, { geocoded: kyoto })).toMatchObject({ status: "sure", zone: TOKYO, source: "address lookup" });
    expect(resolvePlace({ city: "Shenzhen" }, { geocoded: kyoto })).toMatchObject({ status: "check", zone: TOKYO });
  });
});
