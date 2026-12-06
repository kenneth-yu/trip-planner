import { describe, expect, it } from "vitest";
import { buildFixtureTrip, TRIP_ID, USERS } from "@/fixtures/december-trip";
import { present } from "@/testing/present";
import { buildDays } from "../time/days";
import { DateTime } from "../time/luxon";
import type { Requester } from "../types";
import { projectTrip } from "../visibility/project";
import { ANYWHERE, canSeeIdea, cityDays, cutForDay, freeTime, groupIdeas, ideaCity, ideasForDay, ideaPlace, ideaSecondLine, isTravelDay, localTime, otherCity, sleepCity, tripCities, type Idea } from "./ideas";

const NY = "America/New_York";
const kenny: Requester = { kind: "member", userId: USERS.kenny.id, homeZone: NY };
const jacob: Requester = { kind: "member", userId: USERS.jacob.id, homeZone: NY };
const viewer: Requester = { kind: "member", userId: "user-mom", homeZone: NY };
const link: Requester = { kind: "link", homeZone: NY };

const idea = (title: string, overrides: Partial<Idea> = {}): Idea => ({
  id: `idea-${title}`,
  tripId: TRIP_ID,
  title,
  location: null,
  city: null,
  note: "",
  visibility: "everyone",
  visibleToUserIds: [],
  state: "open",
  onDate: null,
  startsAt: null,
  whenZone: null,
  createdBy: USERS.kenny.id,
  doneBy: null,
  doneAt: null,
  createdAt: "2026-11-28T00:00:00.000Z",
  updatedAt: "2026-11-28T00:00:00.000Z",
  ...overrides,
});

const view = projectTrip(buildFixtureTrip(), kenny);
const days = buildDays(view);
const day = (key: string) => present(days.find((d) => d.key === key), key);

describe("who can see an idea", () => {
  it("shows an everyone idea to every member and to no link visitor", () => {
    for (const who of [kenny, jacob, viewer]) expect(canSeeIdea(idea("Buy gold"), who)).toBe(true);
    expect(canSeeIdea(idea("Buy gold"), link)).toBe(false);
  });

  it("shows an only me idea to its creator alone", () => {
    const mine = idea("Surprise", { visibility: "only_me", createdBy: USERS.jacob.id });
    expect(canSeeIdea(mine, jacob)).toBe(true);
    expect(canSeeIdea(mine, kenny)).toBe(false);
    expect(canSeeIdea(mine, viewer)).toBe(false);
    expect(canSeeIdea(mine, link)).toBe(false);
  });

  it("shows a specific idea to its creator and the people on the list", () => {
    const some = idea("Dinner", { visibility: "specific", visibleToUserIds: [USERS.jacob.id], createdBy: USERS.kenny.id });
    expect(canSeeIdea(some, kenny)).toBe(true);
    expect(canSeeIdea(some, jacob)).toBe(true);
    expect(canSeeIdea(some, viewer)).toBe(false);
  });

  it("shows an only me idea with no creator to nobody, and a specific idea with no creator and an empty list to nobody", () => {
    for (const who of [kenny, jacob, viewer, link]) {
      expect(canSeeIdea(idea("Orphan", { visibility: "only_me", createdBy: null }), who)).toBe(false);
      expect(canSeeIdea(idea("Orphan", { visibility: "specific", visibleToUserIds: [], createdBy: null }), who)).toBe(false);
    }
  });

  it("still shows an everyone idea with no creator, because it was for everyone", () => {
    expect(canSeeIdea(idea("Shared", { createdBy: null }), jacob)).toBe(true);
  });
});

describe("which city an idea belongs to", () => {
  it("is the city it names, the city of its place, or the city a plain address resolves to, else none", () => {
    expect(ideaCity(idea("Buy gold", { city: "Shenzhen" }))).toBe("Shenzhen");
    expect(ideaCity(idea("Massage", { location: { name: "Tianyuan Foot Spa", city: "Shenzhen" } }))).toBe("Shenzhen");
    expect(ideaCity(idea("Ramen", { location: { name: "Ichiran", address: "Shibuya, Tokyo" } }))).toBe("Tokyo");
    expect(ideaCity(idea("Something"))).toBeNull();
  });
});

