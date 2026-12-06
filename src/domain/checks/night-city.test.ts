import { describe, expect, it } from "vitest";
import { buildFixtureTrip, FIXTURE_TODAY_MS, USERS } from "@/fixtures/december-trip";
import { fromLocal } from "../time/format";
import { projectTrip } from "../visibility/project";
import type { Item, Requester, TripAggregate } from "../types";
import { personalView } from "../people/personal";
import { allFindings, nightStatuses } from "./checks";

const kenny: Requester = { kind: "member", userId: USERS.kenny.id, homeZone: "America/New_York" };
const TOKYO = "Asia/Tokyo";
const NY = "America/New_York";
const HK = "Asia/Hong_Kong";

const isNh148 = (i: Item) => i.flight?.flightNumber === "NH148";
const isLastStay = (i: Item) => i.type === "stay" && i.title.startsWith("Hotel Kikyo") && i.start.at > "2026-12-10";

function trip(change: { leaves?: string; lands?: [string, string]; to?: string; checkOut?: string; extra?: (nh148: Item) => Item[] }): TripAggregate {
  const agg = buildFixtureTrip();
  agg.items = agg.items.map((i) => {
    if (isNh148(i)) {
      const flight = i.flight && change.to ? { ...i.flight, toAirport: change.to } : i.flight;
      return { ...i, flight, start: change.leaves ? fromLocal(change.leaves, TOKYO) : i.start, end: change.lands ? fromLocal(...change.lands) : i.end };
    }
    if (isLastStay(i) && change.checkOut) return { ...i, end: fromLocal(change.checkOut, TOKYO) };
    return i;
  });
  const nh148 = agg.items.find(isNh148);
  if (change.extra && nh148) agg.items = [...agg.items, ...change.extra(nh148)];
  return agg;
}

const mine = (agg: TripAggregate) => personalView(projectTrip(agg, kenny)).mine;
const nowhere = (agg: TripAggregate) =>
  allFindings(mine(agg), { nowMs: FIXTURE_TODAY_MS })
    .filter((f) => f.kind === "nowhere_to_sleep")
    .map((f) => f.sentence);
const night = (agg: TripAggregate, key: string) => nightStatuses(mine(agg)).find((n) => n.night === key);

describe("the night before a flight is spent in the departure city (WP-100)", () => {
  it("the December fixture's last night, Mon Dec 14, is in Tokyo at Hotel Kikyo Asakusa", () => {
    expect(nightStatuses(mine(buildFixtureTrip())).at(-1)).toEqual({ night: "2026-12-14", city: "Tokyo", zone: TOKYO, state: "covered" });
    expect(nowhere(buildFixtureTrip())).toEqual([]);
  });

  it("NH148 moved to 3:30am Wed Dec 16, still landing 9:55pm Tue Dec 15 in New York: the night of Dec 15 is in Tokyo", () => {
    const agg = trip({ leaves: "2026-12-16T03:30" });
    expect(night(agg, "2026-12-15")).toEqual({ night: "2026-12-15", city: "Tokyo", zone: TOKYO, state: "open" });
    expect(nowhere(agg)).toEqual(["Nowhere booked for the night of Dec 15 in Tokyo."]);
  });

  it("a red-eye leaving Haneda at 12:30am Wed Dec 16 and landing 11:30pm Tue Dec 15 in New York: the night of Dec 15 is in Tokyo", () => {
    const agg = trip({ leaves: "2026-12-16T00:30", lands: ["2026-12-15T23:30", NY] });
    expect(nowhere(agg)).toEqual(["Nowhere booked for the night of Dec 15 in Tokyo."]);
  });

  it("a 3:30am departure landing the same morning in New York: the night before is in Tokyo", () => {
    const agg = trip({ leaves: "2026-12-16T03:30", lands: ["2026-12-16T02:30", NY] });
    expect(nowhere(agg)).toEqual(["Nowhere booked for the night of Dec 15 in Tokyo."]);
  });

  it("a flight at 11:30pm Tue Dec 15 with check-out on Dec 14: the open night of Dec 14 is in Tokyo, and the night of the flight asks for no bed", () => {
    const agg = trip({ leaves: "2026-12-15T23:30", lands: ["2026-12-15T22:30", NY], checkOut: "2026-12-14T11:00" });
    expect(nowhere(agg)).toEqual(["Nowhere booked for the night of Dec 14 in Tokyo."]);
  });

  it("a flight at 11:30pm to Hong Kong with more of the trip after it: that night is on the plane, not a night in Hong Kong", () => {
    const onward = (nh148: Item): Item[] => [
      {
        ...nh148,
        id: "00000000-0000-4000-8000-000000000992",
        title: "CX840",
        flight: { airline: "Cathay Pacific", flightNumber: "CX840", fromAirport: "HKG", toAirport: "JFK" },
        start: fromLocal("2026-12-16T10:00", HK),
        end: fromLocal("2026-12-16T14:00", NY),
        private: [],
        deadlines: [],
      },
    ];
    const agg = trip({ leaves: "2026-12-15T23:30", lands: ["2026-12-16T02:30", HK], to: "HKG", extra: onward });
    expect(night(agg, "2026-12-15")).toMatchObject({ city: "Tokyo", state: "air" });
    expect(nowhere(agg)).toEqual([]);
  });

  it("with only a red-eye that lands the evening before, nothing earlier and no stay, that night is still in its departure city", () => {
    const agg = trip({ leaves: "2026-12-16T00:00", lands: ["2026-12-15T22:00", NY] });
    agg.items = agg.items.filter(isNh148);
    expect(nightStatuses(mine(agg))).toEqual([{ night: "2026-12-15", city: "Tokyo", zone: TOKYO, state: "open" }]);
    expect(nowhere(agg)).toEqual(["Nowhere booked for the night of Dec 15 in Tokyo."]);
  });

  it("a flight that lands the evening it leaves is slept off where it lands", () => {
    const onward = (nh148: Item): Item[] => [
      {
        ...nh148,
        id: "00000000-0000-4000-8000-000000000993",
        title: "B6 1",
        flight: { airline: "JetBlue", flightNumber: "B61", fromAirport: "JFK", toAirport: "BOS" },
        start: fromLocal("2026-12-17T09:00", NY),
        end: fromLocal("2026-12-17T10:15", NY),
        private: [],
        deadlines: [],
      },
    ];
    const agg = trip({ extra: onward });
    expect(nowhere(agg)).toEqual(["Nowhere booked for the night of Dec 15 in New York.", "Nowhere booked for the night of Dec 16 in New York."]);
  });
});
