import { describe, expect, it } from "vitest";
import { TRAVELERS } from "@/fixtures/december-trip";
import { present } from "@/testing/present";
import { DEFAULT_CHECK_IN, DEFAULT_CHECK_OUT, type MapContext } from "../calendar-event";
import { fromLocal } from "../../time/format";
import flightNh147 from "./fixtures/jsonld-flight-nh147.html?raw";
import twoPassengers from "./fixtures/jsonld-two-passengers.html?raw";
import graphStayAndEvent from "./fixtures/jsonld-graph-stay-and-event.html?raw";
import confirmedAndCancelled from "./fixtures/jsonld-confirmed-and-cancelled.html?raw";
import oneBadBlock from "./fixtures/jsonld-one-bad-block.html?raw";
import flightCx562 from "./fixtures/jsonld-flight-cx562.txt?raw";
import stayRepeated from "./fixtures/jsonld-stay-repeated.html?raw";
import flightRepeated from "./fixtures/jsonld-flight-repeated.html?raw";
import statusObject from "./fixtures/jsonld-status-object.html?raw";
import { parseReservations } from "./reservations";
import type { EmailInput } from "./types";

const ctx: MapContext = { travelerIds: [TRAVELERS.kenny], homeZone: "America/New_York" };
const twoTravelers: MapContext = { travelerIds: [TRAVELERS.kenny, TRAVELERS.jacob], homeZone: "America/New_York" };

const TOO_MUCH = "This email has more bookings than we read at once. Add the rest by hand.";
const BAD_JSON = "Some booking details in this email couldn't be read.";
const BAD_BOOKING = "One booking in this email couldn't be read. Add it by hand.";
const NOT_CONFIRMED = "The email says this booking isn't confirmed yet.";
const ENDS_BEFORE = "This ends before it starts. Check both times.";
const NO_NAME = "What's it called? The email didn't say.";

function email(html: string): EmailInput {
  return { html, text: null, receivedAt: "2026-11-02T14:00:00.000Z" };
}

function page(...blocks: unknown[]): string {
  const scripts = blocks.map((b) => `<script type="application/ld+json">${typeof b === "string" ? b : JSON.stringify(b)}</script>`);
  return `<html><body><p>Booking</p>${scripts.join("\n")}</body></html>`;
}

function flight(overrides: Record<string, unknown> = {}, reservationFor: Record<string, unknown> = {}) {
  return {
    "@context": "http://schema.org",
    "@type": "FlightReservation",
    reservationNumber: "PLACEHOLDER_A",
    reservationFor: {
      "@type": "Flight",
      flightNumber: "NH147",
      airline: { "@type": "Airline", iataCode: "NH" },
      departureAirport: { "@type": "Airport", iataCode: "JFK" },
      departureTime: "2026-12-01T00:55:00-05:00",
      arrivalAirport: { "@type": "Airport", iataCode: "HND" },
      arrivalTime: "2026-12-02T05:25:00+09:00",
      ...reservationFor,
    },
    ...overrides,
  };
}

function lodging(overrides: Record<string, unknown> = {}) {
  return {
    "@type": "LodgingReservation",
    reservationNumber: "PLACEHOLDER_H",
    checkinTime: "2026-12-02",
    checkoutTime: "2026-12-05",
    reservationFor: {
      "@type": "LodgingBusiness",
      name: "Hotel Kikyo Asakusa",
      address: { "@type": "PostalAddress", streetAddress: "2-14-3 Asakusa, Taito-ku", addressLocality: "Tokyo", addressCountry: "JP" },
    },
    ...overrides,
  };
}

const nh147Start = fromLocal("2026-12-01T00:55", "America/New_York");
const nh147End = fromLocal("2026-12-02T05:25", "Asia/Tokyo");

