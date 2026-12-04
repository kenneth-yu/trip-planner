import { describe, expect, it } from "vitest";
import type { Difference } from "@/domain/import/proposal";
import { caseOf, changeLines, disagreementLegend, fieldLabel, fixFieldFor } from "./suggest";

const time = (at: string) => ({ at, zone: "Asia/Tokyo" });
const start: Difference = { field: "start", values: ["8:50am", "9:00am"], options: [time("2026-12-04T23:50:00.000Z"), time("2026-12-05T00:00:00.000Z")] };
const airport: Difference = { field: "toAirport", values: ["HKG", "SZX"], options: ["HKG", "SZX"] };
const match = (strength: "strong" | "possible") => ({ itemId: "x", strength, title: "CX509", differences: [], keepIsFuller: true });

describe("which suggestion an entry gets", () => {
  it.each([
    [{ match: null, repeat: false }, "new"],
    [{ match: match("possible"), repeat: false }, "possible"],
    [{ match: match("strong"), repeat: false }, "change"],
    [{ match: match("strong"), repeat: true }, "repeat"],
    [{ match: match("strong"), repeat: false, proposed: { type: "stay" } }, "same_booking"],
    [{ match: match("strong"), repeat: true, proposed: { type: "stay" } }, "repeat"],
  ] as const)("%j is %s", (entry, expected) => {
    expect(caseOf(entry)).toBe(expected);
  });
});

describe("the change lines", () => {
  it("name the field for the kind of item and read to a screen reader as to", () => {
    expect(changeLines("flight", [start, airport])).toEqual([
      { field: "start", label: "Departure", was: "8:50am", now: "9:00am", aria: "Departure, 8:50am to 9:00am", used: true },
      { field: "toAirport", label: "To", was: "HKG", now: "SZX", aria: "To, HKG to SZX", used: true },
    ]);
  });

  it("starts unchecked when the record already on the trip is the more trusted one", () => {
    expect(changeLines("stay", [{ ...start, field: "end", preferred: 0 }])[0]?.used).toBe(false);
    expect(changeLines("stay", [{ ...start, field: "end", preferred: 1 }])[0]?.used).toBe(true);
  });

  it.each([
    ["stay", "start", "Check in"],
    ["stay", "end", "Check out"],
    ["plan", "start", "Starts"],
    ["plan", "end", "Ends"],
    ["transfer", "end", "Arrival"],
    ["flight", "fromAirport", "From"],
  ] as const)("%s %s is %s", (type, field, label) => {
    expect(fieldLabel(type, field)).toBe(label);
  });

  it("asks which record is right in words", () => {
    expect(disagreementLegend("flight", "start")).toBe("The records disagree on departure. Which is right?");
  });
});

describe("where Fix takes the person", () => {
  it.each([
    ["Which airport does this flight leave from?", "flight", "from"],
    ["Which airport does this flight land at?", "flight", "to"],
    ["This ends before it starts. Check both times.", "plan", "ends"],
    ["This ends before it starts. Check both times.", "stay", "checkOutDate"],
    ["This ends before it starts. Check both times.", "flight", "arrives"],
    ["Where is this? No place or time zone came with it.", "plan", "place"],
    ["Where is this? No place or time zone came with it.", "stay", "place"],
  ] as const)("%s on a %s opens %s", (problem, type, field) => {
    expect(fixFieldFor(problem, type)).toBe(field);
  });
});
