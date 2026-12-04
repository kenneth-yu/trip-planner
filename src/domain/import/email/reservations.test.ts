import { describe, expect, it } from "vitest";
import { TRAVELERS } from "@/fixtures/december-trip";
import { parseReservations } from "./reservations";

const ctx = { travelerIds: [TRAVELERS.kenny], homeZone: "America/New_York" };

describe("parseReservations before WP-33", () => {
  it("finds nothing in an email with no reservation data", () => {
    expect(parseReservations({ html: "<p>Thanks for booking.</p>", text: "Thanks for booking.", receivedAt: "2026-11-02T14:00:00.000Z" }, ctx)).toEqual({ proposals: [], unparsed: [], cancelled: 0 });
  });

  it("finds nothing in an empty email", () => {
    expect(parseReservations({ html: null, text: null, receivedAt: null }, ctx)).toEqual({ proposals: [], unparsed: [], cancelled: 0 });
  });
});
