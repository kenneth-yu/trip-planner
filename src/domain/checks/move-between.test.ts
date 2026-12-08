import { describe, expect, it } from "vitest";
import { buildFixtureTrip, byFlight, fixtureItem, fixtureUuid, FIXTURE_TODAY_MS, TRAVELERS, TRIP_ID, USERS } from "@/fixtures/december-trip";
import { present } from "@/testing/present";
import { fromLocal } from "../time/format";
import { projectTrip } from "../visibility/project";
import type { Item, Requester, TripAggregate } from "../types";
import { personalView } from "../people/personal";
import { allFindings, findingKey, runChecks } from "./checks";

const NY = "America/New_York";
const SHENZHEN = "Asia/Shanghai";
const as = (user: keyof typeof USERS): Requester => ({ kind: "member", userId: USERS[user].id, homeZone: NY });
const LWIN_TRAVELER = fixtureUuid(2, 31);
const SHENZHEN_TO_HONG_KONG = "Nothing booked to get from Shenzhen to Hong Kong on Dec 10.";
const TOKYO_TO_HONG_KONG = "Nothing booked to get from Tokyo to Hong Kong on Dec 5.";

const idAt = (t: Item["start"]) => fixtureUuid(4, Date.parse(t.at) / 60_000);

function train(from: string, to: string, leaves: string, arrives: string, zone = SHENZHEN, change: Partial<Item> = {}): Item {
  const base = fixtureItem(buildFixtureTrip(), byFlight("CX562"));
  const start = change.start ?? fromLocal(leaves, zone);
  return {
    ...base,
    id: idAt(start),
    type: "transfer",
    title: `Train to ${to}`,
    flight: undefined,
    location: null,
    start: fromLocal(leaves, zone),
    end: fromLocal(arrives, zone),
    transfer: { mode: "train", fromPlace: { name: `${from} station`, city: from }, toPlace: { name: `${to} station`, city: to } },
    private: [],
    deadlines: [],
    ...change,
  };
}

const flight = (from: string, to: string, number: string, leaves: Item["start"], lands: Item["end"]): Item => {
  const base = fixtureItem(buildFixtureTrip(), byFlight("CX562"));
  return { ...base, id: idAt(leaves), title: `Flight ${number}`, flight: { ...present(base.flight), flightNumber: number, fromAirport: from, toAirport: to }, start: leaves, end: lands, private: [], deadlines: [] };
};

const withItems = (agg: TripAggregate, ...items: Item[]): TripAggregate => ({ ...agg, items: [...agg.items, ...items] });

function withLwin(): TripAggregate {
  const agg = buildFixtureTrip();
  agg.memberships.push({ tripId: TRIP_ID, userId: USERS.lwin.id, role: "editor" });
  agg.travelers.push({ id: LWIN_TRAVELER, tripId: TRIP_ID, name: USERS.lwin.name, userId: USERS.lwin.id });
  return agg;
}

const findings = (agg: TripAggregate, user: keyof typeof USERS) => allFindings(personalView(projectTrip(agg, as(user))).mine, { nowMs: FIXTURE_TODAY_MS });
const cityChanges = (agg: TripAggregate, user: keyof typeof USERS = "kenny") =>
  findings(agg, user)
    .filter((f) => f.kind === "city_change_no_transport")
    .map((f) => f.sentence);
const sentences = (agg: TripAggregate, user: keyof typeof USERS) => findings(agg, user).map((f) => f.sentence);

const dayTripTo = (city: string) => [train("Shenzhen", city, "2026-12-08T09:00", "2026-12-08T10:00"), train(city, "Shenzhen", "2026-12-08T18:00", "2026-12-08T19:00")];
const directTrain = () => train("Shenzhen", "Hong Kong", "2026-12-10T12:30", "2026-12-10T13:30");

