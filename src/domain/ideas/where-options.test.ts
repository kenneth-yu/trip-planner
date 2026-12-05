import { describe, expect, it } from "vitest";
import { present } from "@/testing/present";
import {
  ANYWHERE_ID,
  choiceWhere,
  filterChoices,
  openingChoice,
  optionLabel,
  placeOptions,
  placesStatus,
  rememberToken,
  resolveText,
  type PlaceOption,
} from "./where-options";

const digest = (text: string) => [...text].reduce((h, c) => (h * 131 + c.charCodeAt(0)) % 0xffffffffffff, 7).toString(16).padStart(12, "0") + "0000";
const options: PlaceOption[] = placeOptions("trip-1", ["New York", "Tokyo", "Hong Kong", "Shenzhen"], digest);
const kinds = (query: string | null) => filterChoices(options, query).map(optionLabel);

describe("the place options", () => {
  it("are an id and a city each, in the order given, and the id is c plus 12 characters of the digest", () => {
    expect(options.map((o) => o.city)).toEqual(["New York", "Tokyo", "Hong Kong", "Shenzhen"]);
    for (const o of options) expect(o.id).toMatch(/^c[0-9a-f]{12}$/);
    expect(placeOptions("trip-1", [], digest)).toEqual([]);
  });
});

describe("filtering the list", () => {
  it("starts with Anywhere and every city when nothing is typed", () => {
    expect(kinds(null)).toEqual(["Anywhere", "New York", "Tokyo", "Hong Kong", "Shenzhen"]);
    expect(kinds("   ")).toEqual(kinds(null));
  });

  it("keeps cities that contain the text whatever its case, and offers Use when none is exact", () => {
    expect(kinds("hon")).toEqual(["Hong Kong", "Use “hon”"]);
    expect(kinds("N")).toEqual(["Anywhere", "New York", "Hong Kong", "Shenzhen", "Use “N”"]);
  });

  it("keeps Anywhere first while the text matches the word Anywhere", () => {
    expect(kinds("any")).toEqual(["Anywhere", "Use “any”"]);
    expect(kinds("anywhere")).toEqual(["Anywhere"]);
  });

  it("offers Use only when nothing matches exactly", () => {
    expect(kinds("tokyo")).toEqual(["Tokyo"]);
    expect(kinds(" Tokyo ")).toEqual(["Tokyo"]);
    expect(kinds("Ichiran")).toEqual(["Use “Ichiran”"]);
  });

  it("counts the list for the status line", () => {
    expect(placesStatus(1)).toBe("1 place");
    expect(placesStatus(3)).toBe("3 places");
  });
});

describe("leaving the field with text typed", () => {
  it("picks the city when the text matches one exactly, in any case", () => {
    expect(resolveText(options, "hong kong")).toMatchObject({ kind: "city", city: "Hong Kong" });
    expect(choiceWhere(resolveText(options, " TOKYO "))).toBe("Tokyo");
  });

  it("keeps any other text as a Use value, trimmed", () => {
    expect(resolveText(options, "  Ichiran, Shibuya ")).toEqual({ kind: "use", text: "Ichiran, Shibuya" });
  });

  it("means Anywhere for empty text or the word Anywhere", () => {
    expect(resolveText(options, "")).toEqual({ kind: "anywhere" });
    expect(resolveText(options, "  ")).toEqual({ kind: "anywhere" });
    expect(resolveText(options, "anywhere")).toEqual({ kind: "anywhere" });
  });
});

describe("the value the form submits", () => {
  it("is empty for Anywhere, the city for a city and the typed text for Use", () => {
    expect(choiceWhere({ kind: "anywhere" })).toBe("");
    expect(choiceWhere(resolveText(options, "shenzhen"))).toBe("Shenzhen");
    expect(choiceWhere(resolveText(options, "Ichiran"))).toBe("Ichiran");
  });
});

describe("which option the form opens on", () => {
  const hk = present(options[2]);

  it("add opens on the remembered option", () => {
    expect(openingChoice(options, null, hk.id)).toEqual({ kind: "city", id: hk.id, city: "Hong Kong" });
    expect(openingChoice(options, null, ANYWHERE_ID)).toEqual({ kind: "anywhere" });
  });

  it("add falls back to Anywhere for nothing remembered or an id that is not in this trip", () => {
    expect(openingChoice(options, null, null)).toEqual({ kind: "anywhere" });
    expect(openingChoice(options, null, "c000000000000")).toEqual({ kind: "anywhere" });
    expect(openingChoice(options, null, "Hong Kong")).toEqual({ kind: "anywhere" });
  });

  it("edit shows the idea's own place and ignores what was remembered", () => {
    expect(openingChoice(options, "", hk.id)).toEqual({ kind: "anywhere" });
    expect(openingChoice(options, "Tokyo", hk.id)).toMatchObject({ kind: "city", city: "Tokyo" });
    expect(openingChoice(options, "Ichiran", hk.id)).toEqual({ kind: "use", text: "Ichiran" });
    expect(openingChoice(options, "Lisbon", hk.id)).toEqual({ kind: "use", text: "Lisbon" });
  });
});

describe("what is remembered after an add", () => {
  it("is anywhere for no place and the option id for a city", () => {
    expect(rememberToken(options, "")).toBe(ANYWHERE_ID);
    expect(rememberToken(options, "tokyo")).toBe(options[1]?.id);
  });

  it("is nothing for a typed Use place, so the stored value is left as it was", () => {
    expect(rememberToken(options, "Ichiran")).toBeNull();
  });
});