describe("parseReservations: flights", () => {
  it("reads NH147 JFK to HND with the airports' zones and the code sealed in private", () => {
    const result = parseReservations(email(flightNh147), ctx);
    expect(result.unparsed).toEqual([]);
    expect(result.cancelled).toBe(0);
    const p = present(result.proposals[0]);
    expect(result.proposals).toHaveLength(1);
    expect(p).toMatchObject({
      type: "flight",
      title: "NH147",
      start: nh147Start,
      end: nh147End,
      startIsEstimated: false,
      endIsEstimated: false,
      location: null,
      flight: { flightNumber: "NH147", fromAirport: "JFK", toAirport: "HND", airline: "ANA" },
      travelerIds: [TRAVELERS.kenny],
      notes: "",
      status: "confirmed",
      problems: [],
      deadlines: [],
    });
    expect(p.start.zone).toBe("America/New_York");
    expect(p.end.zone).toBe("Asia/Tokyo");
    expect(p.private).toEqual([{ travelerId: TRAVELERS.kenny, confirmationCode: "PLACEHOLDER_A", seat: "41F", price: { amount: "1234.50", currency: "USD" } }]);
  });

  it("never carries links, names, contact details or tickets into the result", () => {
    const json = JSON.stringify(parseReservations(email(flightNh147), ctx));
    for (const leaked of ["modifyReservationUrl", "cancelReservationUrl", "checkinUrl", "potentialAction", "underName", "PLACEHOLDER_TOKEN", "PLACEHOLDER PASSENGER", "example.test", "555-0100", "PLACEHOLDER_TICKET", "Placeholder Air", "Placeholder Departure"]) {
      expect(json).not.toContain(leaked);
    }
  });

  it("merges one reservation per passenger into one proposal with a private row each", () => {
    const result = parseReservations(email(twoPassengers), ctx);
    expect(result.proposals).toHaveLength(1);
    const p = present(result.proposals[0]);
    expect(p.private).toEqual([
      { travelerId: null, confirmationCode: "PLACEHOLDER_A", seat: "41F" },
      { travelerId: null, confirmationCode: "PLACEHOLDER_B", seat: "41D" },
    ]);
    expect(p.travelerIds).toEqual([TRAVELERS.kenny]);
    expect(p.status).toBe("confirmed");
  });

  it("leaves the traveler unset when the trip has two travelers and one reservation", () => {
    const p = present(parseReservations(email(page(flight())), twoTravelers).proposals[0]);
    expect(p.private).toEqual([{ travelerId: null, confirmationCode: "PLACEHOLDER_A" }]);
    expect(p.travelerIds).toEqual([TRAVELERS.kenny, TRAVELERS.jacob]);
  });

  it("keeps different flights as separate proposals in the order they appear", () => {
    const second = flight({ reservationNumber: "PLACEHOLDER_B" }, { flightNumber: "CX562", airline: { iataCode: "CX" }, departureAirport: { iataCode: "NRT" }, departureTime: "2026-12-05T09:00:00+09:00", arrivalAirport: { iataCode: "HKG" }, arrivalTime: "2026-12-05T13:25:00+08:00" });
    const result = parseReservations(email(page(flight(), second)), ctx);
    expect(result.proposals.map((p) => p.title)).toEqual(["NH147", "CX562"]);
    expect(result.proposals.map((p) => p.private[0]?.travelerId)).toEqual([TRAVELERS.kenny, TRAVELERS.kenny]);
  });

  it("reads local times in each airport's zone when the email has no offset", () => {
    const p = present(parseReservations(email(page(flight({}, { departureTime: "2026-12-01T00:55:00", arrivalTime: "2026-12-02T05:25" }))), ctx).proposals[0]);
    expect(p.start).toEqual(nh147Start);
    expect(p.end).toEqual(nh147End);
    expect(p.status).toBe("confirmed");
    expect(p.problems).toEqual([]);
  });

  it("never takes a zone from the offset when the airport is unknown", () => {
    const p = present(parseReservations(email(page(flight({}, { arrivalAirport: { iataCode: "ZZZ" }, arrivalTime: "2026-12-02T05:25:00+09:00" }))), ctx).proposals[0]);
    expect(p.status).toBe("needs_review");
    expect(p.problems).toEqual(["Which airport does this flight land at?"]);
    expect(p.end.zone).toBe("America/New_York");
    expect(p.end.at).toBe(nh147End.at);
    expect(p.flight?.toAirport).toBe("ZZZ");
  });

  it("asks for the departure airport when none is given", () => {
    const p = present(parseReservations(email(page(flight({}, { departureAirport: undefined }))), ctx).proposals[0]);
    expect(p.problems).toEqual(["Which airport does this flight leave from?"]);
    expect(p.flight?.fromAirport).toBe("");
    expect(p.start.zone).toBe("America/New_York");
  });

  it("flags a wall clock that disagrees with the airport's zone", () => {
    const p = present(parseReservations(email(page(flight({}, { arrivalTime: "2026-12-02T05:25:00+08:00" }))), ctx).proposals[0]);
    expect(p.status).toBe("needs_review");
    expect(p.problems).toEqual(["The email's time for this flight does not match HND time. Check it."]);
    expect(p.end.zone).toBe("Asia/Tokyo");
    expect(p.end.at).toBe("2026-12-01T21:25:00.000Z");
  });

  it("estimates the landing when the email has no arrival time", () => {
    const p = present(parseReservations(email(page(flight({}, { arrivalTime: undefined }))), ctx).proposals[0]);
    expect(p.endIsEstimated).toBe(true);
    expect(p.end).toEqual({ at: nh147Start.at, zone: "Asia/Tokyo" });
    expect(p.problems).toEqual(["When does this flight land?"]);
    expect(p.status).toBe("needs_review");
  });

  it("does not double the airline prefix and adds it when missing", () => {
    expect(present(parseReservations(email(page(flight({}, { flightNumber: "NH147" }))), ctx).proposals[0]).title).toBe("NH147");
    expect(present(parseReservations(email(page(flight({}, { flightNumber: "147" }))), ctx).proposals[0]).title).toBe("NH147");
    expect(present(parseReservations(email(page(flight({}, { flightNumber: 147 }))), ctx).proposals[0]).title).toBe("NH147");
    expect(present(parseReservations(email(page(flight({}, { flightNumber: "nh 147", airline: undefined }))), ctx).proposals[0]).title).toBe("NH147");
  });

  it("reports a flight with no readable number or departure time as unread", () => {
    for (const reservationFor of [{ flightNumber: "147", airline: undefined }, { flightNumber: undefined }, { departureTime: undefined }, { departureTime: "next Tuesday" }, { departureTime: "0001-12-01T00:55:00" }, { arrivalTime: "2999-01-01T00:00:00Z" }]) {
      expect(parseReservations(email(page(flight({}, reservationFor))), ctx)).toEqual({ proposals: [], unparsed: [BAD_BOOKING], cancelled: 0 });
    }
  });

  it("flags an arrival before the departure", () => {
    const p = present(parseReservations(email(page(flight({}, { arrivalTime: "2026-11-30T05:25:00+09:00" }))), ctx).proposals[0]);
    expect(p.problems).toContain(ENDS_BEFORE);
  });

  it("drops a price that does not parse and a code that is too long", () => {
    const p = present(parseReservations(email(page(flight({ totalPrice: "about 100", priceCurrency: "USD", reservationNumber: "X".repeat(200) }))), ctx).proposals[0]);
    expect(p.private).toEqual([]);
  });

  it("makes a pending or held reservation a proposal that needs review", () => {
    for (const status of ["http://schema.org/ReservationPending", "https://schema.org/ReservationHold", "ReservationHold"]) {
      const p = present(parseReservations(email(page(flight({ reservationStatus: status }))), ctx).proposals[0]);
      expect(p.status).toBe("needs_review");
      expect(p.problems).toEqual([NOT_CONFIRMED]);
    }
  });

  it("treats any other status as confirmed", () => {
    for (const status of ["http://schema.org/ReservationConfirmed", "http://schema.org/Confirmed", "something else", 4]) {
      expect(present(parseReservations(email(page(flight({ reservationStatus: status }))), ctx).proposals[0]).status).toBe("confirmed");
    }
  });
});