describe("one rule for a move between two stays (WP-116)", () => {
  it("a day trip out and back during the Shenzhen stay leaves the change to Hong Kong showing", () => {
    expect(cityChanges(buildFixtureTrip())).toContain(SHENZHEN_TO_HONG_KONG);
    expect(cityChanges(withItems(buildFixtureTrip(), ...dayTripTo("Guangzhou")))).toContain(SHENZHEN_TO_HONG_KONG);
  });

  it("a day trip to Hong Kong and back during the Shenzhen stay is not the move to the Hong Kong stay", () => {
    expect(cityChanges(withItems(buildFixtureTrip(), ...dayTripTo("Hong Kong")))).toContain(SHENZHEN_TO_HONG_KONG);
  });

  it("a direct train from Shenzhen to Hong Kong covers the change, with or without a day trip before it", () => {
    expect(cityChanges(withItems(buildFixtureTrip(), directTrain()))).not.toContain(SHENZHEN_TO_HONG_KONG);
    expect(cityChanges(withItems(buildFixtureTrip(), ...dayTripTo("Guangzhou"), directTrain()))).not.toContain(SHENZHEN_TO_HONG_KONG);
    expect(cityChanges(withItems(buildFixtureTrip(), ...dayTripTo("Hong Kong"), directTrain()))).not.toContain(SHENZHEN_TO_HONG_KONG);
  });

  it("a train that leaves before check-out, or lands after check-in time, still covers the change", () => {
    const early = train("Shenzhen", "Hong Kong", "2026-12-10T08:00", "2026-12-10T09:00");
    const late = train("Shenzhen", "Hong Kong", "2026-12-10T20:00", "2026-12-10T21:00");
    for (const move of [early, late]) expect(cityChanges(withItems(buildFixtureTrip(), move))).not.toContain(SHENZHEN_TO_HONG_KONG);
  });

  it("a journey in two legs covers the change: Tokyo to Taipei, then Taipei to Hong Kong", () => {
    const agg = buildFixtureTrip();
    agg.items = agg.items.filter((i) => i.flight?.flightNumber !== "CX562");
    expect(cityChanges(agg)).toContain(TOKYO_TO_HONG_KONG);
    const legs = [
      flight("NRT", "TPE", "CI107", fromLocal("2026-12-05T08:50", "Asia/Tokyo"), fromLocal("2026-12-05T11:30", "Asia/Taipei")),
      flight("TPE", "HKG", "CI915", fromLocal("2026-12-05T13:00", "Asia/Taipei"), fromLocal("2026-12-05T14:50", "Asia/Hong_Kong")),
    ];
    expect(cityChanges(withItems(agg, ...legs))).not.toContain(TOKYO_TO_HONG_KONG);
  });

  it("a move that leaves from somewhere else, or goes somewhere else, does not cover the change; one from somewhere else names the leg to it (WP-125)", () => {
    expect(cityChanges(withItems(buildFixtureTrip(), train("Guangzhou", "Hong Kong", "2026-12-10T12:30", "2026-12-10T13:30")))).toContain("Nothing booked to get from Shenzhen to Guangzhou on Dec 10.");
    expect(cityChanges(withItems(buildFixtureTrip(), train("Shenzhen", "Guangzhou", "2026-12-10T12:30", "2026-12-10T13:30")))).toContain(SHENZHEN_TO_HONG_KONG);
  });

  it("a train booked only for others covers the change, as in WP-101, and a day trip of theirs does not", () => {
    const forKenny = { travelerIds: [TRAVELERS.kenny], booked: true, status: "confirmed" as const };
    const theirs = train("Shenzhen", "Hong Kong", "2026-12-10T12:30", "2026-12-10T13:30", SHENZHEN, forKenny);
    const theirDayTrip = [train("Shenzhen", "Hong Kong", "2026-12-08T09:00", "2026-12-08T10:00", SHENZHEN, forKenny), train("Hong Kong", "Shenzhen", "2026-12-08T18:00", "2026-12-08T19:00", SHENZHEN, forKenny)];
    expect(cityChanges(withLwin(), "lwin")).toContain(SHENZHEN_TO_HONG_KONG);
    expect(cityChanges(withItems(withLwin(), theirs), "lwin")).not.toContain(SHENZHEN_TO_HONG_KONG);
    expect(cityChanges(withItems(withLwin(), ...theirDayTrip), "lwin")).toContain(SHENZHEN_TO_HONG_KONG);
  });

  it("a train hidden from the viewer gives the same findings as no train", () => {
    const hidden = { ...directTrain(), visibility: "specific" as const, visibleToUserIds: [USERS.kenny.id] };
    expect(sentences(withItems(buildFixtureTrip(), hidden), "jacob")).toEqual(sentences(buildFixtureTrip(), "jacob"));
    expect(cityChanges(withItems(buildFixtureTrip(), hidden), "jacob")).toContain(SHENZHEN_TO_HONG_KONG);
  });
});

describe("the move must bring you into the next stay's city for that stay (WP-116, round 2)", () => {
  const HONG_KONG = "Asia/Hong_Kong";
  const dayTripFromHongKong = (change: Partial<Item> = {}) => [
    train("Hong Kong", "Shenzhen", "2026-12-11T09:00", "2026-12-11T10:00", HONG_KONG, change),
    train("Shenzhen", "Hong Kong", "2026-12-11T18:00", "2026-12-11T19:00", SHENZHEN, change),
  ];

  it("a day trip from Hong Kong to Shenzhen and back on Dec 11, with nothing booked on Dec 10, leaves the Dec 10 change showing", () => {
    expect(cityChanges(withItems(buildFixtureTrip(), ...dayTripFromHongKong()))).toContain(SHENZHEN_TO_HONG_KONG);
  });

  it("the same day trip booked only for Kenny leaves Lwin's Dec 10 change showing", () => {
    const forKenny = { travelerIds: [TRAVELERS.kenny], booked: true, status: "confirmed" as const };
    expect(cityChanges(withItems(withLwin(), ...dayTripFromHongKong(forKenny)), "lwin")).toContain(SHENZHEN_TO_HONG_KONG);
  });

  it("a train to Hong Kong on Dec 10 still covers the change when a one-way train back to Shenzhen follows on Dec 12", () => {
    const back = train("Hong Kong", "Shenzhen", "2026-12-12T10:00", "2026-12-12T11:00", HONG_KONG);
    expect(cityChanges(withItems(buildFixtureTrip(), directTrain(), back))).not.toContain(SHENZHEN_TO_HONG_KONG);
  });

  it("a train to Hong Kong on Dec 10 still covers the change with a day trip from Hong Kong on Dec 11 after it", () => {
    expect(cityChanges(withItems(buildFixtureTrip(), directTrain(), ...dayTripFromHongKong()))).not.toContain(SHENZHEN_TO_HONG_KONG);
  });
});

