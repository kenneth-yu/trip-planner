import { sleepPlan } from "@/domain/timeline/sleep-plan";
import { describe, expect, it } from "vitest";
import { buildFixtureTrip, byFlight, fixtureItem, fixtureUuid, FIXTURE_TODAY, TRIP_ID, USERS } from "@/fixtures/december-trip";
import { present } from "@/testing/present";
import { projectTrip } from "../visibility/project";
import { DateTime } from "../time/luxon";
import { fromLocal, localDateKey } from "../time/format";
import { mapCalendarEvent, type CalendarEvent } from "../import/calendar-event";
import type { Item } from "../types";
import { buildTripGrid, CITY_TONES, dayStrip, drawnOnOverview, firstClause, halfDays, NO_CITY_TONE, phoneChecks, phoneOverview, pickDay, spanText, toneOf, tripSpan, upNext } from "./trip-grid";

const NY = "America/New_York";
const now = new Date(FIXTURE_TODAY).getTime();
const kenny = { kind: "member" as const, userId: USERS.kenny.id, homeZone: NY };
const view = projectTrip(buildFixtureTrip(), kenny);
const grid = present(buildTripGrid(view, now, sleepPlan(view)));
const col = (key: string) => grid.days.findIndex((d) => d.key === key);

describe("trip grid on the fixture trip", () => {
  it("has one equal column per day, Tue Dec 1 to Tue Dec 15", () => {
    expect(grid.days.map((d) => `${d.weekday} ${d.day}`)).toEqual([
      "Tue 1", "Wed 2", "Thu 3", "Fri 4", "Sat 5", "Sun 6", "Mon 7", "Tue 8", "Wed 9", "Thu 10", "Fri 11", "Sat 12", "Sun 13", "Mon 14", "Tue 15",
    ]);
    expect(grid.days[0].month).toBe("Dec");
    expect(grid.days[1].month).toBeNull();
  });

  it("reads as a route", () => {
    expect(grid.route).toEqual(["New York", "Tokyo", "Hong Kong", "Shenzhen", "Hong Kong", "Tokyo", "New York"]);
  });

  it("shows where you sleep each night as city blocks over the nights", () => {
    expect(grid.sleep.map((s) => [s.city, grid.days[s.from].day, s.nights, s.cityIndex])).toEqual([
      ["Tokyo", "2", 3, 0],
      ["Hong Kong", "5", 1, 1],
      ["Shenzhen", "6", 4, 2],
      ["Hong Kong", "10", 3, 1],
      ["Tokyo", "13", 2, 0],
    ]);
  });

  describe("stays run check-in to check-out by half days (WP-58)", () => {
    const mid = (key: string) => 2 * col(key) + 1;
    const span = (city: string, from: string) => present(grid.sleep.find((s) => s.city === city && grid.days[s.from].key === from));

    it("a 3 night stay starts at the middle of its check-in day and ends at the middle of its check-out day", () => {
      const airbnb = span("Hong Kong", "2026-12-10");
      expect([airbnb.start, airbnb.end]).toEqual([mid("2026-12-10"), mid("2026-12-13")]);
      expect(airbnb.dates).toBe("Thu Dec 10 to Sun Dec 13");
      expect(airbnb.label).toBe("Hong Kong, Thu Dec 10 to Sun Dec 13, 3 nights, Cordis, 555 Shanghai Street");
    });

    it("a 1 night stay covers half of each of its two days", () => {
      const kestrel = span("Hong Kong", "2026-12-05");
      expect([kestrel.start, kestrel.end]).toEqual([mid("2026-12-05"), mid("2026-12-06")]);
      expect(kestrel.label).toBe("Hong Kong, Sat Dec 5 to Sun Dec 6, 1 night, Kestrel Hotel");
    });

    it("a stay ending on the trip's last day still draws its morning half", () => {
      const tokyo = span("Tokyo", "2026-12-13");
      expect(grid.days.at(-1)?.key).toBe("2026-12-15");
      expect([tokyo.start, tokyo.end]).toEqual([mid("2026-12-13"), mid("2026-12-15")]);
      expect(tokyo.end).toBeLessThan(2 * grid.days.length);
    });

    it("stays on the first or last day keep their half, and never run past the grid", () => {
      expect(halfDays(0, 2, 15)).toEqual({ start: 1, end: 5 });
      expect(halfDays(12, 14, 15)).toEqual({ start: 25, end: 29 });
      expect(halfDays(13, 15, 15)).toEqual({ start: 27, end: 30 });
    });

    it("two stays hand off at the middle of the change day: the old one has the morning, the new one the afternoon", () => {
      expect([span("Hong Kong", "2026-12-10").end, span("Tokyo", "2026-12-13").start]).toEqual([mid("2026-12-13"), mid("2026-12-13")]);
      expect([span("Tokyo", "2026-12-02").end, span("Hong Kong", "2026-12-05").start]).toEqual([mid("2026-12-05"), mid("2026-12-05")]);
    });

    it("the phone overview splits the change day's bar: Hong Kong in the morning, Tokyo in the evening", () => {
      const overview = phoneOverview(grid, [], "2026-11-26");
      const row = (key: string) => present(overview.rows.find((r) => r.key === key));
      expect([row("2026-12-13").morningCityIndex, row("2026-12-13").cityIndex]).toEqual([1, 0]);
      expect([row("2026-12-02").morningCityIndex, row("2026-12-02").cityIndex]).toEqual([null, 0]);
      expect([row("2026-12-15").morningCityIndex, row("2026-12-15").night]).toEqual([0, "none"]);
      expect(row("2026-12-10").sleeping).toBe("Hong Kong until Sun Dec 13");
      expect(row("2026-12-10").label).toMatch(/^Thu Dec 10, sleeping in Hong Kong until Sun Dec 13, /);
      expect(row("2026-12-13").bar).toEqual([
        { tone: 1, first: false, last: true },
        { tone: 0, first: true, last: false },
      ]);
      expect(row("2026-12-15").bar).toEqual([{ tone: 0, first: false, last: true }, null]);
      expect(row("2026-12-01").bar).toEqual([null, null]);
    });
  });

  it("lists travel on the day it happens, with local times", () => {
    const at = (key: string) => grid.travel[col(key)].map((t) => [t.title, t.time]);
    expect(at("2026-12-01")).toEqual([["NH147 to Tokyo", "leaves 12:55am"]]);
    expect(at("2026-12-02")).toEqual([["Land in Tokyo", "5:25am, clocks +14h"]]);
    expect(at("2026-12-05")).toEqual([
      ["CX562 to Hong Kong", "leaves 8:50am"],
      ["Land in Hong Kong", "1:25pm, clocks \u22121h"],
    ]);
    expect(at("2026-12-15")).toEqual([
      ["NH148 to New York", "leaves 10:55pm"],
      ["Land in New York", "9:55pm, clocks \u221214h"],
    ]);
  });

  it("flags missing transport on the day you move", () => {
    const missing = grid.travel.flatMap((cell, i) => cell.filter((t) => t.kind === "missing").map((t) => [grid.days[i].day, t.title]));
    expect(missing).toEqual([
      ["6", "No way to Shenzhen booked"],
      ["10", "No way to Hong Kong booked"],
    ]);
  });

  describe("bubbles outside the stay-to-stay changes (WP-126)", () => {
    const missingIn = (agg: ReturnType<typeof buildFixtureTrip>) => {
      const v = projectTrip(agg, kenny);
      const g = present(buildTripGrid(v, now, sleepPlan(v)));
      return g.travel.flatMap((cell, i) => cell.filter((t) => t.kind === "missing").map((t) => [g.days[i].key, t.title]));
    };
    const transfer = (agg: ReturnType<typeof buildFixtureTrip>, n: number, from: string, to: string, leaves: string, arrives: string): Item => ({
      ...fixtureItem(agg, byFlight("CX562")),
      id: fixtureUuid(4, n),
      type: "transfer",
      title: `Train to ${to}`,
      flight: undefined,
      location: null,
      start: fromLocal(leaves, "Asia/Tokyo"),
      end: fromLocal(arrives, "Asia/Tokyo"),
      transfer: { mode: "train", fromPlace: { city: from }, toPlace: { city: to } },
      private: [],
      deadlines: [],
    });

    it("keeps a gap before the first stay and after the last one, as before", () => {
      const agg = buildFixtureTrip();
      agg.items.push(transfer(agg, 1262, "Yokohama", "Tokyo", "2026-12-02T08:00", "2026-12-02T09:00"), transfer(agg, 1263, "Yokohama", "Tokyo", "2026-12-15T18:00", "2026-12-15T19:00"));
      expect(missingIn(agg)).toEqual([
        ["2026-12-02", "No way to Yokohama booked"],
        ["2026-12-06", "No way to Shenzhen booked"],
        ["2026-12-10", "No way to Hong Kong booked"],
        ["2026-12-15", "No way to Yokohama booked"],
      ]);
    });

    it("a flight into the last stay's city that leaves after its check-in adds no bubble either way", () => {
      const agg = buildFixtureTrip();
      agg.items = agg.items.map((i) => (i.flight?.flightNumber === "CX573" ? { ...i, start: fromLocal("2026-12-13T16:00", "Asia/Hong_Kong"), end: fromLocal("2026-12-13T21:00", "Asia/Tokyo") } : i));
      expect(missingIn(agg)).toEqual([
        ["2026-12-06", "No way to Shenzhen booked"],
        ["2026-12-10", "No way to Hong Kong booked"],
      ]);
    });
  });

  it("puts plans in their day, in time order", () => {
    expect(grid.plans[col("2026-12-02")].map((p) => `${p.time} ${p.title}`)).toEqual(["6:30pm Head spa"]);
    expect(grid.plans[col("2026-12-05")].map((p) => `${p.time} ${p.title}`)).toEqual(["5:00pm Marlowe Tailor", "6:45pm Lucky Star Cards"]);
  });

  it("keeps the unclear stay apart, over its nights", () => {
    expect(grid.unsure.map((u) => [u.title, grid.days[u.from].day, u.to - u.from])).toEqual([["Stay at Total (USD) $1,276.45", "10", 3]]);
  });

  it("shows a hidden item only as Busy", () => {
    const agg = buildFixtureTrip();
    const base = present(agg.items.find((i) => i.type === "plan"));
    agg.items.push({
      ...base, id: "item-secret", title: "Ring shopping", createdBy: USERS.jacob.id, visibility: "only_me", showAsBusy: true,
      start: fromLocal("2026-12-11T15:00", "Asia/Hong_Kong"), end: fromLocal("2026-12-11T16:00", "Asia/Hong_Kong"),
    });
    const g = present(buildTripGrid(projectTrip(agg, kenny), now, sleepPlan(projectTrip(agg, kenny))));
    expect(g.plans[g.days.findIndex((d) => d.key === "2026-12-11")].map((p) => p.title)).toEqual(["Busy"]);
    expect(JSON.stringify(g)).not.toContain("Ring");
  });

  it("marks today during the trip only", () => {
    expect(grid.days.some((d) => d.today)).toBe(false);
    const during = present(buildTripGrid(view, DateTime.fromISO("2026-12-07T12:00", { zone: "Asia/Shanghai" }).toMillis(), sleepPlan(view)));
    expect(during.days.filter((d) => d.today).map((d) => d.day)).toEqual(["7"]);
  });

  it("gives a viewer the same grid of what they may see", () => {
    const agg = buildFixtureTrip();
    agg.memberships.push({ tripId: TRIP_ID, userId: "user-mom", role: "viewer" });
    expect(present(buildTripGrid(projectTrip(agg, { kind: "member", userId: "user-mom", homeZone: NY }), now, sleepPlan(projectTrip(agg, { kind: "member", userId: "user-mom", homeZone: NY })))).route).toEqual(grid.route);
  });

  it("opens on the day you asked for, else today, else the first day", () => {
    expect(pickDay(grid.days, "2026-12-05")).toBe("2026-12-05");
    expect(pickDay(grid.days, "2027-01-01")).toBe("2026-12-01");
    expect(pickDay(grid.days, null)).toBe("2026-12-01");
    const during = present(buildTripGrid(view, DateTime.fromISO("2026-12-07T12:00", { zone: "Asia/Shanghai" }).toMillis(), sleepPlan(view)));
    expect(pickDay(during.days, null)).toBe("2026-12-07");
    expect(pickDay([], null)).toBeNull();
  });

  it("summarizes dates with a friendly countdown", () => {
    expect(tripSpan(view, now)).toEqual({ dates: "Dec 1 to 15", countdown: "You leave in 5 days", planning: false });
  });

  describe("the planning line", () => {
    const drafted = (every: boolean) => ({ ...view, items: view.items.map((item, index) => ({ ...item, booked: every ? false : index !== 0 })) });

    it("reads Planning and the dates, in place of the countdown, when every item is not booked yet", () => {
      const span = present(tripSpan(drafted(true), now));
      expect(span).toEqual({ dates: "Dec 1 to 15", countdown: null, planning: true });
      expect(spanText(span)).toBe("Planning, Dec 1 to 15");
    });

    it("goes back to the normal line the moment one item is booked", () => {
      const span = present(tripSpan(drafted(false), now));
      expect(span.planning).toBe(false);
      expect(spanText(span)).toBe("Dec 1 to 15 · You leave in 5 days");
    });

    it("stays on Planning while the dates have not been booked, even when they have already begun or passed", () => {
      const during = DateTime.fromISO("2026-12-07T12:00", { zone: "Asia/Shanghai" }).toMillis();
      const after = DateTime.fromISO("2027-02-01T12:00", { zone: "Asia/Shanghai" }).toMillis();
      for (const at of [during, after]) expect(spanText(present(tripSpan(drafted(true), at)))).toBe("Planning, Dec 1 to 15");
    });

    it("says the dates across two months, as the normal line does", () => {
      const span = present(tripSpan({ ...drafted(true), items: drafted(true).items.filter((i) => i.start.at < "2026-12-02T00:00:00Z" || i.end.at > "2026-12-14T00:00:00Z") }, now));
      expect(spanText(span)).toMatch(/^Planning, [A-Z][a-z]{2} \d+ to \d+$/);
    });

    it("goes through the projection: the editor of an all-draft trip sees Planning, an invited viewer and a link visitor see no line at all", () => {
      const agg = buildFixtureTrip();
      for (const item of agg.items) item.booked = false;
      agg.memberships.push({ tripId: TRIP_ID, userId: "user-mom", role: "viewer" });
      agg.shareLink = { enabled: true, showsDeadlines: false };
      const owner = projectTrip(agg, kenny);
      expect(spanText(present(tripSpan(owner, now)))).toBe("Planning, Dec 1 to 15");
      expect(tripSpan(projectTrip(agg, { kind: "member", userId: "user-mom", homeZone: NY }), now)).toBeNull();
      expect(tripSpan(projectTrip(agg, { kind: "link", homeZone: NY }), now)).toBeNull();
    });

    it("keeps the normal line for an invited viewer when only some items are not booked", () => {
      const agg = buildFixtureTrip();
      agg.items[0].booked = false;
      agg.memberships.push({ tripId: TRIP_ID, userId: "user-mom", role: "viewer" });
      const span = present(tripSpan(projectTrip(agg, { kind: "member", userId: "user-mom", homeZone: NY }), now));
      expect(span.planning).toBe(false);
      expect(spanText(span)).toMatch(/^[A-Z][a-z]{2} \d+ to .+ · You leave in \d+ days$/);
    });

    it("shows nothing for a trip with no items, planning or not", () => {
      expect(tripSpan({ ...view, items: [] }, now)).toBeNull();
    });
  });

  it("writes the normal line with the countdown after the dates, and the dates alone when there is none", () => {
    expect(spanText({ dates: "Dec 1 to 15", countdown: "You leave in 5 days", planning: false })).toBe("Dec 1 to 15 · You leave in 5 days");
    expect(spanText({ dates: "Dec 1 to 15", countdown: null, planning: false })).toBe("Dec 1 to 15");
  });
});

