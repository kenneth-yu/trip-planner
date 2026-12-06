import { describe, expect, it } from "vitest";
import { TRAVELERS } from "@/fixtures/december-trip";
import { present } from "@/testing/present";
import { fromLocal, isValidZone } from "../../time/format";
import { extractFromText, extractFromTextWithin, MAX_UNPARSED_CHARS, MAX_UNPARSED_LINES } from "./text";
import type { EmailInput } from "./types";
import htmlCx562 from "./fixtures/html-cx562.txt?raw";
import cx562Lines from "./fixtures/text-cx562-lines.txt?raw";
import cx562Yearless from "./fixtures/text-cx562-yearless.txt?raw";
import cx562 from "./fixtures/text-cx562.txt?raw";
import flightNoAirports from "./fixtures/text-flight-no-airports.txt?raw";
import nh147Cancelled from "./fixtures/text-nh147-cancelled.txt?raw";
import stayTimesEmail from "./fixtures/text-stay-times.txt?raw";
import stayEmail from "./fixtures/text-stay.txt?raw";

const ctx = { travelerIds: [TRAVELERS.kenny], homeZone: "America/New_York" };
const both = { travelerIds: [TRAVELERS.kenny, TRAVELERS.jacob], homeZone: "America/New_York" };
const NOV_2 = "2026-11-02T14:00:00.000Z";
const DEC_20 = "2026-12-20T14:00:00.000Z";

function textEmail(text: string, receivedAt: string | null = NOV_2): EmailInput {
  return { html: null, text, receivedAt };
}

function only(result: ReturnType<typeof extractFromText>) {
  expect(result.proposals).toHaveLength(1);
  return present(result.proposals[0]);
}

describe("a flight in plain text (CX562 from the December trip)", () => {
  const result = extractFromText(textEmail(cx562), ctx);
  const flight = only(result);

  it("is one needs review flight with the airports' own zones and instants", () => {
    expect(flight).toMatchObject({ type: "flight", title: "CX562", status: "needs_review", notes: "", startIsEstimated: false, endIsEstimated: false, location: null });
    expect(flight.flight).toEqual({ flightNumber: "CX562", fromAirport: "NRT", toAirport: "HKG", airline: "Cathay Pacific" });
    expect(flight.start).toEqual(fromLocal("2026-12-05T08:50", "Asia/Tokyo"));
    expect(flight.end).toEqual(fromLocal("2026-12-05T13:25", "Asia/Hong_Kong"));
    expect(Date.parse(flight.start.at)).toBe(Date.UTC(2026, 11, 4, 23, 50));
    expect(Date.parse(flight.end.at)).toBe(Date.UTC(2026, 11, 5, 5, 25));
    expect(flight.problems).toEqual([]);
  });

  it("keeps the booking reference in private and nothing from the email in notes", () => {
    expect(flight.private).toEqual([{ travelerId: TRAVELERS.kenny, bookingReference: "PLACEHOLDER_C" }]);
    expect(flight.notes).toBe("");
    expect(result.unparsed).toEqual([]);
    expect(result.cancelled).toBe(0);
  });

  it("does not pick a traveler when there are two", () => {
    const two = only(extractFromText(textEmail(cx562), both));
    expect(two.travelerIds).toEqual(both.travelerIds);
    expect(two.private).toEqual([{ travelerId: null, bookingReference: "PLACEHOLDER_C" }]);
  });

  it("reads the same flight when the details are on separate lines", () => {
    const lines = only(extractFromText(textEmail(cx562Lines), ctx));
    expect(lines.start).toEqual(flight.start);
    expect(lines.end).toEqual(flight.end);
    expect(lines.private).toEqual([{ travelerId: TRAVELERS.kenny, bookingReference: "PLACEHOLDER_C", seat: "27C" }]);
  });

  it("never reads the booking link", () => {
    const result = extractFromText(textEmail(cx562Lines), ctx);
    expect(JSON.stringify(result)).not.toMatch(/example\.test|https?:|manage/);
  });
});