describe("moves booked for others count only as one direct move (WP-101, WP-116 round 2)", () => {
  const confirmedFor = (traveler: string) => ({ travelerIds: [traveler], booked: true, status: "confirmed" as const });

  it("Kenny's train to Guangzhou and Jacob's train from Guangzhou to Hong Kong do not cover Lwin's change", () => {
    const legs = [
      train("Shenzhen", "Guangzhou", "2026-12-10T12:00", "2026-12-10T12:45", SHENZHEN, confirmedFor(TRAVELERS.kenny)),
      train("Guangzhou", "Hong Kong", "2026-12-10T13:30", "2026-12-10T15:30", SHENZHEN, confirmedFor(TRAVELERS.jacob)),
    ];
    expect(cityChanges(withItems(withLwin(), ...legs), "lwin")).toContain(SHENZHEN_TO_HONG_KONG);
  });

  it("two legs for the same other traveller are not chained either", () => {
    const legs = [
      train("Shenzhen", "Guangzhou", "2026-12-10T12:00", "2026-12-10T12:45", SHENZHEN, confirmedFor(TRAVELERS.kenny)),
      train("Guangzhou", "Hong Kong", "2026-12-10T13:30", "2026-12-10T15:30", SHENZHEN, confirmedFor(TRAVELERS.kenny)),
    ];
    expect(cityChanges(withItems(withLwin(), ...legs), "lwin")).toContain(SHENZHEN_TO_HONG_KONG);
  });

  it("the same two legs on your own trip are one journey and cover the change", () => {
    const legs = [train("Shenzhen", "Guangzhou", "2026-12-10T12:00", "2026-12-10T12:45"), train("Guangzhou", "Hong Kong", "2026-12-10T13:30", "2026-12-10T15:30")];
    expect(cityChanges(withItems(buildFixtureTrip(), ...legs))).not.toContain(SHENZHEN_TO_HONG_KONG);
  });
});

describe("a transfer's own place text is read before giving up (WP-116 round 2)", () => {
  const HONG_KONG = "Asia/Hong_Kong";
  const onDec10 = (from: string, to: string) => train(from, to, "2026-12-10T12:30", "2026-12-10T13:30");

  it("a ferry from Shekou Cruise Center, Shenzhen to the Hong Kong-Macau Ferry Terminal reads as Shenzhen to Hong Kong", () => {
    const ferry = onDec10("Shekou Cruise Center, Shenzhen", "Hong Kong-Macau Ferry Terminal, Sheung Wan, Hong Kong");
    expect(cityChanges(withItems(buildFixtureTrip(), ferry))).not.toContain(SHENZHEN_TO_HONG_KONG);
  });

  it("your own train on the moving day with an end that can't be read keeps covering the change, as on main", () => {
    for (const [from, to] of [["Lo Wu", "Hong Kong"], ["Luohu", "Hong Kong"], ["Shenzhen", "Kowloon"], ["Lo Wu", "Kowloon"]]) {
      expect(cityChanges(withItems(buildFixtureTrip(), onDec10(from, to))), `${from} to ${to}`).not.toContain(SHENZHEN_TO_HONG_KONG);
    }
  });

  it("a ferry with no from or to place, only the terminal as its location, keeps covering the change", () => {
    const ferry = { ...onDec10("Shenzhen", "Hong Kong"), transfer: { mode: "ferry" as const }, location: { name: "Hong Kong-Macau Ferry Terminal", city: "Hong Kong" } };
    expect(cityChanges(withItems(buildFixtureTrip(), ferry))).not.toContain(SHENZHEN_TO_HONG_KONG);
  });

  it("an unreadable train on another day, or one whose readable end is the wrong city, does not cover the change", () => {
    expect(cityChanges(withItems(buildFixtureTrip(), train("Lo Wu", "Kowloon", "2026-12-08T09:00", "2026-12-08T10:00")))).toContain(SHENZHEN_TO_HONG_KONG);
    expect(cityChanges(withItems(buildFixtureTrip(), onDec10("Lo Wu", "Guangzhou")))).toContain(SHENZHEN_TO_HONG_KONG);
    expect(cityChanges(withItems(buildFixtureTrip(), onDec10("Guangzhou", "Kowloon")))).toContain(SHENZHEN_TO_HONG_KONG);
  });

  it("a move for others with an end that can't be read does not cover Lwin's change", () => {
    const theirs = { ...onDec10("Lo Wu", "Hong Kong"), travelerIds: [TRAVELERS.kenny], booked: true, status: "confirmed" as const };
    expect(cityChanges(withItems(withLwin(), theirs), "lwin")).toContain(SHENZHEN_TO_HONG_KONG);
  });

  it("a train from Hong Kong to Shenzhen Futian inside the Dec 6 gap covers the Dec 6 change and leaves no gap, as on main", () => {
    const futian = train("Hong Kong", "Shenzhen Futian", "2026-12-06T12:00", "2026-12-06T12:45", HONG_KONG);
    const shown = sentences(withItems(buildFixtureTrip(), futian), "kenny");
    expect(shown).not.toContain("Nothing booked to get from Hong Kong to Shenzhen on Dec 6.");
    expect(shown.some((s) => s.includes("no room on Sun Dec 6"))).toBe(false);
  });
});