describe("a clock change in the grid", () => {
  it("is written with a true minus sign everywhere, never a hyphen", () => {
    const shown = grid.travel.flat().map((t) => t.time ?? "").filter((text) => text.includes("clocks"));
    expect(shown.length).toBeGreaterThan(2);
    expect(shown.some((text) => text.includes("\u2212"))).toBe(true);
    expect(shown.filter((text) => /[-]\d+(\.\d)?h/.test(text))).toEqual([]);
  });
});

describe("day strip for phones", () => {
  const strip = dayStrip(grid);

  it("has one chip per day with the city you sleep in that night", () => {
    expect(strip.map((d) => `${d.day} ${d.city ?? "-"}`)).toEqual([
      "1 -", "2 Tokyo", "3 Tokyo", "4 Tokyo", "5 Hong Kong", "6 Shenzhen", "7 Shenzhen", "8 Shenzhen", "9 Shenzhen",
      "10 Hong Kong", "11 Hong Kong", "12 Hong Kong", "13 Tokyo", "14 Tokyo", "15 -",
    ]);
  });

  it("marks days with something on them and days that need attention", () => {
    expect(strip.filter((d) => d.busy).map((d) => d.day)).toEqual(["1", "2", "5", "13", "15"]);
    expect(strip.filter((d) => d.needsAttention).map((d) => d.day)).toEqual(["6", "10", "11", "12"]);
  });
});

