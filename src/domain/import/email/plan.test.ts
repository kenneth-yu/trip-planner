import { describe, expect, it } from "vitest";
import { TRAVELERS } from "@/fixtures/december-trip";
import { planEmailImport } from "./plan";

const ctx = { calendarTravelers: {}, defaultTravelerIds: [TRAVELERS.kenny], homeZone: "America/New_York" };

describe("planEmailImport before WP-34", () => {
  it("plans no inbox entries for an email with nothing in it", () => {
    expect(planEmailImport({ html: null, text: null, receivedAt: null }, [], ctx)).toEqual([]);
  });

  it("plans no inbox entries for an email with no booking in it", () => {
    expect(planEmailImport({ html: "<p>See you soon.</p>", text: "See you soon.", receivedAt: "2026-11-02T14:00:00.000Z" }, [], ctx)).toEqual([]);
  });
});