describe("the days an idea shows on", () => {
  it("shows as one line on each Shenzhen day, and on no Hong Kong or Tokyo day", () => {
    const gold = [idea("Buy gold", { city: "Shenzhen" })];
    for (const key of ["2026-12-07", "2026-12-08", "2026-12-09"]) expect(ideasForDay(day(key), gold).map((d) => d.line)).toEqual(["1 idea for Shenzhen"]);
    for (const key of ["2026-12-03", "2026-12-12", "2026-12-14"]) expect(ideasForDay(day(key), gold)).toEqual([]);
  });

  it("counts every open idea for the city, and leaves out done and dropped ones", () => {
    const list = [idea("Buy gold", { city: "Shenzhen" }), idea("Massage", { location: { name: "Tianyuan Foot Spa", city: "Shenzhen" } }), idea("Done", { city: "Shenzhen", state: "done" }), idea("Dropped", { city: "Shenzhen", state: "dropped" })];
    expect(ideasForDay(day("2026-12-08"), list).map((d) => d.line)).toEqual(["2 ideas for Shenzhen"]);
  });

  it("names the city you sleep in on a travel day, then the other city on its own line when it has ideas", () => {
    const travel = days.find((d) => d.place?.includes(" to "));
    const found = present(travel, "a travel day");
    const both = [idea("A", { city: sleepCity(found) ?? "" }), idea("B", { city: otherCity(found) ?? "" })];
    expect(ideasForDay(found, both).map((d) => d.city)).toEqual([sleepCity(found), otherCity(found)]);
    expect(ideasForDay(found, [idea("B", { city: otherCity(found) ?? "" })]).map((d) => d.city)).toEqual([otherCity(found)]);
  });
});

describe("an idea with a date and a time", () => {
  const massage = idea("Massage", { city: "Shenzhen", onDate: "2026-12-07", startsAt: "2026-12-07T06:00:00.000Z", whenZone: "Asia/Shanghai" });
  const gold = idea("Buy gold", { city: "Shenzhen" });
  const market = idea("Night market", { onDate: "2026-12-11" });

  it("keeps its local time in the city's zone, whatever the home zone", () => {
    expect(localTime(massage)).toBe("2:00pm");
    expect(localTime(gold)).toBeNull();
  });

  it("counts on its own date only, while an undated idea counts on every day in the city, the timed one listed first", () => {
    expect(ideasForDay(day("2026-12-07"), [gold, massage]).map((d) => [d.line, d.ideas.map((i) => i.title)])).toEqual([["2 ideas for Shenzhen", ["Massage", "Buy gold"]]]);
    expect(ideasForDay(day("2026-12-08"), [gold, massage]).map((d) => [d.line, d.ideas.map((i) => i.title)])).toEqual([["1 idea for Shenzhen", ["Buy gold"]]]);
  });

  it("with no city counts under the city the trip is in that day, and names its own city when that is a different one", () => {
    expect(ideasForDay(day("2026-12-11"), [market]).map((d) => d.line)).toEqual(["1 idea for Hong Kong"]);
    expect(ideasForDay(day("2026-12-12"), [market])).toEqual([]);
    expect(ideasForDay(day("2026-12-11"), [massage, idea("Dated elsewhere", { city: "Shenzhen", onDate: "2026-12-11" })]).map((d) => d.line)).toEqual(["1 idea for Shenzhen"]);
  });

  it("is listed on the Ideas page before undated ideas, by date, untimed before timed on the same date", () => {
    const later = idea("Later", { city: "Shenzhen", onDate: "2026-12-08" });
    const sameDayUntimed = idea("Same day untimed", { city: "Shenzhen", onDate: "2026-12-07" });
    const titles = groupIdeas(view, days, [gold, later, massage, sameDayUntimed])[0]?.ideas.map((i) => i.title);
    expect(titles).toEqual(["Same day untimed", "Massage", "Later", "Buy gold"]);
  });
});

describe("the Ideas page groups", () => {
  it("come in trip order with the city's dates, then cities off the route, then Anywhere", () => {
    const groups = groupIdeas(view, days, [idea("Macau casino", { city: "Macau" }), idea("Anything"), idea("Ramen", { city: "Tokyo" }), idea("Gold", { city: "Shenzhen" })]);
    expect(groups.map((g) => g.title)).toEqual(["Tokyo, Dec 1 to 15", "Shenzhen, Dec 6 to 10", "Macau", ANYWHERE]);
    expect(groups.at(-1)?.city).toBeNull();
  });

  it("has no group for a city with no ideas, and none at all without ideas", () => {
    expect(groupIdeas(view, days, [])).toEqual([]);
    expect(groupIdeas(view, days, [idea("Gold", { city: "Shenzhen" })]).map((g) => g.title)).toEqual(["Shenzhen, Dec 6 to 10"]);
  });
});