describe("up next", () => {
  it("before the trip: the first things to happen, with how long until", () => {
    expect(upNext(view, now).map((e) => `${e.date} ${e.time} ${e.title} (${e.inHowLong})`)).toEqual([
      "Tue Dec 1 12:55am NH147 to Tokyo (in 5 days)",
      "Wed Dec 2 3:00pm Check in: Hotel Kikyo Asakusa (in 6 days)",
      "Wed Dec 2 6:30pm Head spa (in 6 days)",
    ]);
  });

  it("every entry names the item it opens", () => {
    const ids = new Set(view.items.map((i) => i.id));
    const entries = upNext(view, now, 10);
    expect(entries.length).toBeGreaterThan(3);
    for (const e of entries) expect(ids.has(e.itemId)).toBe(true);
    expect(entries[0].itemId).toBe(present(view.items.find((i) => i.flight?.flightNumber === "NH147")).id);
  });

  it("during the trip: what comes next from now", () => {
    const fri = DateTime.fromISO("2026-12-05T16:00", { zone: "Asia/Hong_Kong" }).toMillis();
    expect(upNext(view, fri).map((e) => `${e.time} ${e.title}`)).toEqual(["5:00pm Marlowe Tailor", "6:45pm Lucky Star Cards", "11:00am Check out: Kestrel Hotel"]);
  });

  it("after the trip: nothing", () => {
    expect(upNext(view, DateTime.fromISO("2027-01-01").toMillis())).toEqual([]);
  });
});

