import { describe, expect, it } from "vitest";
import { differentCities, sameCity } from "./places";

type Row = [a: string | null | undefined, b: string | null | undefined, same: boolean, different: boolean, why: string];

const ROWS: Row[] = [
  ["Hong Kong", "Hong Kong", true, false, "the same name"],
  ["Hong Kong", "hong kong", true, false, "case does not matter"],
  ["  Shenzhen ", "Shenzhen", true, false, "outer spaces do not matter"],
  ["Hong  Kong", "Hong Kong", true, false, "a doubled inner space does not matter"],
  ["Hong\tKong", "Hong Kong", true, false, "a tab is a space"],
  ["Zürich", "Zurich", true, false, "accents do not matter"],
  ["Tokyo", "Shenzhen", false, true, "two known cities"],
  ["Hong Kong", "Kowloon", false, true, "no aliases: a district is not its city"],
  ["New York", "NYC", false, true, "no aliases: an abbreviation is not its city"],
  ["Hong Kong", null, false, false, "one city unknown is neither the same nor different"],
  [null, "Hong Kong", false, false, "the other way round"],
  [null, null, false, false, "two unknown cities are not the same city"],
  [undefined, "Tokyo", false, false, "undefined is unknown"],
  ["", "", false, false, "an empty name is unknown"],
  ["   ", "Tokyo", false, false, "a blank name is unknown"],
];

describe("one rule for whether two places are in the same city (WP-117)", () => {
  it.each(ROWS)("%j and %j: same %s, different %s (%s)", (a, b, same, different) => {
    expect(sameCity(a, b)).toBe(same);
    expect(sameCity(b, a)).toBe(same);
    expect(differentCities(a, b)).toBe(different);
    expect(differentCities(b, a)).toBe(different);
  });

  it("never calls two places both the same and different", () => {
    for (const [a, b] of ROWS) expect(sameCity(a, b) && differentCities(a, b)).toBe(false);
  });
});
