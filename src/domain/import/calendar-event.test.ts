import { describe, expect, it } from "vitest";
import { present } from "@/testing/present";
import { buildFixtureTrip, USERS } from "@/fixtures/december-trip";
import { projectTrip } from "../visibility/project";
import { toLocal } from "../time/format";
import { DATES_DISAGREE, mapCalendarEvent, type CalendarEvent } from "./calendar-event";
import { planCalendarImport } from "./pipeline";
import { streetOf } from "../places/property";
import { extractStayTimes, sentences } from "./patterns";
import type { Difference, TimeDifference } from "./proposal";

const ctx = { travelerIds: ["traveler-a"], homeZone: "America/New_York" };
const local = (t: { at: string; zone: string }) => toLocal(t).toFormat("yyyy-MM-dd'T'HH:mm");
const mapped = (ev: CalendarEvent) => mapCalendarEvent(ev, ctx);

const gmailStay: CalendarEvent = {
  summary: "Stay at Two bedroom flat beside MTR (Hong Kong)",
  eventType: "fromGmail",
  start: { date: "2026-12-10" },
  end: { date: "2026-12-14" },
  location: "",
  description: "",
};

const sharedHotel: CalendarEvent = {
  summary: "Hotel Sample Ueno (Tokyo)",
  eventType: "default",
  start: { date: "2026-12-13" },
  end: { date: "2026-12-15" },
  location: "Hotel Sample Ueno, 1-2-3 Ueno, Taito-ku, Tokyo 111-0032, Japan",
  description: "Check-in: Sun Dec 13 after 3:00pm\nCheck-out: Tue Dec 15\n2 nights",
};

describe("a Gmail all-day stay", () => {
  it("ends the day before Google's end date: Dec 10 to end Dec 14 is check-out Dec 13 at 11:00, estimated", () => {
    const { proposed, dates } = mapped(gmailStay);
    expect(proposed.type).toBe("stay");
    expect(local(proposed.start)).toBe("2026-12-10T15:00");
    expect(local(proposed.end)).toBe("2026-12-13T11:00");
    expect(proposed.end.zone).toBe("Asia/Hong_Kong");
    expect(proposed.endIsEstimated).toBe(true);
    expect(proposed.problems).toEqual([]);
    expect(dates).toBe("gmail");
  });

  it("a one-day Gmail event stays a plan", () => {
    const { proposed } = mapped({ ...gmailStay, end: { date: "2026-12-11" } });
    expect(proposed.type).toBe("plan");
  });

  it("an event someone made keeps its end date as the check-out day", () => {
    const { proposed, dates } = mapped({ ...gmailStay, eventType: "default" });
    expect(local(proposed.end)).toBe("2026-12-14T11:00");
    expect(dates).toBe("event");
  });

  it("an event with no type is read as one someone made", () => {
    const untyped = { ...gmailStay };
    delete untyped.eventType;
    expect(local(mapped(untyped).proposed.end)).toBe("2026-12-14T11:00");
  });
});