describe("parseReservations: stays", () => {
  it("reads a date only stay in Tokyo with default times, both estimated", () => {
    const p = present(parseReservations(email(page(lodging())), ctx).proposals[0]);
    expect(p).toMatchObject({
      type: "stay",
      title: "Hotel Kikyo Asakusa",
      start: fromLocal(`2026-12-02T${DEFAULT_CHECK_IN}`, "Asia/Tokyo"),
      end: fromLocal(`2026-12-05T${DEFAULT_CHECK_OUT}`, "Asia/Tokyo"),
      startIsEstimated: true,
      endIsEstimated: true,
      location: { name: "Hotel Kikyo Asakusa", address: "2-14-3 Asakusa, Taito-ku, Tokyo, Japan", city: "Tokyo" },
      stay: { propertyName: "Hotel Kikyo Asakusa", kind: "hotel" },
      status: "confirmed",
      problems: [],
      notes: "",
    });
    expect(p.start.zone).toBe("Asia/Tokyo");
    expect(p.private).toEqual([{ travelerId: TRAVELERS.kenny, confirmationCode: "PLACEHOLDER_H" }]);
  });

  it("reads check in and out given as local date times", () => {
    const p = present(parseReservations(email(page(lodging({ checkinTime: "2026-12-02T14:00:00", checkoutTime: "2026-12-05T10:30:00" }))), ctx).proposals[0]);
    expect(p.start).toEqual(fromLocal("2026-12-02T14:00", "Asia/Tokyo"));
    expect(p.end).toEqual(fromLocal("2026-12-05T10:30", "Asia/Tokyo"));
    expect(p.startIsEstimated).toBe(false);
    expect(p.endIsEstimated).toBe(false);
  });

  it("takes the zone from the place even when the email's offset says otherwise", () => {
    const p = present(parseReservations(email(page(lodging({ checkinTime: "2026-12-02T15:00:00-05:00", checkoutTime: "2026-12-05T11:00:00-05:00" }))), ctx).proposals[0]);
    expect(p.start).toEqual({ at: "2026-12-02T20:00:00.000Z", zone: "Asia/Tokyo" });
  });

  it("reads check in times that sit on the lodging business", () => {
    const base = lodging();
    const node = { ...base, checkinTime: undefined, checkoutTime: undefined, reservationFor: { ...base.reservationFor, checkinTime: "2026-12-02", checkoutTime: "2026-12-05" } };
    expect(present(parseReservations(email(page(node)), ctx).proposals[0]).type).toBe("stay");
  });

  it("calls a vacation rental a rental", () => {
    const base = lodging();
    const node = { ...base, reservationFor: { ...base.reservationFor, "@type": ["Accommodation", "VacationRental"] } };
    expect(present(parseReservations(email(page(node)), ctx).proposals[0]).stay?.kind).toBe("rental");
  });

  it("adds the place problem and falls back to the home zone for an unknown place", () => {
    const base = lodging();
    const node = { ...base, reservationFor: { ...base.reservationFor, address: { "@type": "PostalAddress", addressLocality: "Zzyzxville" } } };
    const p = present(parseReservations(email(page(node)), ctx).proposals[0]);
    expect(p.status).toBe("needs_review");
    expect(p.problems[0]).toContain("We could not tell where Zzyzxville is.");
    expect(p.start.zone).toBe("America/New_York");
  });

  it("uses the geocoder and the trip's zone like a calendar import does", () => {
    const base = lodging();
    const node = { ...base, reservationFor: { ...base.reservationFor, address: "1 Placeholder Street" } };
    const geo: MapContext = { ...ctx, geocode: () => ({ lat: 35.71, lng: 139.78, label: "x" }) };
    expect(present(parseReservations(email(page(node)), geo).proposals[0]).start.zone).toBe("Asia/Tokyo");
    const trip: MapContext = { ...ctx, zoneOnDate: () => "Asia/Hong_Kong" };
    const none = { ...base, reservationFor: { ...base.reservationFor, address: undefined } };
    expect(present(parseReservations(email(page(none)), trip).proposals[0]).start.zone).toBe("Asia/Hong_Kong");
  });

  it("asks for the name when the stay has none", () => {
    const base = lodging();
    const node = { ...base, reservationFor: { ...base.reservationFor, name: undefined } };
    const p = present(parseReservations(email(page(node)), ctx).proposals[0]);
    expect(p.title).toBe("Stay");
    expect(p.stay?.propertyName).toBe("Stay");
    expect(p.problems).toEqual([NO_NAME]);
  });

  it("reports a stay with no dates as unread", () => {
    expect(parseReservations(email(page(lodging({ checkinTime: undefined }))), ctx).unparsed).toEqual([BAD_BOOKING]);
    expect(parseReservations(email(page(lodging({ checkoutTime: "soon" }))), ctx).unparsed).toEqual([BAD_BOOKING]);
  });
});

