import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { TRAVELERS } from "@/fixtures/december-trip";
import { isValidZone } from "../../time/format";
import { FUZZ_SEED, fuzzParams, garbageText, hugeText } from "../fuzz-config";
import { InputProblem } from "../problem";
import { planEmailImport } from "./plan";
import { extractFromText, MAX_UNPARSED_CHARS, MAX_UNPARSED_LINES } from "./text";
import type { EmailInput } from "./types";

const ctx = { travelerIds: [TRAVELERS.kenny], homeZone: "America/New_York" };
const planCtx = { calendarTravelers: {}, defaultTravelerIds: [TRAVELERS.kenny], homeZone: "America/New_York" };

const snippets = [
  "Flight CX509 from NRT to HKG, departs 8:50am Sat Dec 5, 2026 and lands 1:25pm.",
  "Flight NH159 JFK to HND departs 12:55am Dec 1 lands 5:25am Dec 2",
  "Departs: NRT 11:59pm Dec 31, 2026",
  "Arrives: HKG 12:05am Jan 1, 2027",
  "Booking reference: PLACEHOLDER_C",
  "Confirmation number: abc",
  "Seat 39G",
  "Hotel: Stanford Hotel",
  "Address: 118 Soy Street, Mong Kok, Kowloon, Hong Kong",
  "Check-in: Dec 5, 2026",
  "Check-in from 4:00 PM",
  "Check-out: Dec 4, 2026",
  "Check-out: Feb 30, 2026",
  "Free cancellation until Nov 28 11:59pm (Japan time)",
  "Non refundable after Feb 29",
  "Cancel or change by 2026-13-40",
  "Partial refund if cancelled before Dec 1",
  "Your booking has been cancelled.",
  "Passenger: Pat Example",
  "https://example.test/manage?code=SECRET",
  "pat@example.test",
  "Dec 5 Dec 6 Dec 7",
  "8:50am 9:00am 10:00am 11:00am",
  "JFK HND NRT HKG LHR",
  "",
];

const textArb = fc.oneof(
  garbageText,
  hugeText,
  fc.array(fc.constantFrom(...snippets), { maxLength: 30 }).map((parts) => parts.join("\n")),
  fc.array(fc.constantFrom(...snippets, " ", "\n\n", ", "), { maxLength: 40 }).map((parts) => parts.join("")),
);
const htmlArb = textArb.chain((t) => fc.constantFrom(`<p>${t.replace(/\n/g, "<br>")}</p>`, `<table><tr><td>${t.replace(/\n/g, "</td></tr><tr><td>")}</td></tr></table>`, `<script>${t}</script>${t}`, t));
const receivedAt = fc.oneof(fc.constant(null), fc.constantFrom("2026-11-02T14:00:00.000Z", "2026-12-20T14:00:00.000Z", "garbage", "9999-12-31T00:00:00Z", "1900-01-01T00:00:00Z"), fc.date({ min: new Date("2020-01-01T00:00:00Z"), max: new Date("2035-01-01T00:00:00Z"), noInvalidDate: true }).map((d) => d.toISOString()));
const emailArb: fc.Arbitrary<EmailInput> = fc.record({
  text: fc.option(textArb, { nil: null }),
  html: fc.option(htmlArb, { nil: null }),
  receivedAt,
});

function allowed(run: () => void) {
  try {
    run();
  } catch (e) {
    if (!(e instanceof InputProblem)) throw e;
  }
}

describe("reading an email's text", () => {
  it(`never throws anything but InputProblem, and every result is sound (seed ${FUZZ_SEED})`, () => {
    fc.assert(
      fc.property(emailArb, (input) => {
        allowed(() => {
          const result = extractFromText(input, ctx);
          expect(result.cancelled === 0 || (result.cancelled === 1 && result.proposals.length === 0 && result.unparsed.length === 0)).toBe(true);
          expect(result.unparsed.length).toBeLessThanOrEqual(MAX_UNPARSED_LINES);
          expect(new Set(result.unparsed).size).toBe(result.unparsed.length);
          for (const line of result.unparsed) {
            expect(line.length).toBeLessThanOrEqual(MAX_UNPARSED_CHARS);
            expect(line).not.toMatch(/:\/\/|@|www\./i);
          }
          for (const p of result.proposals) {
            expect(p.status).toBe("needs_review");
            expect(p.notes).toBe("");
            expect(isValidZone(p.start.zone)).toBe(true);
            expect(isValidZone(p.end.zone)).toBe(true);
            expect(Number.isFinite(Date.parse(p.start.at))).toBe(true);
            if (!p.problems.includes("This ends before it starts. Check both times.")) expect(Date.parse(p.end.at)).toBeGreaterThanOrEqual(Date.parse(p.start.at));
            for (const d of p.deadlines) {
              expect(isValidZone(d.at.zone)).toBe(true);
              expect(Number.isFinite(Date.parse(d.at.at))).toBe(true);
            }
            expect(JSON.stringify(p)).not.toMatch(/SECRET|example\.test|Pat Example/);
          }
        });
      }),
      fuzzParams(),
    );
  });

  it(`plans entries that hold only the proposals, with unparsed on the first only (seed ${FUZZ_SEED})`, () => {
    fc.assert(
      fc.property(emailArb, (input) => {
        allowed(() => {
          const entries = planEmailImport(input, [], planCtx);
          for (const [i, entry] of entries.entries()) {
            expect(entry.proposed.status).toBe("needs_review");
            expect(entry.raw.length).toBeGreaterThan(0);
            if (i > 0) expect(entry.unparsed).toEqual([]);
          }
        });
      }),
      fuzzParams(100),
    );
  });
});
