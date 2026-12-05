import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { FUZZ_SEED, fuzzParams } from "../fuzz-config";
import { clockAfterDate, clockBeforeDate, findDates, firstOnOrAfter, insideSpan, isoOf, receivedDay, yearlessDates } from "./text-dates";

const never = () => null;
const isoDay = fc.date({ min: new Date("2000-01-01T00:00:00Z"), max: new Date("2060-01-01T00:00:00Z"), noInvalidDate: true }).map((d) => d.toISOString().slice(0, 10));
const monthDay = fc.record({ month: fc.integer({ min: 1, max: 12 }), day: fc.integer({ min: 1, max: 31 }) });

describe("clockAfterDate", () => {
  const clock = (text: string) => clockAfterDate(text, findDates(text, never)[0]);

  it("reads a 24-hour time written right after the date", () => {
    expect(["13 Dec 09:10", "13 Dec 2026 09:10", "Dec 13 09:10", "Dec 13, 2026 09:10", "13 Dec 9:10", "13 Dec 00:00", "13 Dec 23:59", "2026-12-13 09:10"].map(clock)).toEqual(["09:10", "09:10", "09:10", "09:10", "09:10", "00:00", "23:59", "09:10"]);
  });

  it("is not a time when it is a duration", () => {
    expect(["13 Dec 2:45 hrs", "13 Dec 2:45h", "13 Dec 2:45 hr", "13 Dec 2:45 hours", "13 Dec 0:45 mins", "13 Dec 0:45m", "13 Dec 0:45 minutes", "13 Dec 2:45 H"].map(clock)).toEqual([null, null, null, null, null, null, null, null]);
  });

  it("is not a time when the hour or minute is out of range, or when there is none", () => {
    expect(["13 Dec 25:10", "13 Dec 09:75", "13 Dec 24:00", "13 Dec", "13 Dec 0910", "13 Dec 09:10:30", "13 Dec, gate 09:10"].map(clock)).toEqual([null, null, null, null, null, null, null]);
  });

  it("leaves a time with am or pm to the 12-hour reader", () => {
    expect(["13 Dec 9:10am", "13 Dec 9:10 PM", "13 Dec 9:10 a.m."].map(clock)).toEqual([null, null, null]);
  });
});

describe("findDates", () => {
  it("reads dates written with a year", () => {
    const text = "Dec 1, 2026 and 1 December 2026 and 2026-12-01 and SAT DEC 5 2026 and 5th Sept. 2026";
    expect(findDates(text, never).map((d) => d.iso)).toEqual(["2026-12-01", "2026-12-01", "2026-12-01", "2026-12-05", "2026-09-05"]);
  });

  it("marks which dates carried a year", () => {
    expect(findDates("Dec 5, 2026 then Dec 6", never).map((d) => d.hasYear)).toEqual([true, false]);
  });

  it("hands a date without a year to the resolver and keeps its place in the text", () => {
    const [d] = findDates("Sat Dec 5, 8:50am", (md) => `Y-${md.month}-${md.day}`);
    expect(d).toMatchObject({ iso: "Y-12-5", hasYear: false, index: 4 });
  });

  it("does not read a time as a year", () => {
    expect(findDates("Dec 5 1930", never)[0]).toMatchObject({ hasYear: false });
    expect(findDates("Dec 5, 2026:30", never)[0]).toMatchObject({ hasYear: false });
  });

  it("reads an impossible date as unreadable, not as another day", () => {
    expect(findDates("Feb 30, 2026 and 2026-13-01 and 2026-02-29 and Dec 32", never).map((d) => d.iso)).toEqual([null, null, null, null]);
  });

  it("reads a leap day only in a leap year", () => {
    expect(findDates("Feb 29, 2028", never)[0].iso).toBe("2028-02-29");
  });

  it("does not take the word may or plain words for months", () => {
    expect(findDates("you may 5 times, the mar 5", never)).toEqual([]);
    expect(findDates("Mayor 5", never)).toEqual([]);
  });

  it("refuses years outside 1970 to 2100", () => {
    expect(isoOf(1969, 1, 1)).toBeNull();
    expect(isoOf(2101, 1, 1)).toBeNull();
    expect(isoOf(2026, 12, 1)).toBe("2026-12-01");
  });
});