describe("a date without a year", () => {
  const yearless = cx562Yearless;

  it("is the next such date on or after the sending date", () => {
    expect(only(extractFromText(textEmail(yearless, NOV_2), ctx)).start).toEqual(fromLocal("2026-12-05T08:50", "Asia/Tokyo"));
    expect(only(extractFromText(textEmail(yearless, DEC_20), ctx)).start).toEqual(fromLocal("2027-12-05T08:50", "Asia/Tokyo"));
  });

  it("is not read without a sending date: no proposal, the sentence is listed", () => {
    const result = extractFromText(textEmail(yearless, null), ctx);
    expect(result.proposals).toEqual([]);
    expect(result.unparsed).toEqual(["Flight CX562 from NRT to HKG, departs 8:50am Sat Dec 5 and lands 1:25pm.", "Booking reference: PLACEHOLDER_C"]);
  });

  it("takes the year inside the trip first, even when the sending date says otherwise", () => {
    const span = { start: "2026-12-01", end: "2026-12-15" };
    expect(only(extractFromTextWithin(textEmail(yearless, DEC_20), ctx, span)).start).toEqual(fromLocal("2026-12-05T08:50", "Asia/Tokyo"));
    expect(only(extractFromTextWithin(textEmail(yearless, null), ctx, span)).start).toEqual(fromLocal("2026-12-05T08:50", "Asia/Tokyo"));
  });
});

describe("a flight with parts missing", () => {
  it("with no airports uses the home zone and asks for both airports", () => {
    const flight = only(extractFromText(textEmail(flightNoAirports), ctx));
    expect(flight.status).toBe("needs_review");
    expect(flight.problems).toEqual(["Which airport does this flight leave from?", "Which airport does this flight land at?", "What time does this flight land?"]);
    expect(flight.start).toEqual(fromLocal("2026-12-05T08:50", "America/New_York"));
    expect(flight.end.zone).toBe("America/New_York");
    expect(flight.flight).toMatchObject({ fromAirport: "", toAirport: "" });
    expect(flight.endIsEstimated).toBe(true);
  });

  it("never turns a city name into an airport", () => {
    const flight = only(extractFromText(textEmail("Flight CX562 from Tokyo to Hong Kong on Dec 5, 2026 at 8:50am."), ctx));
    expect(flight.flight).toMatchObject({ fromAirport: "", toAirport: "" });
    expect(flight.start.zone).toBe("America/New_York");
  });

  it("starts the day in the zone and marks both times estimated when no time is written", () => {
    const flight = only(extractFromText(textEmail("Flight CX562 NRT to HKG on Dec 5, 2026."), ctx));
    expect(flight.start).toEqual(fromLocal("2026-12-05T00:00", "Asia/Tokyo"));
    expect(flight).toMatchObject({ startIsEstimated: true, endIsEstimated: true });
    expect(flight.problems).toEqual(["What time does this flight leave?", "What time does this flight land?"]);
    expect(Date.parse(flight.end.at)).toBeGreaterThanOrEqual(Date.parse(flight.start.at));
  });

  it("uses an arrival date written with the landing", () => {
    const flight = only(extractFromText(textEmail("Flight NH147 JFK to HND. Departs 12:55am Dec 1, 2026. Arrives 5:25am Dec 2, 2026."), ctx));
    expect(flight.end).toEqual(fromLocal("2026-12-02T05:25", "Asia/Tokyo"));
    expect(flight.problems).toEqual([]);
  });

  it("flags a landing that comes before the departure", () => {
    const flight = only(extractFromText(textEmail("Flight CX562 NRT to HKG. Departs 8:50pm Dec 5, 2026. Arrives 1:25am Dec 5, 2026."), ctx));
    expect(flight.problems).toEqual(["This ends before it starts. Check both times."]);
  });

  it("does not guess when three airports are named", () => {
    const flight = only(extractFromText(textEmail("Flight CX562 NRT HKG JFK on Dec 5, 2026 departs 8:50am arrives 1:25pm."), ctx));
    expect(flight.flight).toMatchObject({ fromAirport: "", toAirport: "" });
  });

  it("does not take month or weekday abbreviations in capitals for airports", () => {
    const flight = only(extractFromText(textEmail("FLIGHT CX562 SAT DEC 5 2026 NRT TO HKG"), ctx));
    expect(flight.flight).toMatchObject({ fromAirport: "NRT", toAirport: "HKG" });
  });

  it("ignores boarding times and booked-on dates", () => {
    const flight = only(extractFromText(textEmail("Booked on Nov 1, 2026.\nFlight CX562 NRT to HKG\nBoarding 8:20am\nDeparts 8:50am Dec 5, 2026\nArrives 1:25pm"), ctx));
    expect(flight.start).toEqual(fromLocal("2026-12-05T08:50", "Asia/Tokyo"));
    expect(flight.end).toEqual(fromLocal("2026-12-05T13:25", "Asia/Hong_Kong"));
  });

  it("lists the sentence when two unlabelled times could be either", () => {
    const result = extractFromText(textEmail("Flight CX562 NRT to HKG on Dec 5, 2026.\n8:20am\n8:50am\n1:25pm"), ctx);
    expect(only(result).problems).toContain("What time does this flight leave?");
    expect(result.unparsed).toEqual(["8:20am", "8:50am", "1:25pm"]);
  });
});