describe("free time on a city's days", () => {
  it("offers whole free days first as from 9:00am, on that city's days only, earliest first, at most four", () => {
    const found = freeTime(view, days, "Shenzhen");
    expect(found.length).toBeLessThanOrEqual(4);
    expect(found.length).toBeGreaterThan(0);
    expect(found.every((f) => f.dayKey >= "2026-12-06" && f.dayKey <= "2026-12-10")).toBe(true);
    expect([...found].sort((a, b) => a.startLocal.localeCompare(b.startLocal))).toEqual(found);
    expect(found.find((f) => f.dayKey === "2026-12-08")).toMatchObject({ startLocal: "2026-12-08T09:00", endLocal: null, span: "From 9:00am, free all day" });
  });

  it("never offers a time inside a plan, a flight or a busy block, and needs two hours", () => {
    const agg = buildFixtureTrip();
    const base = present(agg.items.find((i) => i.type === "plan"));
    agg.items.push({
      ...base,
      id: "shenzhen-plan",
      title: "Factory visit",
      start: { at: DateTime.fromISO("2026-12-08T11:00", { zone: "Asia/Shanghai" }).toUTC().toISO(), zone: "Asia/Shanghai" },
      end: { at: DateTime.fromISO("2026-12-08T17:30", { zone: "Asia/Shanghai" }).toUTC().toISO(), zone: "Asia/Shanghai" },
      location: { name: "Factory", city: "Shenzhen" },
      deadlines: [],
    });
    const busyView = projectTrip(agg, kenny);
    const found = freeTime(busyView, buildDays(busyView), "Shenzhen").filter((f) => f.dayKey === "2026-12-08");
    expect(found.map((f) => [f.startLocal, f.endLocal])).toEqual([
      ["2026-12-08T09:00", "2026-12-08T11:00"],
      ["2026-12-08T17:30", "2026-12-08T21:00"],
    ]);
    expect(found.map((f) => f.span)).toEqual(["9:00am to 11:00am", "5:30pm to 9:00pm"]);
  });

  it("offers nothing for a city that is not on the trip's days", () => {
    expect(freeTime(view, days, "Macau")).toEqual([]);
  });
});

