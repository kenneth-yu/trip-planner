import { describe, expect, it, vi } from "vitest";
import { buildFixtureTrip, TRAVELERS, USERS } from "@/fixtures/december-trip";
import { present } from "@/testing/present";
import { fromLocal } from "../../time/format";
import type { Requester } from "../../types";
import { projectTrip } from "../../visibility/project";
import { pickResult, planEmailImport, spanOf } from "./plan";
import type { EmailParseResult } from "./types";
import htmlCx562 from "./fixtures/html-cx562.txt?raw";
import planNh147 from "./fixtures/plan-nh147.txt?raw";
import cx562 from "./fixtures/text-cx562.txt?raw";

const ctx = { calendarTravelers: {}, defaultTravelerIds: [TRAVELERS.kenny], homeZone: "America/New_York" };
const kenny: Requester = { kind: "member", userId: USERS.kenny.id, homeZone: "America/New_York" };
const trip = projectTrip(buildFixtureTrip(), kenny).items;
const NOV_2 = "2026-11-02T14:00:00.000Z";
const DEC_20 = "2026-12-20T14:00:00.000Z";

const empty: EmailParseResult = { proposals: [], unparsed: [], cancelled: 0 };

describe("planEmailImport with nothing to read", () => {
  it("plans no inbox entries for an email with nothing in it", () => {
    expect(planEmailImport({ html: null, text: null, receivedAt: null }, [], ctx)).toEqual([]);
  });

  it("plans no inbox entries for an email with no booking in it", () => {
    expect(planEmailImport({ html: "<p>See you soon.</p>", text: "See you soon.", receivedAt: NOV_2 }, [], ctx)).toEqual([]);
  });

  it("plans none for a cancellation", () => {
    expect(planEmailImport({ html: null, text: "Your booking NH147 has been cancelled.", receivedAt: NOV_2 }, trip, ctx)).toEqual([]);
  });
});

describe("planEmailImport from plain text", () => {
  const input = { html: null, text: planNh147, receivedAt: NOV_2 };

  it("turns the text into one needs review inbox entry that holds only what was extracted", () => {
    const [entry, ...rest] = planEmailImport(input, [], ctx);
    expect(rest).toEqual([]);
    expect(entry.proposed).toMatchObject({ type: "flight", title: "NH147", status: "needs_review", notes: "" });
    expect(entry.proposed.start).toEqual(fromLocal("2026-12-01T00:55", "America/New_York"));
    expect(entry.proposed.end).toEqual(fromLocal("2026-12-02T05:25", "Asia/Tokyo"));
    expect(entry.proposed.deadlines).toEqual([{ kind: "free_cancellation", at: fromLocal("2026-11-28T23:59", "Asia/Tokyo"), consequence: "Non refundable after this", source: "parsed" }]);
    expect(entry.raw).toEqual([entry.proposed]);
    expect(JSON.stringify(entry.raw)).not.toContain("Free cancellation until");
    expect(entry.match).toBeNull();
    expect(entry.unparsed).toEqual([]);
  });

  it("matches an NH147 that is already on the trip strongly", () => {
    const [entry] = planEmailImport(input, trip, ctx);
    const existing = present(trip.find((i) => i.flight?.flightNumber === "NH147"));
    expect(entry.match).toMatchObject({ itemId: existing.id, strength: "strong" });
  });

  it("reads a date without a year inside the trip's dates, whatever the sending date", () => {
    const yearless = { html: null, text: "Flight CX562 NRT to HKG departs 8:50am Sat Dec 5 and lands 1:25pm.", receivedAt: DEC_20 };
    expect(present(planEmailImport(yearless, [], ctx)[0]).proposed.start).toEqual(fromLocal("2027-12-05T08:50", "Asia/Tokyo"));
    const entry = present(planEmailImport(yearless, trip, ctx)[0]);
    expect(entry.proposed.start).toEqual(fromLocal("2026-12-05T08:50", "Asia/Tokyo"));
  });

  it("reads an html only email the same as its text twin", () => {
    const twin = planEmailImport({ html: null, text: cx562, receivedAt: NOV_2 }, [], ctx);
    const fromHtml = planEmailImport({ html: htmlCx562, text: null, receivedAt: NOV_2 }, [], ctx);
    expect(fromHtml).toEqual(twin);
    expect(fromHtml).toHaveLength(1);
  });

  it("does not let an empty html part hide the text", () => {
    expect(planEmailImport({ html: "", text: cx562, receivedAt: NOV_2 }, [], ctx)).toHaveLength(1);
  });

  it("puts what it could not read on the first entry only", () => {
    const text = [
      "Flight NH147 JFK to HND departs 12:55am Dec 1, 2026 lands 5:25am Dec 2, 2026.",
      "",
      "Flight CX562 NRT to HKG departs 8:50am Dec 5, 2026 lands 1:25pm.",
      "",
      "Booking reference: PLACEHOLDER_X",
      "Flight JL1 from HND on a day we cannot read.",
    ].join("\n");
    const entries = planEmailImport({ html: null, text, receivedAt: NOV_2 }, [], ctx);
    expect(entries.map((e) => e.proposed.title)).toEqual(["NH147", "CX562"]);
    expect(entries[0].unparsed).toEqual(["Booking reference: PLACEHOLDER_X", "Flight JL1 from HND on a day we cannot read."]);
    expect(entries[1].unparsed).toEqual([]);
  });
});

describe("pickResult", () => {
  const flight = present(planEmailImport({ html: null, text: cx562, receivedAt: NOV_2 }, [], ctx)[0]).proposed;
  const fromText = { ...empty, unparsed: ["from the text"] };

  it("keeps structured proposals and does not read the text", () => {
    const text = vi.fn(() => fromText);
    const structured = { ...empty, proposals: [flight] };
    expect(pickResult(structured, text)).toBe(structured);
    expect(text).not.toHaveBeenCalled();
  });

  it("keeps an all cancelled structured result and does not fall through to the text", () => {
    const text = vi.fn(() => fromText);
    const structured = { ...empty, cancelled: 1 };
    expect(pickResult(structured, text)).toBe(structured);
    expect(text).not.toHaveBeenCalled();
  });

  it("reads the text when the structured result has nothing, keeping its unparsed lines out", () => {
    const text = vi.fn(() => fromText);
    expect(pickResult({ ...empty, unparsed: ["structured"] }, text)).toBe(fromText);
    expect(text).toHaveBeenCalledTimes(1);
  });
});

describe("spanOf", () => {
  it("is the trip's first and last local day, and null for an empty trip", () => {
    expect(spanOf([])).toBeNull();
    expect(spanOf(trip)).toEqual({ start: "2026-12-01", end: "2026-12-15" });
  });
});