describe("parseReservations: events", () => {
  it("reads an event with a place in the place's zone", () => {
    const result = parseReservations(email(graphStayAndEvent), ctx);
    const p = present(result.proposals.find((x) => x.type === "plan"));
    expect(p).toMatchObject({
      title: "Head spa",
      start: fromLocal("2026-12-02T18:30", "Asia/Tokyo"),
      end: fromLocal("2026-12-02T21:00", "Asia/Tokyo"),
      endIsEstimated: false,
      location: { name: "Kaze Scalp Studio", address: "3-8-12 Ebisu, Shibuya-ku, Tokyo, Japan", city: "Tokyo" },
      status: "confirmed",
      problems: [],
    });
    expect(p.private).toEqual([{ travelerId: TRAVELERS.kenny, confirmationCode: "PLACEHOLDER_E" }]);
  });

  it("ends an event with no end date where it starts, estimated", () => {
    const node = { "@type": "EventReservation", reservationFor: { "@type": "Event", name: "Show", startDate: "2026-12-03T19:00:00", location: { "@type": "Place", name: "Placeholder Hall", address: { addressLocality: "Hong Kong" } } } };
    const p = present(parseReservations(email(page(node)), ctx).proposals[0]);
    expect(p.start).toEqual(fromLocal("2026-12-03T19:00", "Asia/Hong_Kong"));
    expect(p.end).toEqual(p.start);
    expect(p.endIsEstimated).toBe(true);
    expect(p.status).toBe("confirmed");
  });

  it("needs review when the event has no place", () => {
    const node = { "@type": "EventReservation", reservationFor: { name: "Show", startDate: "2026-12-03T19:00:00+08:00" } };
    const p = present(parseReservations(email(page(node)), ctx).proposals[0]);
    expect(p.location).toBeNull();
    expect(p.problems).toEqual(["Where is this? No place came with it."]);
    expect(p.start.zone).toBe("America/New_York");
  });

  it("estimates the time of a date only event", () => {
    const node = { "@type": "EventReservation", reservationFor: { name: "Show", startDate: "2026-12-03", location: "Hong Kong" } };
    const p = present(parseReservations(email(page(node)), ctx).proposals[0]);
    expect(p.startIsEstimated).toBe(true);
    expect(p.problems).toEqual(["What time is this?"]);
  });

  it("titles an event with no name Plan and asks what it is called", () => {
    const node = { "@type": "EventReservation", reservationFor: { startDate: "2026-12-03T19:00:00", location: "Placeholder Hall, Hong Kong" } };
    const p = present(parseReservations(email(page(node)), ctx).proposals[0]);
    expect(p.title).toBe("Plan");
    expect(p.status).toBe("needs_review");
    expect(p.problems).toEqual([NO_NAME]);
  });

  it("reads an event with a place given as plain text", () => {
    const node = { "@type": "EventReservation", reservationFor: { name: "Show", startDate: "2026-12-03T19:00:00", endDate: "2026-12-03T21:00:00", location: "Placeholder Hall, Hong Kong" } };
    const p = present(parseReservations(email(page(node)), ctx).proposals[0]);
    expect(p.start.zone).toBe("Asia/Hong_Kong");
    expect(p.location).toMatchObject({ name: "Placeholder Hall", address: "Placeholder Hall, Hong Kong" });
  });
});