describe("a move to somewhere unreadable leaves you where you were (WP-116 round 3)", () => {
  const TOKYO = "Asia/Tokyo";
  const HONG_KONG = "Asia/Hong_Kong";
  const HONG_KONG_TO_TOKYO = "Nothing booked to get from Hong Kong to Tokyo on Dec 13.";
  const taxi = (from: string, to: string, leaves: string, arrives: string, zone: string) => ({ ...train(from, to, leaves, arrives, zone), title: `Taxi to ${to}`, transfer: { mode: "car" as const, fromPlace: { city: from }, toPlace: { city: to } } });

  it("a taxi from Tokyo to Asakusa and back on Dec 3 does not hide the booked Dec 5 flight to Hong Kong", () => {
    const trip = [taxi("Tokyo", "Asakusa", "2026-12-03T10:00", "2026-12-03T10:30", TOKYO), taxi("Asakusa", "Tokyo", "2026-12-03T18:00", "2026-12-03T18:30", TOKYO)];
    expect(cityChanges(withItems(buildFixtureTrip(), ...trip))).not.toContain(TOKYO_TO_HONG_KONG);
  });

  it("a taxi from Hong Kong to Kowloon and back on Dec 11 does not hide the booked Dec 13 flight to Tokyo", () => {
    const trip = [taxi("Hong Kong", "Kowloon", "2026-12-11T10:00", "2026-12-11T10:30", HONG_KONG), taxi("Kowloon", "Hong Kong", "2026-12-11T18:00", "2026-12-11T18:30", HONG_KONG)];
    expect(cityChanges(withItems(buildFixtureTrip(), ...trip))).not.toContain(HONG_KONG_TO_TOKYO);
  });

  it("a one-way taxi from Hong Kong to Kowloon on Dec 12 does not hide the booked Dec 13 flight to Tokyo", () => {
    expect(cityChanges(withItems(buildFixtureTrip(), taxi("Hong Kong", "Kowloon", "2026-12-12T10:00", "2026-12-12T10:30", HONG_KONG)))).not.toContain(HONG_KONG_TO_TOKYO);
  });

  it("flights out to and back from an airport code we don't know do not hide the booked Dec 13 flight to Tokyo", () => {
    const out = flight("HKG", "QQA", "ZZ1", fromLocal("2026-12-11T09:00", HONG_KONG), fromLocal("2026-12-11T10:00", HONG_KONG));
    const back = flight("QQA", "HKG", "ZZ2", fromLocal("2026-12-11T18:00", HONG_KONG), fromLocal("2026-12-11T19:00", HONG_KONG));
    expect(cityChanges(withItems(buildFixtureTrip(), out, back))).not.toContain(HONG_KONG_TO_TOKYO);
  });
});

describe("following stops at a move out of the next stay's city from its check-in time (WP-116 round 3)", () => {
  it("a train out of Hong Kong leaving exactly at the 2:00pm Cordis check-in means you were already there, so a later train in does not cover Dec 10", () => {
    const out = train("Hong Kong", "Shenzhen", "2026-12-10T14:00", "2026-12-10T14:45", "Asia/Hong_Kong");
    const back = train("Shenzhen", "Hong Kong", "2026-12-10T18:00", "2026-12-10T18:45");
    expect(cityChanges(withItems(buildFixtureTrip(), out, back))).toContain(SHENZHEN_TO_HONG_KONG);
  });
});