describe("the phone overview", () => {
  const todayKey = "2026-11-26";
  const overview = phoneOverview(grid, [], todayKey);
  const row = (key: string) => present(overview.rows.find((r) => r.key === key));

  it("has one row per day and shows the first 7 before the trip", () => {
    expect(overview.rows).toHaveLength(15);
    expect(overview).toMatchObject({ phase: "before", start: 0, visible: 7 });
    expect(overview.rows[0].date).toBe("Tue Dec 1");
  });

  it("reads Tokyo, Hong Kong and Shenzhen as runs of nights", () => {
    expect(overview.rows.map((r) => r.city)).toEqual([
      null, "Tokyo", "Tokyo", "Tokyo", "Hong Kong", "Shenzhen", "Shenzhen", "Shenzhen", "Shenzhen", "Hong Kong", "Hong Kong", "Hong Kong", "Tokyo", "Tokyo", null,
    ]);
    expect(row("2026-12-02").cityIndex).toBe(0);
    expect(row("2026-12-05").cityIndex).toBe(1);
    expect(row("2026-12-06").cityIndex).toBe(2);
  });

  it("puts the flight and its clock change on the travel days, with when it left on the day it lands", () => {
    expect(row("2026-12-01").line).toEqual({ kind: "travel", text: "NH147 departs 12:55am", clocks: null });
    expect(row("2026-12-02").line).toEqual({ kind: "travel", text: "NH147 Tue 12:55am to 5:25am", clocks: "+14h" });
    expect(row("2026-12-02").label).toBe("Wed Dec 2, sleeping in Tokyo until Sat Dec 5, NH147 departs Tuesday 12:55am, lands 5:25am, clocks forward 14 hours");
  });

  it("shows a flight that leaves and lands on one day once, with both times and its clocks, and counts nothing else", () => {
    expect(row("2026-12-05").line).toEqual({ kind: "travel", text: "CX562 8:50am to 1:25pm", clocks: "\u22121h" });
    expect(row("2026-12-05").more).toBe(0);
  });

  it("marks the missing transfer with a check line", () => {
    expect(row("2026-12-06").line).toEqual({ kind: "check", text: "No way to Shenzhen booked", clocks: null });
  });

  it("counts plans, and says Free day when there are none", () => {
    expect(row("2026-12-03").line).toEqual({ kind: "free", text: "Free day", clocks: null });
  });

  it("folds earlier days during the trip and marks today", () => {
    const at = DateTime.fromISO("2026-12-04T12:00", { zone: "Asia/Tokyo" }).toMillis();
    const g = present(buildTripGrid(view, at, sleepPlan(view)));
    const during = phoneOverview(g, [], "2026-12-04");
    expect(during).toMatchObject({ phase: "during", start: 3, visible: 7 });
    expect(during.rows[3].today).toBe(true);
    expect(during.rows[3].label).toContain("today");
  });

  it("folds the whole trip once it is over", () => {
    expect(phoneOverview(grid, [], "2027-01-01")).toMatchObject({ phase: "after", start: 0, visible: 0 });
  });

  it("puts another check on its day and shortens it to the first clause", () => {
    const stays = view.items.filter((i) => i.type === "stay").sort((x, y) => x.start.at.localeCompare(y.start.at));
    const [first, second] = [stays[0], stays[1]];
    const found = phoneChecks(view, [
      { anchor: "a1", kind: "overlapping_stays", sentence: "Two stays overlap", itemIds: [first.id, second.id] },
      { anchor: "a2", kind: "nowhere_to_sleep", sentence: "Nowhere booked for the night of Dec 3.", itemIds: [] },
      { anchor: "a3", kind: "city_change_no_transport", sentence: "Nothing booked.", itemIds: [first.id] },
    ]);
    expect(found).toEqual([{ anchor: "a1", sentence: "Two stays overlap", dayKey: localDateKey(second.start) }]);
    const o = phoneOverview(grid, [{ anchor: "a9", sentence: "Two stays overlap Dec 10 to 13: A and 'B'. Check it.", dayKey: "2026-12-07" }], todayKey);
    expect(o.rows.find((r) => r.key === "2026-12-07")).toMatchObject({ checkAnchor: "a9", line: { kind: "check", text: "Two stays overlap Dec 10 to 13" } });
    expect(firstClause("Two stays overlap")).toBe("Two stays overlap");
  });

  it("lists the checks drawn in the rows that start out shown", () => {
    const o = phoneOverview(grid, [], todayKey, { "gap:2026-12-06:Shenzhen": "anchor-1", "gap:2026-12-10:Hong Kong": "anchor-2" });
    expect([...drawnOnOverview(o)]).toEqual(["anchor-1"]);
  });

  it("never shows a hidden item's title, only a Busy plan, for someone it is hidden from", () => {
    const agg = buildFixtureTrip();
    const base = present(agg.items.find((i) => i.type === "plan"));
    agg.items.push({
      ...base, id: "item-secret", title: "Ring shopping", createdBy: USERS.jacob.id, visibility: "only_me", showAsBusy: true,
      start: fromLocal("2026-12-11T15:00", "Asia/Hong_Kong"), end: fromLocal("2026-12-11T16:00", "Asia/Hong_Kong"),
    });
    agg.items.push({
      ...base, id: "item-secret-2", title: "Surprise dinner", createdBy: USERS.jacob.id, visibility: "only_me", showAsBusy: false,
      start: fromLocal("2026-12-12T19:00", "Asia/Hong_Kong"), end: fromLocal("2026-12-12T21:00", "Asia/Hong_Kong"),
    });
    const g = present(buildTripGrid(projectTrip(agg, kenny), now, sleepPlan(projectTrip(agg, kenny))));
    const o = phoneOverview(g, [], todayKey);
    const text = JSON.stringify(o);
    expect(text).not.toContain("Ring");
    expect(text).not.toContain("Surprise");
    expect(o.rows.find((r) => r.key === "2026-12-11")?.line).toEqual({ kind: "plans", text: "1 plan", clocks: null });
    expect(o.rows.find((r) => r.key === "2026-12-12")?.line.kind).not.toBe("plans");
  });

  it("carries no codes, seats or prices", () => {
    const text = JSON.stringify(overview);
    expect(text).not.toMatch(/confirmation|seat|price|\$\d/i);
  });
});