describe("an SMS-style flight with a 24-hour time after the date", () => {
  const sms = "CX 524 HKG-NRT 13 Dec 09:10";
  const departs = fromLocal("2026-12-13T09:10", "Asia/Hong_Kong");

  it("reads the time as the departure, local to the departure airport", () => {
    const flight = only(extractFromText(textEmail(sms), ctx));
    expect(flight.flight).toEqual({ flightNumber: "CX524", fromAirport: "HKG", toAirport: "NRT", airline: "Cathay Pacific" });
    expect(flight.start).toEqual(departs);
    expect(flight.start.at).toBe("2026-12-13T01:10:00.000Z");
    expect(flight.startIsEstimated).toBe(false);
  });

  it("leaves the landing for the person to fill in", () => {
    const flight = only(extractFromText(textEmail(sms), ctx));
    expect(flight.endIsEstimated).toBe(true);
    expect(flight.end).toEqual({ at: departs.at, zone: "Asia/Tokyo" });
    expect(flight.problems).toEqual(["What time does this flight land?"]);
  });

  it("reads the time inside the trip's span without a sending date", () => {
    const span = { start: "2026-12-01", end: "2026-12-15" };
    expect(only(extractFromTextWithin(textEmail(`${sms}, ref PLACEHOLDER2`, null), ctx, span)).start).toEqual(departs);
  });

  it.each(["CX 524 HKG-NRT 13 Dec 2026 09:10", "CX 524 HKG-NRT Dec 13 09:10", "CX 524 HKG-NRT Dec 13, 2026 09:10", "CX 524 HKG-NRT 13 Dec 9:10", "CX 524 HKG-NRT 2026-12-13 09:10"])("reads %s", (text) => {
    expect(only(extractFromText(textEmail(text), ctx)).start).toEqual(departs);
  });

  it.each(["CX 524 HKG-NRT 13 Dec 25:10", "CX 524 HKG-NRT 13 Dec 09:75"])("does not read %s as a time", (text) => {
    const flight = only(extractFromText(textEmail(text), ctx));
    expect(flight.start).toEqual(fromLocal("2026-12-13T00:00", "Asia/Hong_Kong"));
    expect(flight.startIsEstimated).toBe(true);
    expect(flight.problems).toContain("What time does this flight leave?");
  });

  it.each(["CX 524 HKG-NRT 13 Dec 2:45 hrs", "CX 524 HKG-NRT 13 Dec 2:45h"])("does not read the duration in %s as the departure", (text) => {
    const flight = only(extractFromText(textEmail(text), ctx));
    expect(flight.start).toEqual(fromLocal("2026-12-13T00:00", "Asia/Hong_Kong"));
    expect(flight).toMatchObject({ startIsEstimated: true, endIsEstimated: true });
    expect(flight.problems).toEqual(["What time does this flight leave?", "What time does this flight land?"]);
  });

  it("flags an unlabelled overnight line and lists it, as with am and pm", () => {
    const result = extractFromText(textEmail("CX 524 HKG-NRT 13 Dec 23:50 - 14 Dec 04:30"), ctx);
    const flight = only(result);
    expect(flight.start).toEqual(fromLocal("2026-12-13T23:50", "Asia/Hong_Kong"));
    expect(flight.problems).toEqual(["This ends before it starts. Check both times."]);
    expect(result.unparsed).toEqual(["CX 524 HKG-NRT 13 Dec 23:50 - 14 Dec 04:30"]);
    const twelveHour = extractFromText(textEmail("CX 524 HKG-NRT 13 Dec 11:50pm - 14 Dec 4:30am"), ctx);
    expect(only(twelveHour).problems).toEqual(flight.problems);
    expect(twelveHour.unparsed).toEqual(["CX 524 HKG-NRT 13 Dec 11:50pm - 14 Dec 4:30am"]);
  });

  it("with no time keeps the date only", () => {
    const flight = only(extractFromText(textEmail("CX 524 HKG-NRT 13 Dec"), ctx));
    expect(flight.start).toEqual(fromLocal("2026-12-13T00:00", "Asia/Hong_Kong"));
    expect(flight).toMatchObject({ startIsEstimated: true, endIsEstimated: true });
    expect(flight.problems).toEqual(["What time does this flight leave?", "What time does this flight land?"]);
  });

  it("does not read a 24-hour time after a boarding date", () => {
    const flight = only(extractFromText(textEmail("CX 524 HKG-NRT 13 Dec 2026. Boarding 13 Dec 08:30"), ctx));
    expect(flight.startIsEstimated).toBe(true);
  });
});