describe("the ideas listed under a day", () => {
  const travel = present(days.find((d) => d.place?.includes(" to ")), "a travel day");

  it("lists a Tokyo idea under each Tokyo day and an idea with no city under none", () => {
    const tokyo = [idea("Tsukiji breakfast", { city: "Tokyo" }), idea("Try the beer")];
    const tokyoDays = days.filter((d) => sleepCity(d) === "Tokyo" && !d.place?.includes(" to "));
    expect(tokyoDays.length).toBeGreaterThan(1);
    for (const d of tokyoDays) expect(ideasForDay(d, tokyo).map((g) => [g.city, g.ideas.map((i) => i.title)])).toEqual([["Tokyo", ["Tsukiji breakfast"]]]);
  });

  it("shows ideas for both cities on a travel day, the city slept in first", () => {
    const both = [idea("A", { city: otherCity(travel) ?? "" }), idea("B", { city: sleepCity(travel) ?? "" })];
    expect(cutForDay(ideasForDay(travel, both)).map((g) => [g.city, g.shown.map((i) => i.title)])).toEqual([
      [sleepCity(travel), ["B"]],
      [otherCity(travel), ["A"]],
    ]);
  });

  it("shows an idea pinned to this date under its own city even on a day in another city", () => {
    const pinned = idea("Dated elsewhere", { city: "Shenzhen", onDate: "2026-12-11" });
    expect(ideasForDay(day("2026-12-11"), [pinned]).map((g) => g.city)).toEqual(["Shenzhen"]);
  });

  it("lists pinned and timed ideas before the rest, and none that are done or hidden by the caller", () => {
    const timed = idea("Massage", { city: "Shenzhen", onDate: "2026-12-07", startsAt: "2026-12-07T06:00:00.000Z", whenZone: "Asia/Shanghai" });
    const dated = idea("Dated", { city: "Shenzhen", onDate: "2026-12-07" });
    const plain = idea("Plain", { city: "Shenzhen" });
    const finished = idea("Finished", { city: "Shenzhen", state: "done" });
    expect(ideasForDay(day("2026-12-07"), [plain, finished, dated, timed])[0]?.ideas.map((i) => i.title)).toEqual(["Massage", "Dated", "Plain"]);
  });

  it("cuts to three per city and keeps the full count for the See all line", () => {
    const many = ["A", "B", "C", "D", "E"].map((title) => idea(title, { city: "Shenzhen" }));
    const [group] = cutForDay(ideasForDay(day("2026-12-08"), many));
    expect(group?.shown.map((i) => i.title)).toEqual(["A", "B", "C"]);
    expect(group?.total).toBe(5);
    expect(cutForDay(ideasForDay(day("2026-12-08"), many.slice(0, 3)))[0]).toMatchObject({ total: 3 });
  });

  it("finds the days in a city, a travel day counting for both of its cities", () => {
    expect(cityDays(days, "Shenzhen").map((d) => d.key)).toContain("2026-12-08");
    expect(cityDays(days, otherCity(travel) ?? "").map((d) => d.key)).toContain(travel.key);
    expect(cityDays(days, "Macau")).toEqual([]);
  });

  it("finds only the days from a given date on, so a past day is never offered", () => {
    expect(cityDays(days, "Shenzhen", "2026-12-08").map((d) => d.key)).not.toContain("2026-12-07");
    expect(cityDays(days, "Shenzhen", "2026-12-08").map((d) => d.key)).toContain("2026-12-08");
  });

  it("knows a travel day by its route", () => {
    expect(isTravelDay(travel)).toBe(true);
    expect(isTravelDay(day("2026-12-08"))).toBe(false);
  });

  it("offers one day's free times alone, not the first four of the whole city", () => {
    expect(freeTime(view, days, "Shenzhen", "2026-12-09").map((f) => f.dayKey)).toEqual(["2026-12-09"]);
    expect(freeTime(view, days, "Shenzhen", "2026-12-08")[0]).toMatchObject({ span: "From 9:00am, free all day" });
  });

  it("writes the second line from the place, the local time and the first line of the note, cut at 60 characters", () => {
    const long = "x".repeat(80);
    const timed = idea("Massage", { location: { name: "Tianyuan Foot Spa" }, note: `${long}\nsecond`, onDate: "2026-12-07", startsAt: "2026-12-07T06:00:00.000Z", whenZone: "Asia/Shanghai" });
    expect(ideaSecondLine(timed)).toBe(`Tianyuan Foot Spa · 2:00pm · ${"x".repeat(59)}…`);
    expect(ideaSecondLine(idea("Plain", { note: "Ask for Ms Lin" }))).toBe("Ask for Ms Lin");
    expect(ideaSecondLine(idea("Bare"))).toBeNull();
  });
});

describe("the city an idea's place belongs to", () => {
  const cities = tripCities(view, days);

  it("knows every city the trip sleeps in or travels from", () => {
    expect(cities).toEqual(expect.arrayContaining(["Tokyo", "Hong Kong", "Shenzhen"]));
  });

  it("matches a city the trip visits whatever the case, using the trip's spelling and no separate place", () => {
    expect(ideaPlace("hong kong", cities)).toEqual({ city: "Hong Kong", location: null });
    expect(ideaPlace("  TOKYO ", cities)).toEqual({ city: "Tokyo", location: null });
  });

  it("finds the city in an address, and keeps the address as the place", () => {
    expect(ideaPlace("Tianyuan Foot Spa, Luohu, Shenzhen", cities)).toEqual({ city: "Shenzhen", location: { name: "Tianyuan Foot Spa, Luohu, Shenzhen", city: "Shenzhen" } });
  });

  it("leaves a country in Anywhere", () => {
    expect(ideaPlace("Japan", cities)).toEqual({ city: null, location: { name: "Japan" } });
  });

  it("files a city-state's region name under its city, keeping the text as the place (WP-96)", () => {
    expect(ideaPlace("Hong Kong SAR", cities)).toEqual({ city: "Hong Kong", location: { name: "Hong Kong SAR", city: "Hong Kong" } });
  });

  it("has no place for nothing typed", () => {
    expect(ideaPlace(undefined, cities)).toEqual({ city: null, location: null });
    expect(ideaPlace("  ", cities)).toEqual({ city: null, location: null });
  });
});
