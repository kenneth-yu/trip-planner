import { describe, expect, it } from "vitest";
import { buildFixtureTrip, byFlight, fixtureItem, fixtureUuid, FIXTURE_TODAY_MS, TRAVELERS, TRIP_ID, USERS } from "@/fixtures/december-trip";
import { present } from "@/testing/present";
import { fromLocal } from "../time/format";
import { projectTrip } from "../visibility/project";
import type { Item, Requester, TripAggregate } from "../types";
import { personalView } from "../people/personal";
import { allFindings } from "./checks";

const NY = "America/New_York";
const SHENZHEN = "Asia/Shanghai";
const as = (user: keyof typeof USERS): Requester => ({ kind: "member", userId: USERS[user].id, homeZone: NY });
const LWIN_TRAVELER = fixtureUuid(2, 31);
const SHENZHEN_TO_HONG_KONG = "Nothing booked to get from Shenzhen to Hong Kong on Dec 10.";
const TOKYO_TO_HONG_KONG = "Nothing booked to get from Tokyo to Hong Kong on Dec 5.";

const idAt = (t: Item["start"]) => fixtureUuid(4, Date.parse(t.at) / 60_000);

function train(from: string, to: string, leaves: string, arrives: string, zone = SHENZHEN, change: Partial<Item> = {}): Item {
  const base = fixtureItem(buildFixtureTrip(), byFlight("CX509"));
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
  const base = fixtureItem(buildFixtureTrip(), byFlight("CX509"));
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
    agg.items = agg.items.filter((i) => i.flight?.flightNumber !== "CX509");
    expect(cityChanges(agg)).toContain(TOKYO_TO_HONG_KONG);
    const legs = [
      flight("NRT", "TPE", "CI107", fromLocal("2026-12-05T08:50", "Asia/Tokyo"), fromLocal("2026-12-05T11:30", "Asia/Taipei")),
      flight("TPE", "HKG", "CI915", fromLocal("2026-12-05T13:00", "Asia/Taipei"), fromLocal("2026-12-05T14:50", "Asia/Hong_Kong")),
    ];
    expect(cityChanges(withItems(agg, ...legs))).not.toContain(TOKYO_TO_HONG_KONG);
  });

  it("a move that leaves from somewhere else, or goes somewhere else, does not cover the change", () => {
    expect(cityChanges(withItems(buildFixtureTrip(), train("Guangzhou", "Hong Kong", "2026-12-10T12:30", "2026-12-10T13:30")))).toContain(SHENZHEN_TO_HONG_KONG);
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