describe("receivedDay", () => {
  it("is the UTC day of the sending instant, or null when unusable", () => {
    expect(receivedDay("2026-11-02T14:00:00.000Z")).toBe("2026-11-02");
    expect(receivedDay(null)).toBeNull();
    expect(receivedDay("not a date")).toBeNull();
    expect(receivedDay("1800-01-01T00:00:00Z")).toBeNull();
  });
});

describe("yearless dates", () => {
  const span = { start: "2026-12-01", end: "2026-12-15" };
  const dec5 = { month: 12, day: 5 };

  it("take the next occurrence on or after the sending day", () => {
    expect(yearlessDates(null, "2026-11-02T14:00:00.000Z")(dec5)).toBe("2026-12-05");
    expect(yearlessDates(null, "2026-12-20T14:00:00.000Z")(dec5)).toBe("2027-12-05");
    expect(yearlessDates(null, "2026-12-05T23:00:00.000Z")(dec5)).toBe("2026-12-05");
  });

  it("are not read without a sending time or a trip", () => {
    expect(yearlessDates(null, null)(dec5)).toBeNull();
  });

  it("take the year inside the trip before looking at the sending time", () => {
    expect(yearlessDates(span, "2026-12-20T14:00:00.000Z")(dec5)).toBe("2026-12-05");
    expect(yearlessDates(span, null)(dec5)).toBe("2026-12-05");
  });

  it("fall back to the sending time when the trip does not contain the date", () => {
    expect(yearlessDates(span, "2026-11-02T14:00:00.000Z")({ month: 11, day: 28 })).toBe("2026-11-28");
    expect(yearlessDates(span, null)({ month: 11, day: 28 })).toBeNull();
  });

  it("find the right year for a trip that crosses new year", () => {
    const crossing = { start: "2026-12-28", end: "2027-01-04" };
    expect(insideSpan({ month: 1, day: 2 }, crossing)).toBe("2027-01-02");
    expect(insideSpan({ month: 12, day: 30 }, crossing)).toBe("2026-12-30");
  });

  it("read Feb 29 as the next leap day", () => {
    expect(firstOnOrAfter({ month: 2, day: 29 }, "2026-03-01")).toBe("2028-02-29");
  });

  it(`never go backwards from the sending day (seed ${FUZZ_SEED})`, () => {
    fc.assert(
      fc.property(monthDay, isoDay, (md, day) => {
        const got = firstOnOrAfter(md, day);
        if (got === null) return;
        expect(got >= day).toBe(true);
        expect(Number(got.slice(5, 7))).toBe(md.month);
        expect(Number(got.slice(8, 10))).toBe(md.day);
        const earlier = isoOf(Number(got.slice(0, 4)) - 1, md.month, md.day);
        if (earlier !== null) expect(earlier < day).toBe(true);
      }),
      fuzzParams(),
    );
  });

  it(`only returns a trip date inside the trip when a trip is given (seed ${FUZZ_SEED})`, () => {
    fc.assert(
      fc.property(monthDay, isoDay, isoDay, (md, a, b) => {
        const [start, end] = a <= b ? [a, b] : [b, a];
        const got = insideSpan(md, { start, end });
        if (got !== null) expect(got >= start && got <= end).toBe(true);
      }),
      fuzzParams(),
    );
  });
});

describe("clockBeforeDate", () => {
  const clock = (text: string) => clockBeforeDate(text, findDates(text, never)[0]);

  it("reads a 24-hour time written right before the date", () => {
    expect(["09:10 13 Dec", "09:10 13 Dec 2026", "09:10, Dec 13", "09:10, Dec 13 2026", "9:10 13 Dec", "00:00 13 Dec", "23:59 13 Dec", "until 09:10 2026-12-13"].map(clock)).toEqual(["09:10", "09:10", "09:10", "09:10", "09:10", "00:00", "23:59", "09:10"]);
  });

  it("is not a time when it is out of range, a duration, has am or pm, or is not right before the date", () => {
    expect(["25:10 13 Dec", "09:75 13 Dec", "24:00 13 Dec", "13 Dec", "0910 13 Dec", "08:09:10 13 Dec", "2:45 hrs 13 Dec", "9:10am 13 Dec", "09:10 on 13 Dec"].map(clock)).toEqual([null, null, null, null, null, null, null, null, null]);
  });
});
