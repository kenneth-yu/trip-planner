import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { TRAVELERS } from "@/fixtures/december-trip";
import { isValidZone } from "../../time/format";
import { FUZZ_SEED, fuzzParams, garbageInstant, garbageText } from "../fuzz-config";
import { MAX_BLOCKS, MAX_BLOCK_CHARS, extractBlocks, findReservations } from "./jsonld";
import { parseReservations } from "./reservations";
import type { MapContext } from "../calendar-event";

const ctx: MapContext = { travelerIds: [TRAVELERS.kenny], homeZone: "America/New_York" };

describe("extractBlocks", () => {
  it("reads blocks whatever the case, quote style or parameters of the type attribute", () => {
    const html = [
      `<script type="application/ld+json">1</script>`,
      `<SCRIPT TYPE='application/ld+json'>2</SCRIPT >`,
      `<script type=application/ld+json>3</script>`,
      `<script id="a" type = "Application/LD+JSON; charset=utf-8" defer>4</script>`,
      `<script type="text/javascript">5</script>`,
      `<script>6</script>`,
      `<script data-type="application/ld+json">7</script>`,
    ].join("\n");
    expect(extractBlocks(html)).toEqual({ blocks: ["1", "2", "3", "4"], skipped: false });
  });

  it("stops at the twentieth block and flags the rest", () => {
    const html = Array.from({ length: MAX_BLOCKS + 5 }, (_, i) => `<script type="application/ld+json">${i}</script>`).join("");
    const out = extractBlocks(html);
    expect(out.blocks).toHaveLength(MAX_BLOCKS);
    expect(out.skipped).toBe(true);
  });

  it("skips a block over the size cap and flags it", () => {
    const html = `<script type="application/ld+json">${"x".repeat(MAX_BLOCK_CHARS + 1)}</script><script type="application/ld+json">ok</script>`;
    expect(extractBlocks(html)).toEqual({ blocks: ["ok"], skipped: true });
    const exact = `<script type="application/ld+json">${"x".repeat(MAX_BLOCK_CHARS)}</script>`;
    expect(extractBlocks(exact).skipped).toBe(false);
  });

  it("ignores a script that never closes", () => {
    expect(extractBlocks(`<script type="application/ld+json">{"a":1}`)).toEqual({ blocks: [], skipped: false });
  });
});

describe("findReservations", () => {
  it("finds the three kinds anywhere in arrays, graphs and wrappers, and nothing else", () => {
    const found = findReservations({
      "@graph": [{ "@type": "FlightReservation" }, [{ "@type": ["Reservation", "LodgingReservation"] }], { "@type": "Thing", nested: { "@type": "EventReservation" } }, { "@type": "TrainReservation" }, "text", 4, null],
    });
    expect(found.map((c) => c.kind)).toEqual(["FlightReservation", "LodgingReservation", "EventReservation"]);
  });

  it("does not read a reservation inside a reservation", () => {
    expect(findReservations({ "@type": "FlightReservation", reservationFor: { "@type": "FlightReservation" } })).toHaveLength(1);
  });

  it("stops at a bounded depth", () => {
    let deep: unknown = { "@type": "FlightReservation" };
    for (let i = 0; i < 100; i++) deep = { child: deep };
    expect(findReservations(deep)).toEqual([]);
  });
});

const jsonValue: fc.Arbitrary<unknown> = fc.letrec((tie) => ({
  leaf: fc.oneof(garbageText, garbageInstant, fc.integer(), fc.double(), fc.boolean(), fc.constant(null)),
  node: fc.oneof(fc.array(tie("value"), { maxLength: 4 }), fc.dictionary(fc.constantFrom("@type", "@graph", "reservationFor", "reservationNumber", "reservationStatus", "flightNumber", "airline", "iataCode", "departureAirport", "arrivalAirport", "departureTime", "arrivalTime", "checkinTime", "checkoutTime", "startDate", "endDate", "location", "address", "name", "addressLocality", "addressCountry", "totalPrice", "priceCurrency", "reservedTicket", "ticketedSeat", "seatNumber", "__proto__", "constructor"), tie("value"), { maxKeys: 8 })),
  value: fc.oneof({ depthSize: "small" }, tie("leaf"), tie("node")),
})).value;

