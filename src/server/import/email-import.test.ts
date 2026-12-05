import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TRIP_ID, USERS } from "@/fixtures/december-trip";
import { AccessDenied } from "@/domain/visibility/project";
import type { Requester } from "@/domain/types";
import { MAX_EMAIL_BYTES } from "@/domain/import/email/types";
import { present } from "@/testing/present";
import * as t from "../db/schema";
import { openJson } from "../crypto/sealed";
import { importPayloadSchema } from "../crypto/schemas";
import { RATE_RULES } from "../security/rate-limit";
import { jacob, kenny, testContext } from "../testing";
import { approveEntry, discardEntry, listInbox } from "../services/inbox-service";
import { NotFound } from "../services/trip-service";
import { EmlError } from "./eml";
import { EmailImportUnavailable, emailImportAvailable, importEmailFile, importEmailText, looksLikeCalendar, looksLikeRawEmail, NoBookingsFound, TooManyEmailImports } from "./email-import";

beforeEach(() => {
  vi.stubEnv("SESSION_SECRET", "test-secret-test-secret-test-secret-0123");
});

const MARKER = "PLACEHOLDER_MARKER";
const anyDates = { from: "", to: "" };
const stranger: Requester = { kind: "member", userId: "00000000-0000-4000-8100-0000000000fe", homeZone: "UTC" };

const CX509 = [
  "Your booking is confirmed",
  "",
  "Flight CX509 from NRT to HKG, departs 8:50am Sat Dec 5, 2026 and lands 1:25pm.",
  "Booking reference: PLACEHOLDER_C",
  "",
  `The lounge cat ${MARKER} naps by the window all afternoon.`,
].join("\n");

const CX509_YEARLESS = "Flight CX509 from NRT to HKG, departs 8:50am Sat Dec 5 and lands 1:25pm.";

const RAW_CX509 = [
  "From: Example Air <bookings@example.test>",
  "To: traveler@example.test",
  "Subject: Your booking",
  "Date: Mon, 02 Nov 2026 09:00:00 -0500",
  "Content-Type: text/plain; charset=utf-8",
  "",
  CX509_YEARLESS,
  "",
].join("\r\n");

const NH159_JSONLD = JSON.stringify({
  "@context": "http://schema.org",
  "@type": "FlightReservation",
  reservationNumber: "PLACEHOLDER_A",
  reservationStatus: "http://schema.org/Confirmed",
  reservationFor: {
    "@type": "Flight",
    flightNumber: "159",
    airline: { "@type": "Airline", name: "Placeholder Air", iataCode: "NH" },
    departureAirport: { "@type": "Airport", iataCode: "JFK" },
    departureTime: "2026-12-01T00:55:00-05:00",
    arrivalAirport: { "@type": "Airport", iataCode: "HND" },
    arrivalTime: "2026-12-02T05:25:00+09:00",
  },
});

const NH159_EML = new TextEncoder().encode(
  [
    "From: Placeholder Air <bookings@example.test>",
    "To: traveler@example.test",
    "Subject: Your trip confirmation",
    "Date: Mon, 02 Nov 2026 09:00:00 -0500",
    "MIME-Version: 1.0",
    "Content-Type: text/html; charset=utf-8",
    "",
    `<html><head><script type="application/ld+json">${NH159_JSONLD}</script></head><body><p>Thanks for booking. ${MARKER} sits in the footer.</p></body></html>`,
    "",
  ].join("\r\n"),
);

const CALENDAR = new TextEncoder().encode(
  ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//test//EN", "BEGIN:VEVENT", "UID:a@example.test", "DTSTART:20261205T100000Z", "DTEND:20261205T110000Z", "SUMMARY:Dinner", "END:VEVENT", "END:VCALENDAR", ""].join("\r\n"),
);

function chosen(bytes: Uint8Array, namedCalendar = false) {
  return { bytes, namedCalendar };
}

async function asViewer(db: Awaited<ReturnType<typeof testContext>>["db"]) {
  await db.update(t.memberships).set({ role: "viewer" }).where(eq(t.memberships.userId, USERS.jacob.id));
}

async function written(db: Awaited<ReturnType<typeof testContext>>["db"]) {
  return { batches: await db.query.importBatches.findMany(), items: await db.query.importedItems.findMany(), activity: await db.query.activity.findMany() };
}

