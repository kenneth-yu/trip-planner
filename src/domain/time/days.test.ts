import { present } from "@/testing/present";
import { describe, expect, it } from "vitest";
import { buildFixtureTrip, TRIP_ID, USERS } from "@/fixtures/december-trip";
import { projectTrip } from "../visibility/project";
import type { Item } from "../types";
import { buildDays, groupFreeDays, whereAt, type Day } from "./days";
import { DateTime } from "./luxon";

const view = projectTrip(buildFixtureTrip(), { kind: "member", userId: USERS.kenny.id, homeZone: "America/New_York" });
const days = buildDays(view);
const day = (key: string) => present(days.find((d) => d.key === key));

describe("day by day", () => {
  it("runs Tue Dec 1 to Tue Dec 15 with no gaps", () => {
    expect(days[0].header).toBe("Tue Dec 1");
    expect(present(days.at(-1)).header).toBe("Tue Dec 15");
    expect(days).toHaveLength(15);
  });

  it("NH147 belongs to Dec 1 and Dec 2 opens with the arrival line", () => {
    expect(day("2026-12-01").entries.map((e) => e.kind)).toEqual(["flight"]);
    const first = day("2026-12-02").entries[0];
    expect(first.kind).toBe("arrival");
    if (first.kind === "arrival") expect(`${first.time} ${first.text}`).toBe("5:25am Landed from New York");
  });

  it("travel days name both cities", () => {
    expect(day("2026-12-01").place).toBe("New York to Tokyo");
    expect(day("2026-12-05").place).toBe("Tokyo to Hong Kong");
    expect(day("2026-12-03").place).toBe("Tokyo");
  });

  it("a stay with no known place never decides where you are", () => {
    expect(day("2026-12-11").place).toBe("Hong Kong");
    expect(day("2026-12-12").place).toBe("Hong Kong");
  });

  it("free days say so, and only fixture items appear", () => {
    for (const key of ["2026-12-03", "2026-12-04", "2026-12-07", "2026-12-08", "2026-12-09", "2026-12-11", "2026-12-12", "2026-12-14"]) {
      expect(day(key).isFree, key).toBe(true);
    }
  });

  it("stays show check in on the first day and check out on the last, estimated wording", () => {
    const dec6 = day("2026-12-06").entries.filter((e) => e.kind === "check_out" || e.kind === "check_in");
    const texts = dec6.map((e) => ("text" in e ? e.text : ""));
    expect(texts).toContain("Check out by 11:00am: Kestrel Hotel");
    expect(texts).toContain("Check in: Lychee Hotel Luohu");
  });

  it("head spa sits on Wed Dec 2 at 6:30pm with a NY reference", () => {
    const spa = present(day("2026-12-02").entries.find((e) => e.kind === "event"));
    expect(spa.kind === "event" && [spa.time, spa.home]).toEqual(["6:30pm", "4:30am NY"]);
  });

  it("NH148 lands on its own departure date, so Dec 15 has no arrival line", () => {
    expect(day("2026-12-15").entries.some((e) => e.kind === "arrival")).toBe(false);
  });
});

describe("whereAt", () => {
  const at = (local: string, zone: string) => DateTime.fromISO(local, { zone }).toMillis();
  it("is in the air during a flight, dated by the departure zone", () => {
    expect(whereAt(at("2026-12-01T10:00", "America/New_York"), view.items, view.homeZone)).toMatchObject({ kind: "air", zone: "America/New_York" });
  });
  it("uses the latest arrival", () => {
    expect(whereAt(at("2026-12-03T12:00", "Asia/Tokyo"), view.items, view.homeZone)).toMatchObject({ city: "Tokyo", zone: "Asia/Tokyo" });
  });
  it("a stay that began after the last arrival wins (moved city with no transport)", () => {
    expect(whereAt(at("2026-12-07T17:00", "Asia/Shanghai"), view.items, view.homeZone)).toMatchObject({ city: "Shenzhen" });
  });
  it("falls back to home before the trip", () => {
    expect(whereAt(at("2026-11-26T12:00", "America/New_York"), view.items, view.homeZone).zone).toBe("America/New_York");
  });
});