describe("flight numbers", () => {
  it("makes one proposal per distinct flight number", () => {
    const text = "Flight NH147 JFK to HND departs 12:55am Dec 1, 2026.\n\nFlight CX562 NRT to HKG departs 8:50am Dec 5, 2026.\n\nFlight CX562 again on Dec 5, 2026 lands 1:25pm.";
    const result = extractFromText(textEmail(text), ctx);
    expect(result.proposals.map((p) => p.title)).toEqual(["NH147", "CX562"]);
    expect(result.proposals[1].end).toEqual(fromLocal("2026-12-05T13:25", "Asia/Hong_Kong"));
  });

  it("makes no proposal when the date cannot be tied to the flight, and lists its sentence", () => {
    const result = extractFromText(textEmail("Flight CX562 from NRT to HKG, 8:50am.\n\nSee you on Dec 5, 2026."), ctx);
    expect(result.proposals).toEqual([]);
    expect(result.unparsed).toEqual(["Flight CX562 from NRT to HKG, 8:50am."]);
  });

  it("lists a sentence that names two flights instead of choosing", () => {
    const result = extractFromText(textEmail("Flights NH147 and CX562 are on Dec 5, 2026."), ctx);
    expect(result.proposals).toEqual([]);
    expect(result.unparsed).toEqual(["Flights NH147 and CX562 are on Dec 5, 2026."]);
  });

  it("ignores things that only look like flight numbers", () => {
    const result = extractFromText(textEmail("Seat 27C at gate A12 on Dec 5, 2026, total USD 450, PM 12, call 555 0100."), ctx);
    expect(result).toEqual({ proposals: [], unparsed: [], cancelled: 0 });
  });

  it("reads a flight number of an unknown airline when the sentence says flight", () => {
    expect(only(extractFromText(textEmail("Your flight ZZ12 departs Dec 5, 2026 at 8:50am."), ctx)).title).toBe("ZZ12");
  });
});