describe("pasting a booking email", () => {
  it("lands one inbox entry for an editor, as a booking email", async () => {
    const { ctx } = await testContext({ withItems: false });
    const outcome = await importEmailText(ctx, TRIP_ID, kenny, CX509);
    expect(outcome).toEqual({ waiting: 1, matched: 0 });
    const inbox = await listInbox(ctx, TRIP_ID, kenny);
    expect(inbox).toHaveLength(1);
    expect(inbox[0]).toMatchObject({ source: "email", label: "Booking email" });
    expect(inbox[0].proposed).toMatchObject({ type: "flight", title: "CX509" });
  });

  it("counts a match with the CX509 already on the December trip", async () => {
    const { ctx } = await testContext();
    expect(await importEmailText(ctx, TRIP_ID, kenny, CX509)).toEqual({ waiting: 1, matched: 1 });
  });

  it("refuses a viewer and a stranger, and writes nothing", async () => {
    const { ctx, db } = await testContext({ withItems: false });
    await asViewer(db);
    await expect(importEmailText(ctx, TRIP_ID, jacob, CX509)).rejects.toThrow(AccessDenied);
    await expect(importEmailText(ctx, TRIP_ID, stranger, CX509)).rejects.toThrow(AccessDenied);
    await expect(importEmailText(ctx, TRIP_ID, { kind: "link", homeZone: "UTC" }, CX509)).rejects.toThrow(NotFound);
    expect(await written(db)).toEqual({ batches: [], items: [], activity: [] });
    expect(await db.query.rateLimits.findMany()).toEqual([]);
  });

  it("refuses the 21st import in 15 minutes and writes nothing for it", async () => {
    const { ctx, db } = await testContext({ withItems: false });
    for (let i = 0; i < 20; i++) await importEmailText(ctx, TRIP_ID, kenny, CX509);
    expect(await db.query.importBatches.findMany()).toHaveLength(20);
    await expect(importEmailText(ctx, TRIP_ID, kenny, CX509)).rejects.toThrow(TooManyEmailImports);
    await expect(importEmailFile(ctx, TRIP_ID, kenny, chosen(NH159_EML), anyDates)).rejects.toThrow(TooManyEmailImports);
    expect(await db.query.importBatches.findMany()).toHaveLength(20);
  }, 60_000);

  it("refuses to run without its rate rule, and writes nothing", async () => {
    const { ctx, db } = await testContext({ withItems: false });
    await expect(importEmailText(ctx, TRIP_ID, kenny, CX509, { rules: {} })).rejects.toThrow(EmailImportUnavailable);
    await expect(importEmailFile(ctx, TRIP_ID, kenny, chosen(NH159_EML), anyDates, { rules: {} })).rejects.toThrow(EmailImportUnavailable);
    expect(await written(db)).toEqual({ batches: [], items: [], activity: [] });
    expect(emailImportAvailable()).toBe(true);
    expect(emailImportAvailable({})).toBe(false);
    expect(RATE_RULES.emailImport).toEqual({ name: "emailImport", limit: 20, windowMs: 15 * 60_000 });
  });

  it("writes no batch for an email with no bookings in it", async () => {
    const { ctx, db } = await testContext({ withItems: false });
    await expect(importEmailText(ctx, TRIP_ID, kenny, "See you at the airport. Bring snacks.")).rejects.toThrow(NoBookingsFound);
    expect(await written(db)).toEqual({ batches: [], items: [], activity: [] });
  });

  it("writes no batch for a cancellation", async () => {
    const { ctx, db } = await testContext();
    const before = await db.query.activity.findMany();
    await expect(importEmailText(ctx, TRIP_ID, kenny, "Flight NH159 departs on Dec 1, 2026.\nYour booking NH159 has been cancelled.")).rejects.toThrow(NoBookingsFound);
    expect(await db.query.importBatches.findMany()).toEqual([]);
    expect(await db.query.importedItems.findMany()).toEqual([]);
    expect(await db.query.activity.findMany()).toEqual(before);
  });

  it("refuses text over 2 MB before spending the rate limit", async () => {
    const { ctx, db } = await testContext({ withItems: false });
    await expect(importEmailText(ctx, TRIP_ID, kenny, "a".repeat(MAX_EMAIL_BYTES + 1))).rejects.toMatchObject({ name: "EmlError", reason: "too_large" });
    await expect(importEmailText(ctx, TRIP_ID, kenny, "é".repeat(MAX_EMAIL_BYTES / 2 + 1))).rejects.toThrow(EmlError);
    expect(await db.query.rateLimits.findMany()).toEqual([]);
  });

  it("seals only the proposal: no sentence of the email that was not extracted is in any row or in activity", async () => {
    const { ctx, db } = await testContext({ withItems: false });
    await importEmailText(ctx, TRIP_ID, kenny, CX509);
    await importEmailFile(ctx, TRIP_ID, kenny, chosen(NH159_EML), anyDates);
    const { batches, items, activity } = await written(db);
    expect(items).toHaveLength(2);
    for (const row of items) {
      const payload = openJson(present(row.sealed), importPayloadSchema, "import", row.id);
      expect(payload.raw).toEqual([payload.proposed]);
      expect(JSON.stringify(payload)).not.toContain(MARKER);
      expect(JSON.stringify(payload)).not.toContain("lounge cat");
      expect(JSON.stringify(payload)).not.toContain("example.test");
      expect(JSON.stringify(row)).not.toContain(MARKER);
    }
    expect(JSON.stringify([batches, activity])).not.toMatch(/PLACEHOLDER|lounge|example\.test|CX509|NH159/);
    expect(batches.map((b) => b.label)).toEqual(["Booking email", "Booking email"]);
  });

  it("keeps the extracted booking and its code only while the entry waits: approving or discarding settles it like any import", async () => {
    const { ctx, db } = await testContext({ withItems: false });
    await importEmailText(ctx, TRIP_ID, kenny, CX509);
    await importEmailFile(ctx, TRIP_ID, kenny, chosen(NH159_EML), anyDates);
    const [first, second] = await listInbox(ctx, TRIP_ID, kenny);
    const pending = await db.query.importedItems.findMany();
    expect(pending.map((row) => JSON.stringify(openJson(present(row.sealed), importPayloadSchema, "import", row.id))).join()).toMatch(/PLACEHOLDER_C|PLACEHOLDER_A/);
    await approveEntry(ctx, TRIP_ID, present(first).id, kenny);
    await discardEntry(ctx, TRIP_ID, present(second).id, kenny);
    for (const row of await db.query.importedItems.findMany()) {
      const payload = openJson(present(row.sealed), importPayloadSchema, "import", row.id);
      expect(payload.raw).toEqual([]);
      expect(payload.unparsed).toEqual([]);
      expect(payload.proposed.private).toEqual([]);
      expect(JSON.stringify(payload)).not.toMatch(/PLACEHOLDER/);
    }
  });

  it("reads a pasted raw message through its headers, so its Date sets the year of a date written without one", async () => {
    const { ctx } = await testContext({ withItems: false, overrides: { now: () => new Date("2027-03-01T12:00:00Z") } });
    await importEmailText(ctx, TRIP_ID, kenny, RAW_CX509);
    const [entry] = await listInbox(ctx, TRIP_ID, kenny);
    expect(entry.proposed.start.at.slice(0, 4)).toBe("2026");
    expect(JSON.stringify(entry)).not.toContain("traveler@example.test");
  });

  it("dates a headerless paste by the time of the import", async () => {
    const { ctx } = await testContext({ withItems: false, overrides: { now: () => new Date("2027-03-01T12:00:00Z") } });
    await importEmailText(ctx, TRIP_ID, kenny, CX509_YEARLESS);
    const [entry] = await listInbox(ctx, TRIP_ID, kenny);
    expect(entry.proposed.start.at.slice(0, 4)).toBe("2027");
  });

  it("reads a plain itinerary someone texted as one flight", async () => {
    const { ctx } = await testContext({ withItems: false });
    expect(await importEmailText(ctx, TRIP_ID, kenny, "CX 524 HKG-NRT 13 Dec 09:10, ref PLACEHOLDER2")).toEqual({ waiting: 1, matched: 0 });
    const [entry] = await listInbox(ctx, TRIP_ID, kenny);
    expect(entry.proposed.type).toBe("flight");
  });
});

