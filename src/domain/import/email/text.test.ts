import { describe, expect, it } from "vitest";
import { TRAVELERS } from "@/fixtures/december-trip";
import { extractFromText } from "./text";

const ctx = { travelerIds: [TRAVELERS.kenny], homeZone: "America/New_York" };

describe("extractFromText before WP-34", () => {
  it("finds nothing in text with no booking in it", () => {
    expect(extractFromText({ html: null, text: "See you soon.", receivedAt: "2026-11-02T14:00:00.000Z" }, ctx)).toEqual({ proposals: [], unparsed: [], cancelled: 0 });
  });

  it("finds nothing in an empty email", () => {
    expect(extractFromText({ html: null, text: null, receivedAt: null }, ctx)).toEqual({ proposals: [], unparsed: [], cancelled: 0 });
  });
});