describe("an unreadable arrival from the next stay's city, off the moving day, leaves you anywhere (WP-116 round 4)", () => {
  const HONG_KONG = "Asia/Hong_Kong";
  const dayTripBackToLoWu = () => [train("Shenzhen", "Hong Kong", "2026-12-08T09:00", "2026-12-08T10:00"), train("Hong Kong", "Lo Wu", "2026-12-08T18:00", "2026-12-08T19:00", HONG_KONG)];

  it("a train to Hong Kong on Dec 8 and back to Lo Wu that evening, with nothing on Dec 10, leaves the Dec 10 change showing", () => {
    expect(cityChanges(withItems(buildFixtureTrip(), ...dayTripBackToLoWu()))).toContain(SHENZHEN_TO_HONG_KONG);
  });

  it("the same day trip followed by the Dec 10 train to Hong Kong is covered: a move out of Shenzhen puts you back on the way", () => {
    expect(cityChanges(withItems(buildFixtureTrip(), ...dayTripBackToLoWu(), directTrain()))).not.toContain(SHENZHEN_TO_HONG_KONG);
  });

  it("on the moving day, a train to Hong Kong and then a taxi to Kowloon before check-in is still covered", () => {
    const early = train("Shenzhen", "Hong Kong", "2026-12-10T09:00", "2026-12-10T10:00");
    const taxi = { ...train("Hong Kong", "Kowloon", "2026-12-10T11:00", "2026-12-10T11:30", HONG_KONG), title: "Taxi to Kowloon" };
    expect(cityChanges(withItems(buildFixtureTrip(), early, taxi))).not.toContain(SHENZHEN_TO_HONG_KONG);
  });
});

describe("the line names the leg that is really open (WP-120)", () => {
  const HONG_KONG = "Asia/Hong_Kong";
  const HONG_KONG_TO_SHENZHEN = "Nothing booked to get from Hong Kong to Shenzhen on Dec 6.";
  const WAY_BACK = "Nothing booked to get from Shenzhen to Hong Kong on Dec 13.";
  const oneWay = () => train("Hong Kong", "Shenzhen", "2026-12-12T10:00", "2026-12-12T11:00", HONG_KONG);
  const dec6Train = () => train("Hong Kong", "Shenzhen", "2026-12-06T12:00", "2026-12-06T12:45", HONG_KONG);
  const onDec13 = (agg: TripAggregate, user: keyof typeof USERS = "kenny") => findings(agg, user).filter((f) => f.kind === "city_change_no_transport" && f.sentence.endsWith("on Dec 13."));

  it("a one-way train from Hong Kong to Shenzhen on Dec 12 names the way back, not the booked Dec 13 flight to Tokyo", () => {
    const agg = withItems(buildFixtureTrip(), oneWay());
    expect(cityChanges(agg)).toEqual([HONG_KONG_TO_SHENZHEN, SHENZHEN_TO_HONG_KONG, WAY_BACK]);
    expect(cityChanges(agg).some((s) => s.includes("Tokyo"))).toBe(false);
    const [line] = onDec13(agg);
    expect(line.question).toBe("How are you getting to Hong Kong?");
    expect(JSON.stringify(line.actions)).not.toContain("Tokyo");
  });

  it("with two gaps, one booked and one open, only the open one is named", () => {
    expect(cityChanges(withItems(buildFixtureTrip(), directTrain()))).toEqual([HONG_KONG_TO_SHENZHEN]);
    expect(cityChanges(withItems(buildFixtureTrip(), directTrain(), oneWay()))).toEqual([HONG_KONG_TO_SHENZHEN, WAY_BACK]);
  });

  it("a round trip with every leg booked has no line, with or without a booked day trip to Shenzhen and back on Dec 12", () => {
    const back = train("Shenzhen", "Hong Kong", "2026-12-12T18:00", "2026-12-12T19:00");
    expect(cityChanges(withItems(buildFixtureTrip(), dec6Train(), directTrain()))).toEqual([]);
    expect(cityChanges(withItems(buildFixtureTrip(), dec6Train(), directTrain(), oneWay(), back))).toEqual([]);
  });

  it("a one-way train hidden from the viewer is the same as no train, and Shenzhen is not named on Dec 13", () => {
    const hidden = { ...oneWay(), visibility: "specific" as const, visibleToUserIds: [USERS.kenny.id] };
    expect(sentences(withItems(buildFixtureTrip(), hidden), "jacob")).toEqual(sentences(buildFixtureTrip(), "jacob"));
    expect(onDec13(withItems(buildFixtureTrip(), hidden), "jacob")).toEqual([]);
    expect(cityChanges(withItems(buildFixtureTrip(), hidden), "kenny")).toContain(WAY_BACK);
  });

  it("an overnight onward flight dates the way back and its fixes by the flight's departure, not the next check-in", () => {
    const agg = buildFixtureTrip();
    agg.items = agg.items.map((i) => (i.flight?.flightNumber === "CX573" ? { ...i, start: fromLocal("2026-12-12T22:00", HONG_KONG), end: fromLocal("2026-12-13T03:00", "Asia/Tokyo") } : i));
    const withOneWay = withItems(agg, oneWay());
    expect(cityChanges(withOneWay)).toContain("Nothing booked to get from Shenzhen to Hong Kong on Dec 12.");
    const line = present(findings(withOneWay, "kenny").find((f) => f.sentence.startsWith("Nothing booked to get from Shenzhen to Hong Kong on Dec 12")));
    expect(line.leg).toEqual({ to: "Hong Kong", dayKey: "2026-12-12", change: [...line.itemIds, oneWay().id].join(" ") });
    expect(JSON.stringify(line.actions)).toContain("2026-12-12");
    expect(JSON.stringify(line.actions)).not.toContain("2026-12-13");
  });

  it("your own way back to somewhere unreadable on the day of the onward flight may be the move, so no line shows; the evening before it does not", () => {
    const toLoWu = (leaves: string, arrives: string) => ({ ...train("Shenzhen", "Lo Wu", leaves, arrives), title: "Train to Lo Wu" });
    expect(onDec13(withItems(buildFixtureTrip(), oneWay(), toLoWu("2026-12-13T07:00", "2026-12-13T07:30")))).toEqual([]);
    expect(cityChanges(withItems(buildFixtureTrip(), oneWay(), toLoWu("2026-12-13T07:00", "2026-12-13T07:30"))).some((s) => s.includes("Tokyo"))).toBe(false);
    expect(cityChanges(withItems(buildFixtureTrip(), oneWay(), toLoWu("2026-12-12T20:00", "2026-12-12T20:30")))).toContain(WAY_BACK);
  });

  it("an unreadable move into Hong Kong before the one-way train that morning is not the way back", () => {
    const early = train("Hong Kong", "Shenzhen", "2026-12-13T07:00", "2026-12-13T08:00", HONG_KONG);
    const taxi = { ...train("Kowloon", "Hong Kong", "2026-12-13T05:30", "2026-12-13T06:00", HONG_KONG), title: "Taxi to Hong Kong" };
    expect(cityChanges(withItems(buildFixtureTrip(), early))).toContain(WAY_BACK);
    expect(cityChanges(withItems(buildFixtureTrip(), taxi, early))).toContain(WAY_BACK);
  });

  it("'Already sorted' on the old Hong Kong to Tokyo line does not hide the way back, and lines that did not change keep their answers", () => {
    const agg = withItems(buildFixtureTrip(), oneWay());
    const view = projectTrip(agg, as("kenny"));
    const [cordis, tokyo] = ["Cordis", "Hotel Kikyo"].map((name) => present(view.items.filter((i) => i.type === "stay" && i.title.startsWith(name)).at(-1)));
    const oldKey = findingKey("city_change_no_transport", [cordis, tokyo]);
    const shown = (dismissed: string[]) => runChecks(view, { nowMs: FIXTURE_TODAY_MS, dismissedKeys: new Set(dismissed) }).filter((f) => f.kind === "city_change_no_transport").map((f) => f.sentence);
    expect(shown([oldKey])).toContain(WAY_BACK);
    const dec10 = present(runChecks(projectTrip(buildFixtureTrip(), as("kenny")), { nowMs: FIXTURE_TODAY_MS }).find((f) => f.sentence === SHENZHEN_TO_HONG_KONG));
    expect(shown([dec10.key])).not.toContain(SHENZHEN_TO_HONG_KONG);
  });

  it("a trip that ends at a stay with no move out and no flight home invents no leg", () => {
    const agg = buildFixtureTrip();
    agg.items = agg.items.filter((i) => i.flight?.flightNumber !== "NH148");
    expect(cityChanges(agg)).toEqual(cityChanges(buildFixtureTrip()));
  });
});