describe("Sleeping in, with a Gmail stay in place of the Airbnb (the owner's shape)", () => {
  const gmailStay: CalendarEvent = { summary: "Stay at Two bedroom flat beside MTR (Hong Kong)", eventType: "fromGmail", start: { date: "2026-12-10" }, end: { date: "2026-12-14" } };
  const sleepWith = (event: CalendarEvent) => {
    const agg = buildFixtureTrip();
    const airbnb = present(agg.items.find((i) => i.title.startsWith("Cordis")));
    const { proposed } = mapCalendarEvent(event, { travelerIds: airbnb.travelerIds, homeZone: NY });
    const stay: Item = { ...airbnb, title: proposed.title, start: proposed.start, end: proposed.end, startIsEstimated: true, endIsEstimated: true, location: proposed.location, stay: proposed.stay, status: "confirmed" };
    agg.items = agg.items.filter((i) => !i.title.startsWith("Stay at Total")).map((i) => (i.id === airbnb.id ? stay : i));
    const built = present(buildTripGrid(projectTrip(agg, kenny), now, sleepPlan(projectTrip(agg, kenny))));
    return built.sleep.filter((s) => Number(built.days[s.from].day) >= 10).map((s) => [s.city, built.days[s.from].day, s.nights]);
  };

  it("reads Hong Kong 3 nights and Tokyo 2 nights once the Gmail end date is read as exclusive of check-out", () => {
    expect(sleepWith(gmailStay)).toEqual([
      ["Hong Kong", "10", 3],
      ["Tokyo", "13", 2],
    ]);
  });

  it("would read Hong Kong 4 nights and Tokyo 1 night with the end date taken as check-out, as before", () => {
    expect(sleepWith({ ...gmailStay, eventType: "default" })).toEqual([
      ["Hong Kong", "10", 4],
      ["Tokyo", "14", 1],
    ]);
  });
});