describe("the check-out date in the details", () => {
  it("a default event Dec 13 to end Dec 15 with Check-out: Tue Dec 15 stays Dec 13 to Dec 15", () => {
    const { proposed, dates } = mapped(sharedHotel);
    expect(local(proposed.start)).toBe("2026-12-13T15:00");
    expect(local(proposed.end)).toBe("2026-12-15T11:00");
    expect(proposed.problems).toEqual([]);
    expect(dates).toBe("details");
  });

  it("wins over a Gmail end date for every event type", () => {
    const { proposed } = mapped({ ...gmailStay, description: "Checkout: Sun Dec 13, 11:00am" });
    expect(local(proposed.end)).toBe("2026-12-13T11:00");
    expect(proposed.endIsEstimated).toBe(false);
    expect(proposed.problems).toEqual([]);
  });

  it("is kept when it disagrees with the calendar by more than a day, with the problem said", () => {
    const { proposed } = mapped({ ...sharedHotel, end: { date: "2026-12-17" } });
    expect(local(proposed.end)).toBe("2026-12-15T11:00");
    expect(proposed.problems).toContain(DATES_DISAGREE);
    expect(DATES_DISAGREE).toBe("The calendar dates and the check-out date in the details disagree.");
  });

  it("a day apart is not a disagreement", () => {
    expect(mapped({ ...sharedHotel, end: { date: "2026-12-16" } }).proposed.problems).toEqual([]);
  });

  describe("a details date on or before check-in, on a Dec 10 to 12 event", () => {
    const dec10to12 = { ...sharedHotel, start: { date: "2026-12-10" }, end: { date: "2026-12-12" } };

    it.each(["Check-out: Thu Dec 10", "Check-out: Dec 9"])("%s keeps the calendar's Dec 12, not a year-long stay, with the problem said", (description) => {
      const { proposed, dates } = mapped({ ...dec10to12, description });
      expect(proposed.type).toBe("stay");
      expect(local(proposed.start)).toBe("2026-12-10T15:00");
      expect(local(proposed.end)).toBe("2026-12-12T11:00");
      expect(proposed.problems).toContain(DATES_DISAGREE);
      expect(dates).toBe("event");
    });

    it("on a Gmail event it keeps the Gmail check-out day instead", () => {
      const { proposed } = mapped({ ...gmailStay, start: { date: "2026-12-10" }, end: { date: "2026-12-13" }, description: "Check-out: Thu Dec 10" });
      expect(local(proposed.end)).toBe("2026-12-12T11:00");
      expect(proposed.problems).toContain(DATES_DISAGREE);
    });

    it("a details date weeks away from the calendar's is not used either", () => {
      const { proposed } = mapped({ ...dec10to12, description: "Check-out: Dec 30" });
      expect(local(proposed.end)).toBe("2026-12-12T11:00");
      expect(proposed.problems).toContain(DATES_DISAGREE);
    });
  });

  it("takes the next year when the check-out month comes after the turn of the year", () => {
    const { proposed } = mapped({ ...sharedHotel, start: { date: "2026-12-30" }, end: { date: "2027-01-02" }, description: "Check-out: Sat Jan 2" });
    expect(local(proposed.end)).toBe("2027-01-02T11:00");
  });
});

describe("lines are sentences", () => {
  it("a newline separated description gives check-in 3:00pm and an estimated 11:00 check-out, not 3:00pm", () => {
    const { proposed } = mapped(sharedHotel);
    expect(proposed.startIsEstimated).toBe(false);
    expect(proposed.endIsEstimated).toBe(true);
    expect(extractStayTimes(present(sharedHotel.description))).toEqual({ checkIn: "15:00", checkOut: null, checkOutDay: { month: 12, day: 15 } });
  });

  it("splits on newlines as well as sentence ends", () => {
    expect(sentences("Check-in: Sun Dec 13 after 3:00pm\r\nCheck-out: Tue Dec 15. 2 nights.")).toEqual(["Check-in: Sun Dec 13 after 3:00pm", "Check-out: Tue Dec 15. 2 nights."]);
  });
});

describe("the event type is read, never kept", () => {
  it("is left out of the raw records stored with the inbox entry", () => {
    const [entry] = planCalendarImport([gmailStay], [], { calendarTravelers: {}, defaultTravelerIds: ["traveler-a"], homeZone: "America/New_York" });
    expect(JSON.stringify(present(entry).raw)).not.toContain("eventType");
    expect(JSON.stringify(present(entry).raw)).not.toContain("fromGmail");
  });
});

function endDifference(differences: Difference[]): TimeDifference {
  const found = differences.find((d): d is TimeDifference => d.field === "end");
  return present(found);
}