describe("parseReservations: cancellations", () => {
  it("makes no proposal for a cancelled flight, counts it and reports nothing unread", () => {
    const result = parseReservations(email(page(flight({ reservationStatus: "http://schema.org/ReservationCancelled" }))), ctx);
    expect(result).toEqual({ proposals: [], unparsed: [], cancelled: 1 });
  });

  it("reads every prefix form of cancelled", () => {
    for (const status of ["ReservationCancelled", "https://schema.org/ReservationCancelled", "schema:ReservationCancelled", "http://schema.org/reservationcancelled"]) {
      expect(parseReservations(email(page(flight({ reservationStatus: status }))), ctx).cancelled).toBe(1);
    }
  });

  it("makes one proposal and counts one cancellation for a confirmed and a cancelled booking", () => {
    const result = parseReservations(email(confirmedAndCancelled), ctx);
    expect(result.proposals.map((p) => p.title)).toEqual(["NH147"]);
    expect(result.cancelled).toBe(1);
    expect(result.unparsed).toEqual([]);
    expect(JSON.stringify(result)).not.toContain("PLACEHOLDER_C");
  });

  it("counts a cancelled booking even when its details are unreadable, for every kind", () => {
    const result = parseReservations(email(page({ "@type": "FlightReservation", reservationStatus: "ReservationCancelled" }, { "@type": "LodgingReservation", reservationStatus: "ReservationCancelled" }, { "@type": "EventReservation", reservationStatus: "ReservationCancelled" })), ctx);
    expect(result).toEqual({ proposals: [], unparsed: [], cancelled: 3 });
  });

  it("reads a cancelled status given as an object", () => {
    expect(parseReservations(email(statusObject), ctx)).toEqual({ proposals: [], unparsed: [], cancelled: 1 });
    for (const reservationStatus of [{ "@id": "http://schema.org/ReservationCancelled" }, { "@type": "ReservationCancelled" }, { name: "schema:ReservationCancelled" }, [{ url: "https://schema.org/ReservationCancelled" }]]) {
      expect(parseReservations(email(page(flight({ reservationStatus }))), ctx)).toEqual({ proposals: [], unparsed: [], cancelled: 1 });
    }
    const pending = present(parseReservations(email(page(flight({ reservationStatus: { "@id": "http://schema.org/ReservationPending" } }))), ctx).proposals[0]);
    expect(pending.problems).toEqual([NOT_CONFIRMED]);
    expect(present(parseReservations(email(page(flight({ reservationStatus: { "@id": "http://example.test/Unknown" } }))), ctx).proposals[0]).status).toBe("confirmed");
  });

  it("counts every cancellation past the cap without using it up", () => {
    const cancelledFlights = Array.from({ length: 70 }, (_, i) => flight({ reservationNumber: `PLACEHOLDER_C${i}`, reservationStatus: "http://schema.org/ReservationCancelled" }, { flightNumber: String(100 + i) }));
    const confirmed = Array.from({ length: 10 }, (_, i) => flight({}, { flightNumber: String(500 + i) }));
    const result = parseReservations(email(page(cancelledFlights, confirmed)), ctx);
    expect(result.proposals).toHaveLength(10);
    expect(result.cancelled).toBe(70);
    expect(result.unparsed).toEqual([]);
  });

  it("counts cancellations between the confirmed ones and still caps the rest at 50", () => {
    const mixed = Array.from({ length: 120 }, (_, i) => (i % 2 === 0 ? flight({ reservationNumber: `PLACEHOLDER_C${i}`, reservationStatus: "ReservationCancelled" }, { flightNumber: String(100 + i) }) : flight({}, { flightNumber: String(100 + i) })));
    const result = parseReservations(email(page(mixed)), ctx);
    expect(result.proposals).toHaveLength(50);
    expect(result.cancelled).toBe(60);
    expect(result.unparsed).toEqual([TOO_MUCH]);
  });

  it("keeps a passenger's proposal when only the other passenger's reservation is cancelled", () => {
    const result = parseReservations(email(page(flight(), flight({ reservationNumber: "PLACEHOLDER_B", reservationStatus: "ReservationCancelled" }))), ctx);
    expect(result.proposals).toHaveLength(1);
    expect(result.cancelled).toBe(1);
    expect(present(result.proposals[0]).private).toEqual([{ travelerId: TRAVELERS.kenny, confirmationCode: "PLACEHOLDER_A" }]);
  });
});