describe("stays whose place is an address only (WP-96)", () => {
  const ADDRESSES: Record<string, string> = {
    "Kestrel Hotel": "Kestrel Hotel, 42 Fife Street, Mong Kok, Kowloon, Hong Kong",
    "Cordis, 555 Shanghai Street": "Cordis Hong Kong, 555 Shanghai Street, Mong Kok, Kowloon, Hong Kong",
  };
  const withPlaces = (place: (item: Item) => Item["location"]) => {
    const agg = buildFixtureTrip();
    agg.items = agg.items.map((i) => (i.type === "stay" && ADDRESSES[i.title] ? { ...i, location: place(i) } : i));
    return agg;
  };
  const gridOf = (agg: ReturnType<typeof buildFixtureTrip>) => {
    const v = projectTrip(agg, kenny);
    return present(buildTripGrid(v, now, sleepPlan(v)));
  };
  const nightOf = (g: ReturnType<typeof gridOf>, key: string) => g.sleep.find((s) => s.from <= g.days.findIndex((d) => d.key === key) && g.days.findIndex((d) => d.key === key) < s.to);

  it("shows the December trip's address-only Hong Kong stays as Hong Kong on Dec 5 and Dec 10 to 13", () => {
    const g = gridOf(withPlaces((i) => ({ name: i.title, address: ADDRESSES[i.title] })));
    expect(g.sleep.map((s) => [s.city, g.days[s.from].day, s.nights, s.cityIndex])).toEqual(grid.sleep.map((s) => [s.city, grid.days[s.from].day, s.nights, s.cityIndex]));
    for (const key of ["2026-12-05", "2026-12-10", "2026-12-11", "2026-12-12"]) expect(nightOf(g, key)?.city).toBe("Hong Kong");
    expect(g.travel.flat().filter((t) => t.kind === "missing").map((t) => t.title)).toEqual(grid.travel.flat().filter((t) => t.kind === "missing").map((t) => t.title));
  });

  describe("a stay with no readable city still fills its nights", () => {
    const g = gridOf(withPlaces((i) => ({ name: i.title, address: i.title === "Kestrel Hotel" ? "42 Fife Street" : ADDRESSES[i.title] })));
    const kestrel = present(nightOf(g, "2026-12-05"));

    it("is labelled with the stay's name, has no city colour and points at the stay", () => {
      expect(kestrel).toMatchObject({ city: null, cityIndex: null, where: "Kestrel Hotel", nights: 1, stayId: "00000000-0000-4000-8400-000000000005" });
      expect(kestrel.label).toBe("Kestrel Hotel, Sat Dec 5 to Sun Dec 6, 1 night");
      expect(g.nights[g.days.findIndex((d) => d.key === "2026-12-05")]).toBeNull();
    });

    it("shows on the phone overview and the day strip", () => {
      const row = present(phoneOverview(g, [], "2026-12-01").rows.find((r) => r.key === "2026-12-05"));
      expect(row).toMatchObject({ night: "city", city: "Kestrel Hotel", cityIndex: null, sleeping: "Kestrel Hotel until Sun Dec 6" });
      expect(row.bar).toEqual([{ tone: 0, first: false, last: true }, { tone: NO_CITY_TONE, first: true, last: false }]);
      const next = present(phoneOverview(g, [], "2026-12-01").rows.find((r) => r.key === "2026-12-06"));
      expect(next.bar[0]).toEqual({ tone: NO_CITY_TONE, first: false, last: true });
      expect(dayStrip(g).find((d) => d.key === "2026-12-05")).toMatchObject({ city: "Kestrel Hotel", tone: NO_CITY_TONE });
    });

    it("joins a neighbouring run only when it is the same stay", () => {
      const agg = buildFixtureTrip();
      agg.items = agg.items.map((i) => (i.title === "Kestrel Hotel" || i.title === "Lychee Hotel Luohu" ? { ...i, location: { name: i.title, address: "42 Fife Street" } } : i));
      const next = gridOf(agg);
      expect(next.sleep.filter((s) => s.city === null).map((s) => [s.where, g.days[s.from].day, s.nights])).toEqual([["Kestrel Hotel", "5", 1], ["Lychee Hotel Luohu", "6", 4]]);
      expect(next.sleep.map((s) => s.where)).toEqual(["Tokyo", "Kestrel Hotel", "Lychee Hotel Luohu", "Hong Kong", "Tokyo"]);
    });
  });
});

describe("tones for the phone's city bars", () => {
  it("wrap the city palette and give a stay with no city the tone after it", () => {
    expect([0, 4, 5, 7].map((cityIndex) => toneOf({ cityIndex }))).toEqual([0, 4, 0, 2]);
    expect(toneOf({ cityIndex: null })).toBe(NO_CITY_TONE);
    expect(NO_CITY_TONE).toBe(CITY_TONES);
  });
});