describe("stays", () => {
  it("needs a labelled check in and check out, uses 3pm and 11am as estimates", () => {
    const stay = only(extractFromText(textEmail(stayEmail), ctx));
    expect(stay).toMatchObject({ type: "stay", title: "Kestrel Hotel", status: "needs_review", notes: "", startIsEstimated: true, endIsEstimated: true });
    expect(stay.start).toEqual(fromLocal("2026-12-05T15:00", "Asia/Hong_Kong"));
    expect(stay.end).toEqual(fromLocal("2026-12-06T11:00", "Asia/Hong_Kong"));
    expect(stay.stay).toEqual({ propertyName: "Kestrel Hotel", kind: "hotel" });
    expect(stay.private).toEqual([{ travelerId: TRAVELERS.kenny, confirmationCode: "PLACEHOLDER_H" }]);
    expect(stay.problems).toEqual([]);
  });

  it("reads the times that are written", () => {
    const stay = only(extractFromText(textEmail(stayTimesEmail), ctx));
    expect(stay.start).toEqual(fromLocal("2026-12-05T16:00", "Asia/Hong_Kong"));
    expect(stay.end).toEqual(fromLocal("2026-12-06T10:00", "Asia/Hong_Kong"));
    expect(stay).toMatchObject({ startIsEstimated: false, endIsEstimated: false });
  });

  it("is not made from a check in alone, and the sentence is listed", () => {
    const result = extractFromText(textEmail("Hotel: Kestrel Hotel\nCheck-in: Sat Dec 5, 2026"), ctx);
    expect(result.proposals).toEqual([]);
    expect(result.unparsed).toEqual(["Check-in: Sat Dec 5, 2026"]);
  });

  it("asks where it is and what it is called when neither is labelled", () => {
    const stay = only(extractFromText(textEmail("Check-in: Dec 5, 2026\nCheck-out: Dec 6, 2026"), ctx));
    expect(stay.title).toBe("Stay");
    expect(stay.problems).toContain("What's it called? The email didn't say.");
    expect(stay.problems).not.toContain("What is this stay called?");
    expect(stay.problems).toHaveLength(2);
    expect(stay.start.zone).toBe("America/New_York");
  });

  it("reads two stays", () => {
    const text = "Hotel: Kestrel Hotel\nAddress: 42 Fife Street, Mong Kok, Kowloon, Hong Kong\nCheck-in: Dec 5, 2026\nCheck-out: Dec 6, 2026\n\nHotel: Hotel Kikyo Asakusa\nCheck-in: Dec 13, 2026\nCheck-out: Dec 15, 2026";
    expect(extractFromText(textEmail(text), ctx).proposals.map((p) => [p.title, p.start.at.slice(0, 10)])).toEqual([
      ["Kestrel Hotel", "2026-12-05"],
      ["Hotel Kikyo Asakusa", "2026-12-13"],
    ]);
  });

  it("does not use a name or address that carries a link", () => {
    const stay = only(extractFromText(textEmail("Hotel: https://example.test/h?c=1\nCheck-in: Dec 5, 2026\nCheck-out: Dec 6, 2026"), ctx));
    expect(stay.title).toBe("Stay");
    expect(JSON.stringify(stay)).not.toContain("example.test");
  });

  it("flags a check out before the check in", () => {
    const stay = only(extractFromText(textEmail("Hotel: Kestrel Hotel\nCheck-in: Dec 6, 2026\nCheck-out: Dec 5, 2026"), ctx));
    expect(stay.problems).toContain("This ends before it starts. Check both times.");
  });
});

