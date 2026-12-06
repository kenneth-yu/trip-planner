import { fixture } from "@/fixtures/december-trip";
import { FakeGmailBookings, FakeGoogleCalendar, GMAIL_EVENT_TYPE, GoogleAuthorizationError, MIRROR_DESCRIPTION, type GmailBookingReader } from "./calendar-api";

const PRIMARY = "kenny primary";
let account: FakeGoogleCalendar | null = null;
let gmail: FakeGmailBookings | null = null;

export function fakeImportAccount(): FakeGoogleCalendar {
  if (account) return account;
  const google = new FakeGoogleCalendar();
  const names = [...new Set(fixture.calendarEvents.map((e) => e.calendar))].filter((name): name is string => typeof name === "string");
  for (const name of names) google.seedCalendar(name, fixture.calendarEvents.filter((e) => e.calendar === name), { primary: name === PRIMARY });
  google.seedCalendar("Asia, December 2026 (Seecha)", [], { description: MIRROR_DESCRIPTION });
  google.seedCalendar("Holidays in United States", [], { id: "en.usa#holiday@group.v.calendar.google.com" });
  account = google;
  return google;
}

export const FAKE_GMAIL_BOOKINGS = [
  {
    id: "fake-gmail-flight-1",
    status: "confirmed" as const,
    updated: "2026-11-20T10:00:00Z",
    event: {
      eventType: GMAIL_EVENT_TYPE,
      summary: "Flight to Hong Kong (CX 509)",
      start: { dateTime: "2026-12-05T09:00:00+09:00", timeZone: "Asia/Tokyo" },
      end: { dateTime: "2026-12-05T13:25:00+08:00", timeZone: "Asia/Hong_Kong" },
      location: "Tokyo NRT",
      description: "",
    },
  },
  {
    id: "fake-gmail-stay-1",
    status: "confirmed" as const,
    updated: "2026-11-20T10:05:00Z",
    event: {
      eventType: GMAIL_EVENT_TYPE,
      summary: "Stay at Queen beds, 4Rms beside MTR",
      start: { date: "2026-12-06" },
      end: { date: "2026-12-09" },
      location: "",
      description: "",
    },
  },
];

export function fakeGmailAccount(refused: boolean): GmailBookingReader {
  if (refused)
    return {
      listGmailBookings: async () => {
        throw new GoogleAuthorizationError(400, "Google sign in failed: 400");
      },
    };
  if (gmail) return gmail;
  gmail = new FakeGmailBookings();
  gmail.bookings = structuredClone(FAKE_GMAIL_BOOKINGS);
  return gmail;
}