const reservationLike = fc.record({
  "@type": fc.constantFrom("FlightReservation", "LodgingReservation", "EventReservation", ["Reservation", "FlightReservation"]),
  reservationNumber: jsonValue,
  reservationStatus: fc.oneof(garbageText, fc.constantFrom("ReservationCancelled", "http://schema.org/ReservationPending")),
  totalPrice: jsonValue,
  priceCurrency: jsonValue,
  checkinTime: garbageInstant,
  checkoutTime: garbageInstant,
  reservedTicket: jsonValue,
  reservationFor: fc.oneof(
    jsonValue,
    fc.record({
      flightNumber: jsonValue,
      airline: jsonValue,
      departureAirport: fc.oneof(jsonValue, fc.record({ iataCode: fc.constantFrom("JFK", "HND", "ZZZ", "jfk", "") })),
      arrivalAirport: fc.oneof(jsonValue, fc.record({ iataCode: fc.constantFrom("JFK", "HND", "ZZZ", "hkg") })),
      departureTime: garbageInstant,
      arrivalTime: garbageInstant,
      name: garbageText,
      startDate: garbageInstant,
      endDate: garbageInstant,
      location: jsonValue,
      address: jsonValue,
    }),
  ),
});

function expectSound(result: ReturnType<typeof parseReservations>) {
  expect(result.cancelled).toBeGreaterThanOrEqual(0);
  expect(Array.isArray(result.unparsed)).toBe(true);
  for (const line of result.unparsed) expect(line.length).toBeLessThan(120);
  for (const p of result.proposals) {
    expect(isValidZone(p.start.zone)).toBe(true);
    expect(isValidZone(p.end.zone)).toBe(true);
    expect(Number.isFinite(Date.parse(p.start.at))).toBe(true);
    expect(Number.isFinite(Date.parse(p.end.at))).toBe(true);
    expect(p.notes).toBe("");
    if (p.problems.length) expect(p.status).toBe("needs_review");
    if (Date.parse(p.end.at) < Date.parse(p.start.at)) expect(p.problems.length).toBeGreaterThan(0);
  }
}

describe(`parseReservations fuzz (seed ${FUZZ_SEED})`, () => {
  it("never throws on arbitrary text in a script block, in html or in a pasted source", () => {
    fc.assert(
      fc.property(garbageText, (s) => {
        const block = `<script type="application/ld+json">${s}</script>`;
        expectSound(parseReservations({ html: block, text: null, receivedAt: null }, ctx));
        expectSound(parseReservations({ html: null, text: s, receivedAt: null }, ctx));
        expectSound(parseReservations({ html: s, text: block, receivedAt: null }, ctx));
      }),
      fuzzParams(),
    );
  });

  it("never throws on arbitrary JSON in a script block", () => {
    fc.assert(
      fc.property(jsonValue, (value) => {
        const result = parseReservations({ html: `<script type="application/ld+json">${JSON.stringify(value)}</script>`, text: null, receivedAt: null }, ctx);
        expectSound(result);
      }),
      fuzzParams(),
    );
  });

  it("returns sound proposals for reservation shaped JSON, and no raw text in the output", () => {
    fc.assert(
      fc.property(fc.array(reservationLike, { maxLength: 4 }), (nodes) => {
        const result = parseReservations({ html: `<script type="application/ld+json">${JSON.stringify(nodes)}</script>`, text: null, receivedAt: null }, ctx);
        expectSound(result);
        expect(JSON.stringify(result)).not.toContain("@type");
      }),
      fuzzParams(),
    );
  });

  it("never throws on arbitrary email structure around the blocks", () => {
    fc.assert(
      fc.property(fc.array(fc.oneof(garbageText, fc.constantFrom("<script", "</script>", "<script type='application/ld+json'>", "{", "}", "[", "]", '"@type":"FlightReservation"', "<!--", "-->")), { maxLength: 30 }), (parts) => {
        expectSound(parseReservations({ html: parts.join(""), text: null, receivedAt: null }, ctx));
      }),
      fuzzParams(),
    );
  });
});