describe("deadlines", () => {
  const flight = "Flight NH147 JFK to HND departs 12:55am Dec 1, 2026 and lands 5:25am Dec 2, 2026.\n\n";

  it("reads free cancellation in the zone it names", () => {
    const p = only(extractFromText(textEmail(`${flight}Free cancellation until Nov 28 11:59pm (Japan time)`), ctx));
    expect(p.deadlines).toEqual([{ kind: "free_cancellation", at: fromLocal("2026-11-28T23:59", "Asia/Tokyo"), consequence: "Non refundable after this", source: "parsed" }]);
  });

  it("does not mistake the deadline's date and time for the flight's", () => {
    const p = only(extractFromText(textEmail("Flight NH147 JFK to HND departs 12:55am Dec 1, 2026 and lands 5:25am Dec 2, 2026.\nFree cancellation until Nov 28 11:59pm (Japan time)"), ctx));
    expect(p.problems).toEqual([]);
    expect(p.start).toEqual(fromLocal("2026-12-01T00:55", "America/New_York"));
    expect(p.deadlines).toHaveLength(1);
  });

  it("is a deadline, not a cancellation", () => {
    const result = extractFromText(textEmail(`${flight}Free cancellation until Nov 28 11:59pm (Japan time)`), ctx);
    expect(result.cancelled).toBe(0);
    expect(result.proposals).toHaveLength(1);
  });

  it("uses the proposal's zone when no zone is named", () => {
    const p = only(extractFromText(textEmail(`${flight}Cancel or change by Nov 29 10:00am`), ctx));
    expect(p.deadlines).toEqual([{ kind: "change", at: fromLocal("2026-11-29T10:00", "America/New_York"), consequence: "Changes cost extra after this", source: "parsed" }]);
  });

  it("reads each kind with its fixed consequence", () => {
    const text = `${flight}Non refundable after Nov 30 6:00pm.\nPartial refund if cancelled before Nov 29 9:00am.`;
    const p = only(extractFromText(textEmail(text), ctx));
    expect(p.deadlines.map((d) => [d.kind, d.consequence])).toEqual([
      ["free_cancellation", "Non refundable after this"],
      ["partial_refund", "Only a partial refund before this, none after"],
    ]);
  });

  it("with no clock, non refundable after means the end of that day", () => {
    const p = only(extractFromText(textEmail(`${flight}Non refundable after Nov 30.`), ctx));
    expect(p.deadlines[0].at).toEqual(fromLocal("2026-12-01T00:00", "America/New_York"));
  });

  it("looks forward from the sending date, never back", () => {
    const p = only(extractFromText(textEmail(`${flight}Free cancellation until Nov 28 11:59pm (Japan time)`, DEC_20), ctx));
    expect(p.deadlines[0].at).toEqual(fromLocal("2027-11-28T23:59", "Asia/Tokyo"));
  });

  it("lists a deadline sentence whose date cannot be read", () => {
    const result = extractFromText(textEmail(`${flight}Free cancellation until Nov 28 11:59pm (Japan time)`, null), ctx);
    expect(only(result).deadlines).toEqual([]);
    expect(result.unparsed).toEqual(["Free cancellation until Nov 28 11:59pm (Japan time)"]);
  });

  it("is not attached to a proposal when it is unclear which one it belongs to", () => {
    const text = "Flight NH147 JFK to HND departs 12:55am Dec 1, 2026.\n\nFlight CX562 NRT to HKG departs 8:50am Dec 5, 2026.\n\nFree cancellation until Nov 28 11:59pm (Japan time)";
    const result = extractFromText(textEmail(text), ctx);
    expect(result.proposals.flatMap((p) => p.deadlines)).toEqual([]);
    expect(result.unparsed).toEqual(["Free cancellation until Nov 28 11:59pm (Japan time)"]);
  });
});

describe("cancellations", () => {
  it("make no proposal and are counted", () => {
    expect(extractFromText(textEmail("Your booking NH147 has been cancelled."), ctx)).toEqual({ proposals: [], unparsed: [], cancelled: 1 });
    expect(extractFromText(textEmail(nh147Cancelled), ctx)).toEqual({ proposals: [], unparsed: [], cancelled: 1 });
  });

  it.each(["Your reservation is cancelled.", "The flight was canceled by the airline.", "Cancellation confirmed.", "Your cancellation has been confirmed."])("reads %s", (sentence) => {
    expect(extractFromText(textEmail(sentence), ctx).cancelled).toBe(1);
  });

  it.each([
    "Free cancellation until Nov 28 11:59pm (Japan time)",
    "Partial refund if cancelled before Nov 29 9:00am.",
    "Your booking has not been cancelled.",
    "This booking can be cancelled free of charge.",
    "Cancel or change by Nov 29 10:00am.",
  ])("does not read %s as a cancellation", (sentence) => {
    expect(extractFromText(textEmail(sentence), ctx).cancelled).toBe(0);
  });
});

