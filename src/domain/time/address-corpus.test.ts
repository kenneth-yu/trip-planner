import { describe, expect, it } from "vitest";
import { ADDRESS_CORPUS, PARTIAL_ADDRESSES } from "@/fixtures/addresses";
import { resolvePlace } from "./resolve-place";

describe("real addresses resolve to the city people use (WP-98)", () => {
  it.each(ADDRESS_CORPUS.map((a) => [a.address, a.city, a.zone]))("%s is in %s", (address, city, zone) => {
    expect(resolvePlace({ address })).toMatchObject({ status: "sure", zone, city });
  });

  it.each(PARTIAL_ADDRESSES.map((a) => [a.address, a.city, a.zone]))("%s, with no city named, is never put in a city other than %s", (address, city, zone) => {
    const r = resolvePlace({ address });
    if (r.status === "unknown") return;
    expect(r.zone).toBe(zone);
    expect([city, null]).toContain(r.city);
  });
});