describe("choosing a file", () => {
  it("reads an .eml with a JSON LD NH159 into one inbox entry", async () => {
    const { ctx } = await testContext({ withItems: false });
    expect(await importEmailFile(ctx, TRIP_ID, kenny, chosen(NH159_EML), anyDates)).toEqual({ kind: "email", outcome: { waiting: 1, matched: 0 } });
    const [entry] = await listInbox(ctx, TRIP_ID, kenny);
    expect(entry).toMatchObject({ source: "email", label: "Booking email" });
    expect(entry.proposed).toMatchObject({ type: "flight", title: "NH159" });
  });

  it("hands a calendar file to the .ics import, with its dates and without spending the email rule", async () => {
    const { ctx, db } = await testContext({ withItems: false });
    const found = await importEmailFile(ctx, TRIP_ID, kenny, chosen(CALENDAR), anyDates, { rules: {} });
    expect(found).toMatchObject({ kind: "calendar", outcome: { waiting: 1, matched: 0, leftOut: 0 } });
    expect((await listInbox(ctx, TRIP_ID, kenny))[0]).toMatchObject({ source: "ics", label: "Calendar file" });
    expect(await db.query.rateLimits.findMany()).toEqual([]);
    await expect(importEmailFile(ctx, TRIP_ID, kenny, chosen(CALENDAR), { from: "2031-01-01", to: "2031-01-31" })).rejects.toMatchObject({ name: "NothingInDates" });
  });

  it("treats a file named as a calendar as one, so a broken .ics says it is not a calendar", async () => {
    const { ctx, db } = await testContext({ withItems: false });
    await expect(importEmailFile(ctx, TRIP_ID, kenny, chosen(new TextEncoder().encode("just some words"), true), anyDates)).rejects.toMatchObject({ name: "IcsProblem", code: "not_calendar" });
    expect(await written(db)).toEqual({ batches: [], items: [], activity: [] });
  });

  it("refuses a viewer before reading a calendar file", async () => {
    const { ctx, db } = await testContext({ withItems: false });
    await asViewer(db);
    await expect(importEmailFile(ctx, TRIP_ID, jacob, chosen(CALENDAR), anyDates)).rejects.toThrow(AccessDenied);
    expect(await written(db)).toEqual({ batches: [], items: [], activity: [] });
  });

  it("refuses an unreadable .eml with the fixed error", async () => {
    const { ctx, db } = await testContext({ withItems: false });
    const parts = Array.from({ length: 250 }, (_, i) => ["--b1", "Content-Type: text/plain", "", `PLACEHOLDER_PART_${i}`]).flat();
    const many = new TextEncoder().encode(["Content-Type: multipart/mixed; boundary=\"b1\"", "", ...parts, "--b1--", ""].join("\r\n"));
    await expect(importEmailFile(ctx, TRIP_ID, kenny, chosen(many), anyDates)).rejects.toMatchObject({ name: "EmlError", reason: "unreadable", message: "unreadable" });
    expect(await written(db)).toEqual({ batches: [], items: [], activity: [] });
  });
});