describe("what could not be read", () => {
  it("is an empty result for a long email with no bookings", () => {
    const long = Array.from({ length: 400 }, (_, i) => `Newsletter item ${i}: summer sale, free shipping over $50, visit our stores on weekends.`).join("\n");
    expect(extractFromText(textEmail(long), ctx)).toEqual({ proposals: [], unparsed: [], cancelled: 0 });
  });

  it("is an empty result for no text at all", () => {
    expect(extractFromText({ html: null, text: null, receivedAt: null }, ctx)).toEqual({ proposals: [], unparsed: [], cancelled: 0 });
    expect(extractFromText(textEmail("See you soon."), ctx)).toEqual({ proposals: [], unparsed: [], cancelled: 0 });
  });

  it("lists a labelled code that no booking claimed", () => {
    const result = extractFromText(textEmail("Booking reference: PLACEHOLDER_C"), ctx);
    expect(result.proposals).toEqual([]);
    expect(result.unparsed).toEqual(["Booking reference: PLACEHOLDER_C"]);
  });

  it("never lists more than 10 lines of 300 characters, and says when there is more", () => {
    const lines = Array.from({ length: 60 }, (_, i) => `Flight CX${500 + i} leaves from NRT soon ${"x".repeat(400)}`).join("\n");
    const { unparsed, proposals } = extractFromText(textEmail(lines, null), ctx);
    expect(proposals).toEqual([]);
    expect(unparsed).toHaveLength(MAX_UNPARSED_LINES);
    for (const line of unparsed) expect(line.length).toBeLessThanOrEqual(MAX_UNPARSED_CHARS);
    expect(unparsed.at(-1)).toBe("This email has more booking facts than we read at once. Add the rest by hand.");
  });

  it("lists the same sentence once", () => {
    const text = Array.from({ length: 5 }, () => "Flight CX562 from NRT to HKG, 8:50am.").join("\n\n");
    expect(extractFromText(textEmail(text), ctx).unparsed).toEqual(["Flight CX562 from NRT to HKG, 8:50am."]);
  });

  it("drops a sentence with a link instead of showing it", () => {
    for (const bad of ["Flight CX562 details: https://example.test/m?t=SECRET", "Flight CX562 at www.example.test/m", "Flight CX562 mail pat@example.test"]) {
      const result = extractFromText(textEmail(bad), ctx);
      expect(result.proposals).toEqual([]);
      expect(result.unparsed).toEqual([]);
    }
  });

  it("drops a sentence with a passenger name and never reads the name", () => {
    const result = extractFromText(textEmail("Passenger: Pat Example, flight CX562 from NRT to HKG on Dec 5.", null), ctx);
    expect(result).toEqual({ proposals: [], unparsed: [], cancelled: 0 });
  });

  it("keeps the passenger line out of every proposal", () => {
    const result = extractFromText(textEmail("Passenger: Pat Example\nFlight CX562 NRT to HKG departs 8:50am Dec 5, 2026 lands 1:25pm.\nPassenger name: Sam Example"), ctx);
    expect(JSON.stringify(result)).not.toContain("Example");
    expect(result.proposals).toHaveLength(1);
  });

  it("never reads an airport, a time or a seat out of a passenger line", () => {
    const named = textEmail("Flight CX562 departs 8:50am Dec 5, 2026 and lands 1:25pm.\nPassenger: KIM/ADA MS, seat 12A, arrives 3pm");
    const flight = only(extractFromText(named, ctx));
    expect(flight.flight).toMatchObject({ fromAirport: "", toAirport: "" });
    expect(flight.problems).toEqual(["Which airport does this flight leave from?", "Which airport does this flight land at?"]);
    expect(flight.end).toEqual(fromLocal("2026-12-05T13:25", "America/New_York"));
    expect(flight.private).toEqual([]);
  });

  it("reads thousands of stays in a single paragraph and keeps 50", () => {
    const stays = "Check-in: Dec 1, 2026\nCheck-out: Dec 2, 2026\n".repeat(10000);
    const result = extractFromText(textEmail(stays), ctx);
    expect(result.proposals).toHaveLength(50);
    expect(result.unparsed.length).toBeLessThanOrEqual(MAX_UNPARSED_LINES);
  });

  it("reads at most 50 proposals and says so", () => {
    const text = Array.from({ length: 80 }, (_, i) => `Flight CX${100 + i} NRT to HKG departs 8:50am Dec 5, 2026.`).join("\n\n");
    const result = extractFromText(textEmail(text), ctx);
    expect(result.proposals).toHaveLength(50);
    expect(result.unparsed).toEqual(["This email has more booking facts than we read at once. Add the rest by hand."]);
  });
});