describe("parseReservations: forms of JSON LD", () => {
  it("reads @graph with an array @type, a schema.org prefixed type and a quoted, upper case script tag", () => {
    const result = parseReservations(email(graphStayAndEvent), ctx);
    expect(result.proposals.map((p) => [p.type, p.title])).toEqual([["stay", "Hotel Kikyo Asakusa"], ["plan", "Head spa"]]);
    expect(present(result.proposals[0]).private).toEqual([{ travelerId: TRAVELERS.kenny, confirmationCode: "PLACEHOLDER_H", price: { amount: "66000", currency: "JPY" } }]);
    expect(result.unparsed).toEqual([]);
  });

  it("reads a top level array", () => {
    expect(parseReservations(email(page([flight(), lodging()])), ctx).proposals.map((p) => p.type)).toEqual(["flight", "stay"]);
  });

  it("reads a @type array and every prefix form", () => {
    for (const type of [["Reservation", "FlightReservation"], "https://schema.org/FlightReservation", "http://schema.org/FlightReservation", "schema:FlightReservation", ["http://schema.org/Reservation", "http://schema.org/FlightReservation"]]) {
      expect(parseReservations(email(page(flight({ "@type": type }))), ctx).proposals).toHaveLength(1);
    }
  });

  it("finds a reservation wrapped in another object", () => {
    const wrapped = { "@context": "http://schema.org", "@type": "EmailMessage", about: flight() };
    expect(parseReservations(email(page(wrapped)), ctx).proposals).toHaveLength(1);
  });

  it("reads an array valued reservationFor, airline and ticket", () => {
    const node = flight({ reservedTicket: [{ ticketedSeat: [{ seatNumber: "12A" }] }] }, { airline: [{ iataCode: "NH" }], departureAirport: [{ iataCode: "JFK" }] });
    expect(present(parseReservations(email(page({ ...node, reservationFor: [node.reservationFor] })), ctx).proposals[0]).private).toEqual([{ travelerId: TRAVELERS.kenny, confirmationCode: "PLACEHOLDER_A", seat: "12A" }]);
  });

  it("reads every script block, ignoring other scripts and other types of ld+json", () => {
    const html = `<script type="text/javascript">var x = 1;</script>${page(flight())}<script data-type="application/ld+json">${JSON.stringify(lodging())}</script><script type=application/ld+json>${JSON.stringify(lodging())}</script>`;
    expect(parseReservations(email(html), ctx).proposals.map((p) => p.type)).toEqual(["flight", "stay"]);
  });

  it("reads the text when the html part is empty or only whitespace", () => {
    for (const html of ["", "  ", "\n\t "]) {
      const result = parseReservations({ html, text: flightCx562, receivedAt: null }, ctx);
      expect(result.unparsed).toEqual([]);
      expect(result.proposals).toHaveLength(1);
      const p = present(result.proposals[0]);
      expect(p).toMatchObject({ type: "flight", title: "CX562", status: "confirmed", flight: { flightNumber: "CX562", fromAirport: "NRT", toAirport: "HKG" } });
      expect(p.start).toEqual(fromLocal("2026-12-05T08:50", "Asia/Tokyo"));
      expect(p.end).toEqual(fromLocal("2026-12-05T13:25", "Asia/Hong_Kong"));
    }
  });

  it("still prefers html with content over the text", () => {
    expect(parseReservations({ html: page(lodging()), text: flightCx562, receivedAt: null }, ctx).proposals.map((p) => p.type)).toEqual(["stay"]);
  });

  it("reads a reservation repeated in two blocks once", () => {
    const result = parseReservations(email(stayRepeated), ctx);
    expect(result.unparsed).toEqual([]);
    expect(result.proposals).toHaveLength(1);
    expect(present(result.proposals[0]).private).toEqual([{ travelerId: TRAVELERS.kenny, confirmationCode: "PLACEHOLDER_H" }]);
  });

  it("reads a flight repeated in two blocks as one flight with one private row", () => {
    const result = parseReservations(email(flightRepeated), ctx);
    expect(result.proposals).toHaveLength(1);
    expect(present(result.proposals[0]).private).toEqual([{ travelerId: TRAVELERS.kenny, confirmationCode: "PLACEHOLDER_A", seat: "41F" }]);
  });

  it("adds no second private row for the same seat when the same flight differs only in fields it does not read", () => {
    const seat = { reservedTicket: { ticketedSeat: { seatNumber: "41F" } } };
    const result = parseReservations(email(page(flight({ ...seat, url: "https://example.test/a" }), flight({ ...seat, url: "https://example.test/b" }))), ctx);
    expect(result.proposals).toHaveLength(1);
    expect(present(result.proposals[0]).private).toEqual([{ travelerId: TRAVELERS.kenny, confirmationCode: "PLACEHOLDER_A", seat: "41F" }]);
    const pending = present(parseReservations(email(page(flight(seat), flight({ ...seat, reservationStatus: "ReservationPending" }))), ctx).proposals[0]);
    expect(pending.private).toEqual([{ travelerId: TRAVELERS.kenny, confirmationCode: "PLACEHOLDER_A", seat: "41F" }]);
    expect(pending.problems).toEqual([NOT_CONFIRMED]);
  });

  it("keeps two rows for two passengers sharing one code with no seats", () => {
    const passenger = (name: string) => flight({ underName: { "@type": "Person", name } });
    const result = parseReservations(email(page(passenger("PLACEHOLDER PASSENGER ONE"), passenger("PLACEHOLDER PASSENGER TWO"))), twoTravelers);
    expect(result.proposals).toHaveLength(1);
    expect(present(result.proposals[0]).private).toEqual([
      { travelerId: null, confirmationCode: "PLACEHOLDER_A" },
      { travelerId: null, confirmationCode: "PLACEHOLDER_A" },
    ]);
    expect(JSON.stringify(result)).not.toContain("PLACEHOLDER PASSENGER");
    const unnamed = parseReservations(email(page(flight({ url: "https://example.test/a" }), flight({ url: "https://example.test/b" }))), ctx);
    expect(present(unnamed.proposals[0]).private).toHaveLength(2);
  });

  it("keeps two rows for two passengers sharing one code with different seats", () => {
    const seated = (seatNumber: string) => flight({ reservedTicket: { ticketedSeat: { seatNumber } } });
    const p = present(parseReservations(email(page(seated("41F"), seated("30J"))), twoTravelers).proposals[0]);
    expect(p.private).toEqual([
      { travelerId: null, confirmationCode: "PLACEHOLDER_A", seat: "41F" },
      { travelerId: null, confirmationCode: "PLACEHOLDER_A", seat: "30J" },
    ]);
  });

  it("counts a cancellation repeated in two blocks once", () => {
    const cancelled = flight({ reservationStatus: "ReservationCancelled" });
    expect(parseReservations(email(page(cancelled, cancelled)), ctx)).toEqual({ proposals: [], unparsed: [], cancelled: 1 });
  });

  it("keeps two different reservations that share a deep prefix", () => {
    const deep = (leaf: string) => lodging({ reservationFor: { ...lodging().reservationFor, a: { b: { c: { d: { e: { f: leaf } } } } } } });
    expect(parseReservations(email(page(deep("x"), deep("y"))), ctx).proposals).toHaveLength(2);
  });

  it("reads a pasted source from the text when there is no html", () => {
    const text = `Subject: Your booking\n\n${page(flight())}`;
    expect(parseReservations({ html: null, text, receivedAt: null }, ctx).proposals).toHaveLength(1);
  });

  it("silently ignores reservation types it does not handle", () => {
    const others = ["FoodEstablishmentReservation", "RentalCarReservation", "TrainReservation", "BusReservation", "TaxiReservation", "Reservation"].map((t) => ({ "@type": t, reservationNumber: "PLACEHOLDER_X", reservationFor: { name: "Thing" } }));
    expect(parseReservations(email(page(...others)), ctx)).toEqual({ proposals: [], unparsed: [], cancelled: 0 });
  });

  it("finds nothing in an email with no reservation data", () => {
    expect(parseReservations({ html: "<p>Thanks for booking.</p>", text: "Thanks for booking.", receivedAt: "2026-11-02T14:00:00.000Z" }, ctx)).toEqual({ proposals: [], unparsed: [], cancelled: 0 });
    expect(parseReservations({ html: null, text: null, receivedAt: null }, ctx)).toEqual({ proposals: [], unparsed: [], cancelled: 0 });
    expect(parseReservations(email(page({ "@type": "Organization", name: "Placeholder Air" })), ctx)).toEqual({ proposals: [], unparsed: [], cancelled: 0 });
  });
});