describe("the way back from anywhere, for your moves and for others' (WP-116 round 5)", () => {
  const HONG_KONG = "Asia/Hong_Kong";
  const dayTripBackToLoWu = (change: Partial<Item> = {}) => [
    train("Shenzhen", "Hong Kong", "2026-12-08T09:00", "2026-12-08T10:00", SHENZHEN, change),
    train("Hong Kong", "Lo Wu", "2026-12-08T18:00", "2026-12-08T19:00", HONG_KONG, change),
  ];

  it("Kenny's booked day trip to Hong Kong and back to Lo Wu on Dec 8 does not clear Lwin's Dec 10 change", () => {
    const forKenny = { travelerIds: [TRAVELERS.kenny], booked: true, status: "confirmed" as const };
    expect(cityChanges(withItems(withLwin(), ...dayTripBackToLoWu(forKenny)), "lwin")).toContain(SHENZHEN_TO_HONG_KONG);
    expect(cityChanges(withItems(withLwin(), ...dayTripBackToLoWu(forKenny), { ...directTrain(), ...forKenny }), "lwin")).not.toContain(SHENZHEN_TO_HONG_KONG);
  });

  it("after the Lo Wu day trip, a Dec 9 taxi from Shenzhen to Futian puts you back in Shenzhen, not in Hong Kong", () => {
    const taxi = { ...train("Shenzhen", "Futian", "2026-12-09T10:00", "2026-12-09T10:30"), title: "Taxi to Futian" };
    expect(cityChanges(withItems(buildFixtureTrip(), ...dayTripBackToLoWu(), taxi))).toContain(SHENZHEN_TO_HONG_KONG);
  });

  it("after the Lo Wu day trip, only a move out of Shenzhen puts you back on the way: a Dec 9 train from Guangzhou to Hong Kong does not", () => {
    const fromGuangzhou = train("Guangzhou", "Hong Kong", "2026-12-09T10:00", "2026-12-09T12:00");
    expect(cityChanges(withItems(buildFixtureTrip(), ...dayTripBackToLoWu(), fromGuangzhou))).toContain(SHENZHEN_TO_HONG_KONG);
    const fromShenzhen = train("Shenzhen", "Hong Kong", "2026-12-09T10:00", "2026-12-09T11:00");
    expect(cityChanges(withItems(buildFixtureTrip(), ...dayTripBackToLoWu(), fromShenzhen))).not.toContain(SHENZHEN_TO_HONG_KONG);
  });
});