describe("html emails", () => {
  const html = htmlCx562;

  it("read the same as the text twin", () => {
    const twin = extractFromText(textEmail(cx562), ctx);
    const fromHtml = extractFromText({ html, text: null, receivedAt: NOV_2 }, ctx);
    expect(fromHtml).toEqual(twin);
    expect(fromHtml.proposals).toHaveLength(1);
  });

  it("do not read what is in a script or style", () => {
    expect(JSON.stringify(extractFromText({ html, text: null, receivedAt: NOV_2 }, ctx))).not.toContain("ZZ999");
  });

  it("use the text part when there is one, and the html when the text is empty", () => {
    expect(extractFromText({ html: null, text: cx562, receivedAt: NOV_2 }, ctx).proposals).toHaveLength(1);
    expect(extractFromText({ html, text: "", receivedAt: NOV_2 }, ctx).proposals).toHaveLength(1);
  });

  it("an empty html part does not hide the text", () => {
    expect(extractFromText({ html: "", text: cx562, receivedAt: NOV_2 }, ctx).proposals).toHaveLength(1);
  });
});

describe("limits", () => {
  it("reads a huge email without trouble", () => {
    const huge = "Flight NH147 free cancellation until Check in 3pm ".repeat(40000);
    const result = extractFromText(textEmail(huge), ctx);
    expect(result.unparsed.length).toBeLessThanOrEqual(MAX_UNPARSED_LINES);
  });

  it("every proposal is sound whatever the zones", () => {
    const result = extractFromText(textEmail(cx562Lines), ctx);
    for (const p of result.proposals) {
      expect(isValidZone(p.start.zone)).toBe(true);
      expect(isValidZone(p.end.zone)).toBe(true);
    }
  });
});

describe("a deadline with a 24-hour time next to an SMS-style flight", () => {
  const sms = "CX 524 HKG-NRT 13 Dec 09:10";

  it.each(["Free cancellation until 10 Dec 18:00", "Free cancellation until 18:00 10 Dec"])("gives the flight and a deadline at 18:00 in the flight's zone: %s", (line) => {
    const result = extractFromText(textEmail(`${sms}\n${line}`), ctx);
    const flight = only(result);
    expect(flight.start).toEqual(fromLocal("2026-12-13T09:10", "Asia/Hong_Kong"));
    expect(flight.deadlines).toEqual([{ kind: "free_cancellation", at: fromLocal("2026-12-10T18:00", "Asia/Hong_Kong"), consequence: "Non refundable after this", source: "parsed" }]);
    expect(result.unparsed).toEqual([]);
  });

  it("uses the zone the text names", () => {
    const flight = only(extractFromText(textEmail(`${sms}\nFree cancellation until 10 Dec 18:00 (Japan time)`), ctx));
    expect(flight.deadlines.map((d) => d.at)).toEqual([fromLocal("2026-12-10T18:00", "Asia/Tokyo")]);
  });

  it.each(["Free cancellation until 10 Dec 25:00", "Free cancellation until 10 Dec 18:75"])("gives no deadline and lists the sentence when the time is invalid: %s", (line) => {
    const result = extractFromText(textEmail(`${sms}\n${line}`), ctx);
    expect(only(result).deadlines).toEqual([]);
    expect(result.unparsed).toEqual([line]);
  });

  it.each(["Free cancellation until 10 Dec 2:45 hrs", "Free cancellation until 10 Dec 18:00 hrs", "Free cancellation until 10 Dec 18:00h", "Free cancellation until 10 Dec 6:00 p.m."])("gives no deadline and lists the sentence when a time is not read as the deadline's: %s", (line) => {
    const result = extractFromText(textEmail(`${sms}\n${line}`), ctx);
    expect(only(result).deadlines).toEqual([]);
    expect(result.unparsed).toEqual([line]);
  });
});

describe("a deadline with a 24-hour time next to a stay", () => {
  it("gives a deadline at 18:00 in the stay's zone", () => {
    const stay = only(extractFromText(textEmail(`${stayEmail}\nFree cancellation until 3 Dec 18:00`), ctx));
    expect(stay.type).toBe("stay");
    expect(stay.deadlines.map((d) => [d.kind, d.at])).toEqual([["free_cancellation", fromLocal("2026-12-03T18:00", "Asia/Hong_Kong")]]);
  });
});