describe("parseReservations: bad and oversized data", () => {
  it("reports a block that is not JSON with a fixed line and still reads the others", () => {
    const result = parseReservations(email(oneBadBlock), ctx);
    expect(result.proposals.map((p) => p.type)).toEqual(["stay"]);
    expect(result.unparsed).toEqual([BAD_JSON]);
    expect(JSON.stringify(result)).not.toContain("PLACEHOLDER_SECRET");
  });

  it("reports several bad blocks once", () => {
    expect(parseReservations(email(page("{", "nope", "[1,")), ctx).unparsed).toEqual([BAD_JSON]);
  });

  it("reports a block over 256 KB with the fixed line and never its text", () => {
    const big = JSON.stringify({ "@type": "FlightReservation", reservationNumber: "PLACEHOLDER_BIG", padding: "x".repeat(256 * 1024) });
    const result = parseReservations(email(page(big, flight())), ctx);
    expect(result.unparsed).toEqual([TOO_MUCH]);
    expect(result.proposals).toHaveLength(1);
    expect(JSON.stringify(result)).not.toContain("PLACEHOLDER_BIG");
  });

  it("reads 20 blocks and reports the 21st with the fixed line", () => {
    const twenty = parseReservations(email(page(...Array.from({ length: 20 }, () => flight()))), ctx);
    expect(twenty.unparsed).toEqual([]);
    const result = parseReservations(email(page(...Array.from({ length: 21 }, () => flight()))), ctx);
    expect(result.unparsed).toEqual([TOO_MUCH]);
    expect(result.proposals).toHaveLength(1);
  });

  it("counts the block limit in UTF-8 bytes", () => {
    const wide = JSON.stringify({ "@type": "FlightReservation", reservationNumber: "PLACEHOLDER_WIDE", padding: "\u3042".repeat(200 * 1024) });
    const result = parseReservations(email(page(wide, flight())), ctx);
    expect(result.unparsed).toEqual([TOO_MUCH]);
    expect(result.proposals).toHaveLength(1);
    expect(JSON.stringify(result)).not.toContain("PLACEHOLDER_WIDE");
    const ascii = JSON.stringify({ ...flight(), padding: "x".repeat(200 * 1024) });
    const read = parseReservations(email(page(ascii)), ctx);
    expect(read.unparsed).toEqual([]);
    expect(read.proposals).toHaveLength(1);
  });

  it("reads at most 50 reservations from the blocks it reads", () => {
    const many = Array.from({ length: 60 }, (_, i) => flight({}, { flightNumber: String(100 + i) }));
    const result = parseReservations(email(page(many)), ctx);
    expect(result.proposals).toHaveLength(50);
    expect(result.unparsed).toEqual([TOO_MUCH]);
  });

  it("counts cancellations only as far as the walker's node limit, across every block", () => {
    const block = Array.from({ length: 2100 }, (_, i) => ({ "@type": "FlightReservation", reservationStatus: "ReservationCancelled", n: i }));
    const result = parseReservations(email(page(...Array.from({ length: 20 }, () => block))), ctx);
    expect(result).toEqual({ proposals: [], unparsed: [], cancelled: 1999 });
    const distinct = Array.from({ length: 20 }, (_, b) => block.slice(0, 1999).map((node) => ({ ...node, b })));
    expect(parseReservations(email(page(...distinct)), ctx)).toEqual({ proposals: [], unparsed: [], cancelled: 20 * 1999 });
  });

  it("does not hang on deeply nested reservations repeated in many blocks", () => {
    const deep = `${"[".repeat(10_000)}"PLACEHOLDER_DEEP"${"]".repeat(10_000)}`;
    const node = `{"@type":"EventReservation","reservationFor":{"name":"Show","startDate":"2026-12-03T19:00:00","location":"Hong Kong","extra":${deep}}}`;
    const result = parseReservations(email(page(...Array.from({ length: 20 }, () => node))), ctx);
    expect(result.proposals).toHaveLength(20);
    expect(JSON.stringify(result)).not.toContain("PLACEHOLDER_DEEP");
  });

  it("does not hang on many unclosed script tags", () => {
    expect(parseReservations(email("<script ".repeat(200_000)), ctx)).toEqual({ proposals: [], unparsed: [], cancelled: 0 });
    expect(parseReservations(email('<script type="application/ld+json">'.repeat(50_000)), ctx)).toEqual({ proposals: [], unparsed: [], cancelled: 0 });
  });

  it("drops fields it does not read, from every part of the result", () => {
    const node = flight({ underName: { name: "PLACEHOLDER PASSENGER" }, modifyReservationUrl: "https://example.test/x", cancelReservationUrl: "https://example.test/y", checkinUrl: "https://example.test/z", url: "https://example.test/u", potentialAction: { target: "https://example.test/t" }, extra: "PLACEHOLDER_EXTRA" });
    const stay = lodging({ underName: { name: "PLACEHOLDER PASSENGER" }, modifyReservationUrl: "https://example.test/x", reservationFor: { ...lodging().reservationFor, url: "https://example.test/h", telephone: "+81-555-0100", image: "https://example.test/i.png" } });
    const json = JSON.stringify(parseReservations(email(page(node, stay)), ctx));
    for (const leaked of ["underName", "PLACEHOLDER PASSENGER", "example.test", "modifyReservationUrl", "PLACEHOLDER_EXTRA", "555-0100", "potentialAction"]) {
      expect(json).not.toContain(leaked);
    }
  });

  it("collapses control characters and whitespace in names", () => {
    const base = lodging();
    const node = { ...base, reservationFor: { ...base.reservationFor, name: "  Hotel \n\t Kikyo\u0000 Asakusa " } };
    expect(present(parseReservations(email(page(node)), ctx).proposals[0]).title).toBe("Hotel Kikyo Asakusa");
  });

  it("is pure: the same email gives the same result", () => {
    const input = email(graphStayAndEvent);
    expect(parseReservations(input, ctx)).toEqual(parseReservations(input, ctx));
  });
});