describe("change days read in travel order (WP-58)", () => {
  const AIRBNB = "00000000-0000-4000-8400-000000000009";
  const TOKYO_AGAIN = "00000000-0000-4000-8400-000000000012";
  const lines = (d: Day) =>
    d.entries.map((e) => {
      if (e.kind === "flight") return `flight ${e.card.header}`;
      if (e.kind === "check_in" || e.kind === "check_out") return [e.lead ?? e.time, e.text, e.note].filter((s) => s !== null && s !== "").join(" | ");
      return e.kind;
    });
  const withStay = (id: string, change: Partial<Item>) => {
    const trip = buildFixtureTrip();
    trip.items = trip.items.map((i) => (i.id === id ? { ...i, ...change } : i));
    return trip;
  };

  it("on Dec 13 the 11:00am check-out shows before the 10:30am CX573, then the Tokyo check-in", () => {
    const dec13 = day("2026-12-13");
    expect(lines(dec13).filter((l) => !l.includes("Stay at Total"))).toEqual([
      "Check out of Cordis, 555 Shanghai Street before you leave for the airport | Check-out is by 11:00am",
      expect.stringMatching(/^flight CX ?573/),
      "after | Check in at Hotel Kikyo Asakusa",
    ]);
    expect(dec13.place).toBe("Hong Kong to Tokyo");
  });

  it("keeps the check-in time in the time column, once, when you arrive before it opens", () => {
    expect(lines(day("2026-12-05"))).toContain("3:00pm | Check in at Kestrel Hotel");
  });

  it("an estimated check-in on a change day still says it is an estimate", () => {
    const trip = buildFixtureTrip();
    trip.items = trip.items.map((i) => (i.title === "Kestrel Hotel" ? { ...i, startIsEstimated: true } : i));
    const dec5 = present(buildDays(projectTrip(trip, { kind: "member", userId: USERS.kenny.id, homeZone: "America/New_York" })).find((d) => d.key === "2026-12-05"));
    expect(lines(dec5)).toContain("3:00pm | Check in at Kestrel Hotel, usually from 3:00pm");
  });

  it("Dec 15: an 11:00am check-out before a 10:55pm flight keeps its time and its place, with or without a time to the airport", () => {
    const asOnMain = ["11:00am | Check out by 11:00am: Hotel Kikyo Asakusa", expect.stringMatching(/^flight NH ?148/)];
    expect(lines(day("2026-12-15"))).toEqual(asOnMain);
    const trip = withStay(TOKYO_AGAIN, { stay: { propertyName: "Hotel Kikyo Asakusa", kind: "hotel", timeToAirportMinutes: 60 } });
    const dec15 = present(buildDays(projectTrip(trip, { kind: "member", userId: USERS.kenny.id, homeZone: "America/New_York" })).find((d) => d.key === "2026-12-15"));
    expect(lines(dec15)).toEqual(asOnMain);
    expect(JSON.stringify(dec15.entries)).not.toContain("6:55pm");
    expect(dec15.summary).toBeNull();
  });

  it("uses the leave-for-the-airport time when the stay knows how far the airport is", () => {
    const trip = withStay(AIRBNB, { stay: { propertyName: "Cordis, 555 Shanghai Street", kind: "rental", timeToAirportMinutes: 60 } });
    const dec13 = present(buildDays(projectTrip(trip, { kind: "member", userId: USERS.kenny.id, homeZone: "America/New_York" })).find((d) => d.key === "2026-12-13"));
    expect(lines(dec13)[0]).toBe("Check out of Cordis, 555 Shanghai Street before you leave, around 6:30am | Check-out is by 11:00am");
  });

  it("a change day opens with one line built from its own entries", () => {
    expect(day("2026-12-13").summary).toBe("Check out of Cordis, 555 Shanghai Street, fly CX573 to Tokyo, check in at Hotel Kikyo Asakusa.");
    expect(day("2026-12-05").summary).toBe("Check out of Hotel Kikyo Asakusa, fly CX562 to Hong Kong, check in at Kestrel Hotel.");
  });

  it("has no summary without a check-out, a departure and a check-in in that order", () => {
    expect(day("2026-12-15").summary).toBeNull();
    expect(day("2026-12-06").summary).toBeNull();
    expect(day("2026-12-02").summary).toBeNull();
    expect(day("2026-12-01").summary).toBeNull();
  });

  it("a stay the person cannot see is left out of their summary and their day", () => {
    const trip = withStay(TOKYO_AGAIN, { visibility: "only_me", createdBy: USERS.jacob.id });
    trip.memberships.push({ tripId: TRIP_ID, userId: "user-mom", role: "viewer" });
    for (const userId of [USERS.kenny.id, "user-mom"]) {
      const dec13 = present(buildDays(projectTrip(trip, { kind: "member", userId, homeZone: "America/New_York" })).find((d) => d.key === "2026-12-13"));
      expect(dec13.summary).toBeNull();
      expect(JSON.stringify(dec13)).not.toContain("Hotel Kikyo Asakusa");
    }
    const jacobs = present(buildDays(projectTrip(trip, { kind: "member", userId: USERS.jacob.id, homeZone: "America/New_York" })).find((d) => d.key === "2026-12-13"));
    expect(jacobs.summary).toContain("check in at Hotel Kikyo Asakusa");
  });

  it("a viewer sees the same summary line", () => {
    const trip = buildFixtureTrip();
    trip.memberships.push({ tripId: TRIP_ID, userId: "user-mom", role: "viewer" });
    const dec13 = present(buildDays(projectTrip(trip, { kind: "member", userId: "user-mom", homeZone: "America/New_York" })).find((d) => d.key === "2026-12-13"));
    expect(dec13.summary).toBe("Check out of Cordis, 555 Shanghai Street, fly CX573 to Tokyo, check in at Hotel Kikyo Asakusa.");
  });
});

describe("grouping free days", () => {
  it("merges consecutive free days in the same place into one row", () => {
    const groups = groupFreeDays(days).filter((g) => g.isFree).map((g) => [g.header, g.place, g.keys.length]);
    expect(groups).toEqual([
      ["Thu Dec 3 to Fri Dec 4", "Tokyo", 2],
      ["Mon Dec 7 to Wed Dec 9", "Shenzhen", 3],
      ["Fri Dec 11 to Sat Dec 12", "Hong Kong", 2],
      ["Mon Dec 14", "Tokyo", 1],
    ]);
  });

  it("keeps every date reachable by its key", () => {
    expect(groupFreeDays(days).flatMap((g) => g.keys)).toEqual(days.map((d) => d.key));
  });
});