describe("the onward move leaves from a third city (WP-125)", () => {
  const TOKYO = "Asia/Tokyo";
  const HONG_KONG = "Asia/Hong_Kong";
  const TRAVELLER_A = "kenny" as const;
  const TRAVELLER_B = "jacob" as const;
  const stay = (name: string, city: string, n: number, checkIn: string, checkOut: string, zone: string): Item => {
    const base = fixtureItem(buildFixtureTrip(), (i) => i.type === "stay");
    return { ...base, id: fixtureUuid(4, 7000 + n), title: name, location: { name, city }, stay: { propertyName: name, kind: "hotel" }, start: fromLocal(checkIn, zone), end: fromLocal(checkOut, zone), private: [], deadlines: [] };
  };
  const alpha = () => stay("Hotel Alpha", "Shenzhen", 1, "2026-12-20T15:00", "2026-12-22T11:00", SHENZHEN);
  const beta = () => stay("Hotel Beta", "Tokyo", 2, "2026-12-23T15:00", "2026-12-26T11:00", TOKYO);
  const onward = (change: Partial<Item> = {}) => ({ ...flight("HKG", "NRT", "ZZ801", fromLocal("2026-12-22T23:30", HONG_KONG), fromLocal("2026-12-23T04:30", TOKYO)), ...change });
  const crossing = (change: Partial<Item> = {}) => train("Shenzhen", "Hong Kong", "2026-12-22T13:00", "2026-12-22T14:00", SHENZHEN, change);
  const trip = (...moves: Item[]): TripAggregate => ({ ...buildFixtureTrip(), items: [alpha(), beta(), ...moves] });
  const lines = (agg: TripAggregate, user: keyof typeof USERS = TRAVELLER_A) => findings(agg, user).filter((f) => f.kind === "city_change_no_transport");
  const named = (agg: TripAggregate, user: keyof typeof USERS = TRAVELLER_A) => lines(agg, user).map((f) => f.sentence);
  const THIRD_CITY = "Nothing booked to get from Shenzhen to Hong Kong on Dec 22.";
  const TO_GUANGZHOU = "Nothing booked to get from Shenzhen to Guangzhou on Dec 22.";
  const BETWEEN = "Nothing booked to get from Shenzhen to Tokyo on Dec 23.";
  const seenOnlyByA = { visibility: "specific" as const, visibleToUserIds: [USERS[TRAVELLER_A].id] };
  const forA = { travelerIds: [TRAVELERS[TRAVELLER_A]], booked: true, status: "confirmed" as const };
  const forB = { travelerIds: [TRAVELERS[TRAVELLER_B]] };
  const fromGuangzhou = (leaves: string, lands: string, change: Partial<Item> = {}) => ({ ...flight("CAN", "NRT", "ZZ802", fromLocal(leaves, SHENZHEN), fromLocal(lands, TOKYO)), ...change });
  const fromHongKong = (leaves: string, lands: string, change: Partial<Item> = {}) => onward({ start: fromLocal(leaves, HONG_KONG), end: fromLocal(lands, TOKYO), ...change });

  it("a booked flight from Hong Kong to Tokyo and nothing else names Shenzhen to Hong Kong, dated by the flight, with no flight to Tokyo offered", () => {
    const [line] = lines(trip(onward()));
    expect(named(trip(onward()))).toEqual([THIRD_CITY]);
    expect(line.question).toBe("How are you getting to Hong Kong?");
    expect(line.leg).toEqual({ to: "Hong Kong", dayKey: "2026-12-22", change: [...line.itemIds, onward().id].join(" ") });
    expect(JSON.stringify(line.actions)).not.toContain("Tokyo");
    expect(JSON.stringify(line.actions)).toContain("2026-12-22");
  });

  it("with no stay in between and nothing booked anywhere, the line still names the two stays' cities", () => {
    expect(named(trip())).toEqual([BETWEEN]);
  });

  it("a booked train from Shenzhen to Hong Kong before the flight covers it: no line", () => {
    expect(lines(trip(crossing(), onward()))).toEqual([]);
  });

  it("your own move from somewhere unreadable into Hong Kong before the flight may be the leg, so no line shows", () => {
    const fromBorder = train("Lo Wu", "Hong Kong", "2026-12-22T13:00", "2026-12-22T14:00");
    expect(lines(trip(fromBorder, onward()))).toEqual([]);
    expect(named(trip(train("Lo Wu", "Hong Kong", "2026-12-21T13:00", "2026-12-21T14:00"), onward()))).toEqual([THIRD_CITY]);
  });

  it("the train hidden from the viewer brings the line back, exactly as with no train", () => {
    const hidden = crossing(seenOnlyByA);
    expect(sentences(trip(hidden, onward()), TRAVELLER_B)).toEqual(sentences(trip(onward()), TRAVELLER_B));
    expect(named(trip(hidden, onward()), TRAVELLER_B)).toEqual([THIRD_CITY]);
  });

  it("the onward flight hidden from the viewer leaves Shenzhen to Tokyo, and Hong Kong is never named", () => {
    expect(named(trip(crossing(), onward(seenOnlyByA)), TRAVELLER_B)).toEqual([BETWEEN]);
    expect(JSON.stringify(findings(trip(onward(seenOnlyByA)), TRAVELLER_B))).not.toContain("Hong Kong");
    expect(sentences(trip(onward(seenOnlyByA)), TRAVELLER_B)).toEqual(sentences(trip(), TRAVELLER_B));
  });

  it("a flight booked only for others names the leg too; one that is not booked does not", () => {
    expect(named(trip(onward(forA)), TRAVELLER_B)).toEqual([THIRD_CITY]);
    expect(named(trip(onward({ ...forA, booked: false })), TRAVELLER_B)).toEqual([BETWEEN]);
  });

  it("your own onward flight wins over an earlier one booked only for others", () => {
    const agg = trip(fromHongKong("2026-12-22T18:00", "2026-12-22T23:00", forA), fromGuangzhou("2026-12-22T23:30", "2026-12-23T04:30", forB));
    expect(named(agg, TRAVELLER_B)).toEqual([TO_GUANGZHOU]);
    expect(JSON.stringify(lines(agg, TRAVELLER_B))).not.toContain("Hong Kong");
  });

  it("your own onward flight wins over a later one booked only for others", () => {
    const agg = trip(fromGuangzhou("2026-12-22T18:00", "2026-12-22T23:00", forB), fromHongKong("2026-12-22T23:30", "2026-12-23T04:30", forA));
    expect(named(agg, TRAVELLER_B)).toEqual([TO_GUANGZHOU]);
  });

  it("booking the train the line suggests clears it, and it does not flip back to Shenzhen to Tokyo", () => {
    const others = fromHongKong("2026-12-22T18:00", "2026-12-22T23:00", forA);
    const yours = fromGuangzhou("2026-12-22T23:30", "2026-12-23T04:30", forB);
    expect(named(trip(others, yours), TRAVELLER_B)).toEqual([TO_GUANGZHOU]);
    const suggested = train("Shenzhen", "Guangzhou", "2026-12-22T13:00", "2026-12-22T14:00", SHENZHEN, forB);
    expect(lines(trip(others, yours, suggested), TRAVELLER_B)).toEqual([]);
    const toHongKong = train("Shenzhen", "Hong Kong", "2026-12-22T13:00", "2026-12-22T14:00", SHENZHEN, forB);
    expect(lines(trip(onward(forB), toHongKong), TRAVELLER_B)).toEqual([]);
  });

  it("others' legs are still never chained: their Shenzhen to Hong Kong train and their flight keep Shenzhen to Tokyo", () => {
    expect(named(trip(crossing(forA), onward(forA)), TRAVELLER_B)).toEqual([BETWEEN]);
    expect(named(trip(crossing(), onward(forA)), TRAVELLER_B)).toEqual([BETWEEN]);
  });

  it("a flight that leaves after the next check-in day dates the line by that check-in", () => {
    const late = fromHongKong("2026-12-24T09:00", "2026-12-24T14:00");
    expect(named(trip(late))).toEqual(["Nothing booked to get from Shenzhen to Hong Kong on Dec 23."]);
  });

  it("'Already sorted' on the old Shenzhen to Tokyo line does not hide the Shenzhen to Hong Kong line", () => {
    const view = projectTrip(trip(onward()), as(TRAVELLER_A));
    const [a, b] = ["Hotel Alpha", "Hotel Beta"].map((name) => present(view.items.find((i) => i.title === name)));
    const shown = (dismissed: string[]) => runChecks(view, { nowMs: FIXTURE_TODAY_MS, dismissedKeys: new Set(dismissed) }).filter((f) => f.kind === "city_change_no_transport").map((f) => f.sentence);
    expect(shown([findingKey("city_change_no_transport", [a, b])])).toEqual([THIRD_CITY]);
    const current = present(runChecks(view, { nowMs: FIXTURE_TODAY_MS }).find((f) => f.sentence === THIRD_CITY));
    expect(shown([current.key])).toEqual([]);
  });
});