describe("two records for one booking that disagree on dates", () => {
  const plan = (events: CalendarEvent[]) => planCalendarImport(events, [], { calendarTravelers: {}, defaultTravelerIds: ["traveler-a"], homeZone: "America/New_York" });
  const sameFlat = { ...gmailStay, summary: "Flat at 9 Sample Road (Hong Kong)", location: "9 Sample Road, Kowloon, Hong Kong" };

  it("shows both check-out dates and preselects the one from the details over the Gmail event", () => {
    const [entry] = plan([{ ...sameFlat, end: { date: "2026-12-17" } }, { ...sameFlat, eventType: "default", end: { date: "2026-12-15" }, description: "Check-out: Mon Dec 14" }]);
    const end = endDifference(present(entry).differences);
    expect(end.options.map(local).sort()).toEqual(["2026-12-14T11:00", "2026-12-16T11:00"]);
    expect(local(present(end.options[present(end.preferred)]))).toBe("2026-12-14T11:00");
  });

  it("preselects a default event's dates over a Gmail event's", () => {
    const [entry] = plan([{ ...sameFlat, end: { date: "2026-12-15" } }, { ...sameFlat, eventType: "default", end: { date: "2026-12-16" } }]);
    const end = endDifference(present(entry).differences);
    expect(end.options.map(local).sort()).toEqual(["2026-12-14T11:00", "2026-12-16T11:00"]);
    expect(local(present(end.options[present(end.preferred)]))).toBe("2026-12-16T11:00");
  });
});

describe("the same booking from another source", () => {
  const existing = (address: string) => {
    const airbnb = present(projectTrip(buildFixtureTrip(), { kind: "member", userId: USERS.kenny.id, homeZone: "America/New_York" }).items.find((i) => i.title.startsWith("Cordis")));
    return { ...airbnb, id: "flat", title: "Flat at 9 Sample Road", stay: { propertyName: "Flat at 9 Sample Road", kind: "rental" as const }, location: { name: "Flat at 9 Sample Road", city: "Hong Kong", address } };
  };

  it("matches on the street address after normalising, building names dropped", () => {
    expect(streetOf("Cordis Hong Kong, 555 Shanghai Street, Mong Kok, Kowloon, Hong Kong")).toBe("555 shanghai street");
    expect(streetOf("555 Shanghai St., Mong Kok")).toBe("555 shanghai street");
    const [entry] = planCalendarImport([{ ...gmailStay, location: "555 Shanghai St, Mong Kok, Hong Kong" }], [existing("Cordis Hong Kong, 555 Shanghai Street, Mong Kok, Kowloon, Hong Kong")], { calendarTravelers: {}, defaultTravelerIds: ["traveler-a"], homeZone: "America/New_York" });
    expect(present(entry).match).toMatchObject({ itemId: "flat", strength: "strong" });
  });

  it.each([
    ["Hotel Kikyo Asakusa, Taito-ku, Tokyo 111-0032, Japan", "Mitsui Garden Ueno, Taito-ku, Tokyo 111-0032, Japan"],
    ["Shop 3, 12 Shanghai St, Mong Kok", "Shop 3, 500 Shanghai Street, Mong Kok"],
    ["Floor 2, 12 Shanghai St, Mong Kok", "Floor 2, 500 Shanghai Street, Mong Kok"],
    ["555 Shanghai Street, Mong Kok", "380 Shanghai Street, Mong Kok"],
  ])("%s and %s are not the same booking", (have, incoming) => {
    const [entry] = planCalendarImport([{ ...gmailStay, location: incoming }], [existing(have)], { calendarTravelers: {}, defaultTravelerIds: ["traveler-a"], homeZone: "America/New_York" });
    expect(present(entry).match).toBeNull();
  });

  it("reads only a house number plus a street as a street", () => {
    expect(streetOf("Hotel Kikyo Asakusa, Taito-ku, Tokyo 111-0032, Japan")).toBeNull();
    expect(streetOf("Shop 3")).toBeNull();
    expect(streetOf("Floor 2, 12 Shanghai St")).toBe("12 shanghai street");
    expect(streetOf("2/F, 380 Nathan Road")).toBe("380 nathan road");
    expect(streetOf("New York, NY 10001")).toBeNull();
    expect(streetOf("Hauptstraße 5, 10115 Berlin")).toBe("5 hauptstraße");
  });

  it("a different street is not the same booking", () => {
    const [entry] = planCalendarImport([{ ...gmailStay, location: "12 Austin Road, Tsim Sha Tsui" }], [existing("Cordis Hong Kong, 555 Shanghai Street, Mong Kok, Kowloon, Hong Kong")], { calendarTravelers: {}, defaultTravelerIds: ["traveler-a"], homeZone: "America/New_York" });
    expect(present(entry).match).toBeNull();
  });
});