describe("telling the kinds apart", () => {
  it.each([
    ["a raw message", RAW_CX509, true],
    ["a Gmail show original that starts with Delivered-To and folded Received lines", "Delivered-To: a@example.test\nReceived: by 2002:a05\n        with SMTP id x\nSubject: Trip\n\nBody", true],
    ["the CX509 text, whose first line is not a header", CX509, false],
    ["a message with label lines but no mail headers", "Flight: CX 524\nRef: PLACEHOLDER2\n\nSee you", false],
    ["header lines with no blank line after them", "From: a@example.test\nSubject: Trip", false],
    ["a header line with a space in its name", "Booking reference: X\nFrom: a@example.test\n\nBody", false],
    ["an empty paste", "", false],
  ])("%s", (_name, text, expected) => {
    expect(looksLikeRawEmail(text)).toBe(expected);
  });

  it("knows a calendar file by its first line, ignoring a byte order mark and case", () => {
    expect(looksLikeCalendar(CALENDAR)).toBe(true);
    expect(looksLikeCalendar(new TextEncoder().encode("﻿\r\nbegin:vcalendar\r\n"))).toBe(true);
    expect(looksLikeCalendar(NH159_EML)).toBe(false);
    expect(looksLikeCalendar(new TextEncoder().encode("Subject: BEGIN:VCALENDAR"))).toBe(false);
  });
});
