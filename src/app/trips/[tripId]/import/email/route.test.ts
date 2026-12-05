import { beforeEach, describe, expect, it, vi } from "vitest";
import { TRIP_ID, USERS } from "@/fixtures/december-trip";
import { MAX_EMAIL_BYTES } from "@/domain/import/email/types";
import { present } from "@/testing/present";
import { kenny, testContext } from "@/server/testing";
import { listInbox } from "@/server/services/inbox-service";
import type { ServiceContext } from "@/server/services/context";
import { EmlError } from "@/server/import/eml";
import { EmailImportUnavailable, NoBookingsFound, TooManyEmailImports } from "@/server/import/email-import";
import { POST } from "./route";
import { EmailProblemCode, emailProblemFor, emailProblemFromQuery, emailProblemText } from "./problems";

const world = vi.hoisted(() => {
  const state: { ctx: ServiceContext | null; user: { id: string; homeZone: string } | null; readEml: number; importText: number; importFile: number } = { ctx: null, user: null, readEml: 0, importText: 0, importFile: 0 };
  return state;
});

vi.mock("@/server/auth/session", () => ({ currentUser: async () => world.user }));
vi.mock("@/server/app-context", () => ({
  requestContext: async () => {
    if (!world.ctx) throw new Error("no test context");
    return world.ctx;
  },
}));
vi.mock("@/server/import/eml", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/server/import/eml")>();
  return {
    ...real,
    readEml: (bytes: Uint8Array) => {
      world.readEml += 1;
      return real.readEml(bytes);
    },
  };
});
vi.mock("@/server/import/email-import", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/server/import/email-import")>();
  return {
    ...real,
    importEmailText: (...args: Parameters<typeof real.importEmailText>) => {
      world.importText += 1;
      return real.importEmailText(...args);
    },
    importEmailFile: (...args: Parameters<typeof real.importEmailFile>) => {
      world.importFile += 1;
      return real.importEmailFile(...args);
    },
  };
});

const MARKER = "PLACEHOLDER_MARKER";
const CX509 = `Flight CX509 from NRT to HKG, departs 8:50am Sat Dec 5, 2026 and lands 1:25pm.\nBooking reference: PLACEHOLDER_C\n\n${MARKER} keeps this sentence out of every address.`;
const RAW = ["From: Example Air <bookings@example.test>", "Date: Mon, 02 Nov 2026 09:00:00 -0500", "Content-Type: text/plain; charset=utf-8", "", CX509, ""].join("\r\n");
const CALENDAR = ["BEGIN:VCALENDAR", "VERSION:2.0", "BEGIN:VEVENT", "UID:a@example.test", "DTSTART:20261205T100000Z", "DTEND:20261205T110000Z", "SUMMARY:Dinner", "END:VEVENT", "END:VCALENDAR", ""].join("\r\n");

function post(form: FormData, headers: Record<string, string> = {}, tripId = TRIP_ID) {
  const request = new Request(`https://trips.test/trips/${tripId}/import/email`, { method: "POST", body: form, headers: { origin: "https://trips.test", host: "trips.test", ...headers } });
  return POST(request, { params: Promise.resolve({ tripId }) });
}

function pasted(text: string) {
  const form = new FormData();
  form.set("text", text);
  return form;
}

function chosen(content: string, name: string, type: string) {
  const form = new FormData();
  form.set("file", new File([content], name, { type }));
  return form;
}

function location(response: Response): string {
  return response.headers.get("location") ?? "";
}

function keysOf(response: Response): string[] {
  return [...new URL(location(response), "https://trips.test").searchParams.keys()].sort();
}

function streamed(total: number, extra: Record<string, string> = {}) {
  let pulled = 0;
  const chunk = new Uint8Array(512 * 1024);
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      pulled += 1;
      if (pulled * chunk.byteLength > total) controller.close();
      else controller.enqueue(chunk);
    },
  });
  const init: RequestInit & { duplex: "half" } = {
    method: "POST",
    body,
    duplex: "half",
    headers: { origin: "https://trips.test", host: "trips.test", "content-type": "multipart/form-data; boundary=x", ...extra },
  };
  return { request: new Request(`https://trips.test/trips/${TRIP_ID}/import/email`, init), pulled: () => pulled };
}

beforeEach(async () => {
  process.env.SESSION_SECRET = "test-secret-test-secret-test-secret-0123";
  world.ctx = (await testContext({ withItems: false })).ctx;
  world.user = { id: USERS.kenny.id, homeZone: USERS.kenny.homeZone };
  world.readEml = 0;
  world.importText = 0;
  world.importFile = 0;
});

