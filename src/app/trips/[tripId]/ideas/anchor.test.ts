import { describe, expect, it } from "vitest";
import { ideaGroupAnchor } from "./anchor";

describe("the anchor of an ideas group", () => {
  it("is the lowercase city joined by hyphens, and ideas-anywhere for ideas with no city", () => {
    expect(ideaGroupAnchor("Tokyo")).toBe("ideas-tokyo");
    expect(ideaGroupAnchor("Hong Kong")).toBe("ideas-hong-kong");
    expect(ideaGroupAnchor(null)).toBe("ideas-anywhere");
  });

  it("keeps only ASCII letters and digits, dropping accents and stray marks", () => {
    expect(ideaGroupAnchor("São Paulo")).toBe("ideas-sao-paulo");
    expect(ideaGroupAnchor("  St. John's, 2nd ")).toBe("ideas-st-john-s-2nd");
  });

  it("gives cities with no ASCII letters or digits their own stable ids, apart from each other and from the Latin ones", () => {
    const anchors = ["東京", "深圳", "Tokyo", "Hong Kong", "Shenzhen"].map(ideaGroupAnchor);
    expect(new Set(anchors).size).toBe(anchors.length);
    expect(ideaGroupAnchor("東京")).toBe(ideaGroupAnchor("東京"));
    expect(ideaGroupAnchor("東京")).toMatch(/^ideas-city-[a-z0-9]+$/);
    expect(ideaGroupAnchor("深圳")).toMatch(/^ideas-city-[a-z0-9]+$/);
  });
});
