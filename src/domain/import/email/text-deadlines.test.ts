import { describe, expect, it } from "vitest";
import { yearlessDates } from "./text-dates";
import { readDeadline } from "./text-deadlines";

const yearless = yearlessDates(null, "2026-11-02T14:00:00.000Z");
const read = (sentence: string, zone = "Asia/Hong_Kong") => readDeadline(sentence, zone, yearless);
const at = (sentence: string) => {
  const r = read(sentence);
  return r.status === "read" ? r.deadline.local : r.status;
};

describe("a deadline with a 24-hour time", () => {
  it.each([
    ["Free cancellation until 10 Dec 18:00", "free_cancellation"],
    ["Free cancellation until 18:00 10 Dec", "free_cancellation"],
    ["Non refundable after 10 Dec 18:00", "free_cancellation"],
    ["Non refundable after 18:00 10 Dec", "free_cancellation"],
    ["Cancel or change by 10 Dec 18:00", "change"],
    ["Cancel or change by 18:00 10 Dec", "change"],
    ["Partial refund if cancelled before 10 Dec 18:00", "partial_refund"],
    ["Partial refund if cancelled before 18:00 10 Dec", "partial_refund"],
  ])("reads %s at that time in the item's zone", (sentence, kind) => {
    expect(read(sentence)).toEqual({ status: "read", deadline: expect.objectContaining({ kind, local: "2026-12-10T18:00", zone: "Asia/Hong_Kong" }) });
  });

  it.each(["Dec 10 18:00", "Dec 10, 18:00", "10 Dec 2026 18:00", "Dec 10, 2026 18:00", "2026-12-10 18:00", "18:00, 10 Dec", "18:00, Dec 10, 2026", "18:00 2026-12-10"])("reads the date and time written as %s", (when) => {
    expect(at(`Free cancellation until ${when}`)).toBe("2026-12-10T18:00");
  });

  it("reads a single-digit hour and the edges of the day", () => {
    expect(["10 Dec 9:05", "10 Dec 00:00", "10 Dec 23:59", "0:30 10 Dec"].map((w) => at(`Free cancellation until ${w}`))).toEqual(["2026-12-10T09:05", "2026-12-10T00:00", "2026-12-10T23:59", "2026-12-10T00:30"]);
  });

  it("uses the zone the text names", () => {
    expect(read("Free cancellation until 10 Dec 18:00 (Japan time)")).toEqual({ status: "read", deadline: expect.objectContaining({ local: "2026-12-10T18:00", zone: "Asia/Tokyo" }) });
  });

  it("agrees with the same time written with am or pm", () => {
    expect(at("Free cancellation until 10 Dec 18:00 (6pm)")).toBe("2026-12-10T18:00");
  });
});

describe("a deadline whose 24-hour time cannot be read with confidence", () => {
  it.each(["10 Dec 25:00", "10 Dec 18:75", "10 Dec 24:00", "25:00 10 Dec", "18:75 10 Dec", "10 Dec 18:00:30", "10 Dec 18:00 (7pm)", "18:00 10 Dec 19:00", "10 Dec, at 18:00", "18:00 on 10 Dec", "18:00 Dec 10", "18:10 Dec 13"])("is unreadable: %s", (when) => {
    expect(read(`Free cancellation until ${when}`)).toEqual({ status: "unreadable" });
  });
});

describe("a deadline with a time it does not read as the deadline's time", () => {
  const patterns = ["Free cancellation until", "Non refundable after", "Cancel or change by", "Partial refund if cancelled before"];

  it.each(["10 Dec 2:45 hrs", "10 Dec 2:45h", "10 Dec 0:45 mins", "10 Dec 2:45 hours"])("is unreadable with a duration, never the date alone: %s", (when) => {
    expect(patterns.map((p) => read(`${p} ${when}`))).toEqual(patterns.map(() => ({ status: "unreadable" })));
  });

  it.each(["10 Dec 18:00 hrs", "10 Dec 18:00h", "10 Dec 18:00 h", "18:00 hrs 10 Dec", "10 Dec 6:00 p.m.", "10 Dec 13:00pm", "10 Dec 6:00pm or 7:00pm"])("is unreadable, never a midnight or end-of-day deadline: %s", (when) => {
    expect(patterns.map((p) => read(`${p} ${when}`))).toEqual(patterns.map(() => ({ status: "unreadable" })));
  });
});

describe("a deadline with a date and no time keeps today's rule", () => {
  it("starts the day, or ends it for non refundable after", () => {
    expect(at("Free cancellation until 10 Dec")).toBe("2026-12-10T00:00");
    expect(at("Cancel or change by 10 Dec")).toBe("2026-12-10T00:00");
    expect(at("Partial refund if cancelled before 10 Dec")).toBe("2026-12-10T00:00");
    expect(at("Non refundable after 10 Dec")).toBe("2026-12-11T00:00");
  });

  it("still reads a time with am or pm anywhere in the clause", () => {
    expect(at("Free cancellation until 10 Dec 6:00pm")).toBe("2026-12-10T18:00");
    expect(at("Free cancellation until 6pm 10 Dec")).toBe("2026-12-10T18:00");
  });
});