describe("the booking email route", () => {
  it("brings a pasted booking into the review inbox and answers with counts only", async () => {
    const response = await post(pasted(CX509));
    expect(response.status).toBe(303);
    expect(location(response)).toBe(`/trips/${TRIP_ID}/inbox?imported=1&matched=0`);
    expect(keysOf(response)).toEqual(["imported", "matched"]);
    expect(location(response)).not.toMatch(/PLACEHOLDER|CX509|example/);
    expect(world.readEml).toBe(0);
    expect(await listInbox(present(world.ctx), TRIP_ID, kenny)).toHaveLength(1);
  });

  it("reads a pasted raw message through readEml", async () => {
    const response = await post(pasted(RAW));
    expect(location(response)).toBe(`/trips/${TRIP_ID}/inbox?imported=1&matched=0`);
    expect(world.readEml).toBe(1);
  });

  it("reads an .eml upload through readEml", async () => {
    const response = await post(chosen(RAW, "booking.eml", "message/rfc822"));
    expect(location(response)).toBe(`/trips/${TRIP_ID}/inbox?imported=1&matched=0`);
    expect(world.readEml).toBe(1);
    expect(location(response)).not.toContain("booking.eml");
  });

  it("hands an .ics chosen in the same picker to the calendar import, with its dates", async () => {
    const response = await post(chosen(CALENDAR, "trip.ics", "text/calendar"));
    expect(location(response)).toBe(`/trips/${TRIP_ID}/inbox?imported=1&matched=0&left=0`);
    expect(world.readEml).toBe(0);
    const [entry] = await listInbox(present(world.ctx), TRIP_ID, kenny);
    expect(entry).toMatchObject({ source: "ics", label: "Calendar file" });
    const narrow = chosen(CALENDAR, "trip.ics", "text/calendar");
    narrow.set("from", "2031-01-01");
    narrow.set("to", "2031-01-31");
    expect(location(await post(narrow))).toBe(`/trips/${TRIP_ID}/import?problem=nothing_in_dates&from=2031-01-01&to=2031-01-31`);
    const wrong = chosen(CALENDAR, "trip.ics", "text/calendar");
    wrong.set("from", "2026-12-16");
    wrong.set("to", "2026-11-30");
    expect(location(await post(wrong))).toBe(`/trips/${TRIP_ID}/import?problem=from_after_to`);
  });

  it("a file named .ics that is not a calendar says so, as the .ics route does", async () => {
    expect(location(await post(chosen("just some words", "notes.ics", "")))).toBe(`/trips/${TRIP_ID}/import?problem=not_calendar`);
    expect(world.readEml).toBe(0);
  });

  it("an unreadable .eml gives the fixed unreadable problem", async () => {
    const parts = Array.from({ length: 250 }, (_, i) => ["--b1", "Content-Type: text/plain", "", `PLACEHOLDER_PART_${i}`]).flat();
    const many = ["Content-Type: multipart/mixed; boundary=\"b1\"", "", ...parts, "--b1--", ""].join("\r\n");
    const response = await post(chosen(many, "bad.eml", "message/rfc822"));
    expect(location(response)).toBe(`/trips/${TRIP_ID}/import?problem=unreadable`);
  });

  it("a paste with no booking gives the fixed no bookings problem", async () => {
    expect(location(await post(pasted("See you at the airport.")))).toBe(`/trips/${TRIP_ID}/import?problem=no_bookings`);
  });

  it("nothing pasted and no file gives the fixed no input problem", async () => {
    expect(location(await post(pasted("   \n ")))).toBe(`/trips/${TRIP_ID}/import?problem=no_input`);
    expect(location(await post(chosen("", "empty.eml", "message/rfc822")))).toBe(`/trips/${TRIP_ID}/import?problem=no_input`);
    expect(location(await post(new FormData()))).toBe(`/trips/${TRIP_ID}/import?problem=no_input`);
  });

  it.each([
    ["a pasted text", () => pasted("a".repeat(MAX_EMAIL_BYTES + 1))],
    ["a pasted text whose characters are short but whose bytes are over", () => pasted("é".repeat(MAX_EMAIL_BYTES / 2 + 1))],
    ["a file", () => chosen("a".repeat(MAX_EMAIL_BYTES + 1), "big.eml", "message/rfc822")],
  ])("%s over 2 MB with a declared length gives too_big and never calls the service", async (_name, form) => {
    const response = await post(form());
    expect(location(response)).toBe(`/trips/${TRIP_ID}/import?problem=too_big`);
    expect(world.importText + world.importFile).toBe(0);
  });

  it("a body declared over the cap is refused before it is read", async () => {
    const { request, pulled } = streamed(10 * 1024 * 1024, { "content-length": String(10 * 1024 * 1024) });
    expect(request.headers.get("content-length")).toBe(String(10 * 1024 * 1024));
    const response = await POST(request, { params: Promise.resolve({ tripId: TRIP_ID }) });
    expect(location(response)).toBe(`/trips/${TRIP_ID}/import?problem=too_big`);
    expect(pulled()).toBeLessThanOrEqual(1);
    expect(world.importText + world.importFile).toBe(0);
  });

  it("a body with no declared length is read only up to the cap, then stops, and never calls the service", async () => {
    const { request, pulled } = streamed(20 * 1024 * 1024);
    expect(request.headers.get("content-length")).toBeNull();
    const response = await POST(request, { params: Promise.resolve({ tripId: TRIP_ID }) });
    expect(location(response)).toBe(`/trips/${TRIP_ID}/import?problem=too_big`);
    expect(pulled()).toBeLessThan(10);
    expect(world.importText + world.importFile).toBe(0);
  });

  it.each([
    ["a cross site form", { origin: "https://evil.example.test" }],
    ["a form from a different host", { origin: "https://trips.test.evil.example" }],
    ["a form that says it is cross site and sends no origin", { origin: "", "sec-fetch-site": "cross-site" }],
  ])("refuses %s with 403 and imports nothing", async (_name, headers) => {
    const response = await post(pasted(CX509), headers);
    expect(response.status).toBe(403);
    expect(world.importText).toBe(0);
    expect(await listInbox(present(world.ctx), TRIP_ID, kenny)).toEqual([]);
  });

  it("sends a signed out person to sign in, with the page to come back to", async () => {
    world.user = null;
    const response = await post(pasted(CX509));
    expect(location(response)).toBe(`/sign-in?next=${encodeURIComponent(`/trips/${TRIP_ID}/import`)}`);
    expect(world.importText).toBe(0);
  });

  it("answers a person who is not on the trip like a missing trip, and stores nothing", async () => {
    world.user = { id: "00000000-0000-4000-8100-0000000000fd", homeZone: "UTC" };
    const response = await post(pasted(CX509));
    expect(location(response)).toBe("/not-on-your-account");
    expect(await listInbox(present(world.ctx), TRIP_ID, kenny)).toEqual([]);
  });

  it("answers a bad trip id with 404", async () => {
    expect((await post(pasted(CX509), {}, "not-a-uuid")).status).toBe(404);
  });

  it("logs only the trip id and the error class when something unexpected fails", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    world.ctx = { ...present(world.ctx), newId: () => "not-a-uuid" };
    const response = await post(pasted(CX509));
    expect(location(response)).toBe(`/trips/${TRIP_ID}/import?problem=try_again`);
    expect(error).toHaveBeenCalledTimes(1);
    const logged = JSON.stringify(error.mock.calls);
    expect(logged).not.toMatch(/PLACEHOLDER|CX509|NRT|example/);
    expect(error.mock.calls[0]).toEqual(["Email import failed", { tripId: TRIP_ID, error: expect.any(String) }]);
    error.mockRestore();
  });
});

describe("email problem codes and their words", () => {
  it("has fixed words for every code", () => {
    for (const code of EmailProblemCode.options) expect(emailProblemText(code).length).toBeGreaterThan(10);
    expect(emailProblemText("too_many")).toBe("Too many imports in a row. Wait a few minutes.");
  });

  it("reads only a known code from the address", () => {
    expect(emailProblemFromQuery({ problem: "unreadable" })).toBe("unreadable");
    expect(emailProblemFromQuery({ problem: "<script>" })).toBeNull();
    expect(emailProblemFromQuery({})).toBeNull();
  });

  it("maps errors to codes without carrying their text", () => {
    expect(emailProblemFor(new EmlError("too_large"))).toBe("too_big");
    expect(emailProblemFor(new EmlError("unreadable"))).toBe("unreadable");
    expect(emailProblemFor(new TooManyEmailImports())).toBe("too_many");
    expect(emailProblemFor(new NoBookingsFound())).toBe("no_bookings");
    expect(emailProblemFor(new EmailImportUnavailable())).toBe("try_again");
    expect(emailProblemFor(new Error("database exploded"))).toBeNull();
  });
});
