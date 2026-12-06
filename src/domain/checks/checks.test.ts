import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { buildFixtureTrip, byFlight, byTitle, fixtureItem, FIXTURE_TODAY_MS, TRAVELERS, TRIP_ID, USERS } from "@/fixtures/december-trip";
import { fcParams, oracleFor, scenario } from "@/testing/arbitraries";
import { fromLocal, instantMs } from "../time/format";
import { projectTrip } from "../visibility/project";
import type { Requester, TripAggregate } from "../types";
import { allFindings, byImportance, CHECK_IN_WINDOW_MS, runChecks, type CheckKind } from "./checks";
import { wholeTripView } from "../people/personal";

const NY = "America/New_York";
const kenny: Requester = { kind: "member", userId: USERS.kenny.id, homeZone: NY };
const sentences = (agg = buildFixtureTrip(), r: Requester = kenny) => runChecks(projectTrip(agg, r), { nowMs: FIXTURE_TODAY_MS }).map((f) => f.sentence);

describe("checks on the fixture trip", () => {
  const found = sentences();

  it("finds exactly the expected problems", () => {
    expect(found).toEqual([
      "Two stays overlap Dec 10 to 13: Cordis, 555 Shanghai Street and 'Stay at Total (USD) $1,276.45'.",
      "8 hours with no room on Wed Dec 2: land at 5:25am, check-in from 3:00pm.",
      "Probably 8 hours with no room on Tue Dec 15: check-out at 11:00am, be at the airport by 7:55pm.",
      "You land at Haneda on Dec 2 but fly out of Narita on Dec 5.",
      "You land at Narita on Dec 13 but fly out of Haneda on Dec 15.",
      "Nothing booked to get from Hong Kong to Shenzhen on Dec 6.",
      "Nothing booked to get from Shenzhen to Hong Kong on Dec 10.",
    ]);
  });

  it("dismissing hides a finding until an involved item changes", () => {
    const agg = buildFixtureTrip();
    const first = runChecks(projectTrip(agg, kenny), { nowMs: FIXTURE_TODAY_MS })[0];
    expect(runChecks(projectTrip(agg, kenny), { nowMs: FIXTURE_TODAY_MS, dismissedKeys: new Set([first.key]) })).toHaveLength(found.length - 1);
    fixtureItem(agg, byTitle("Cordis")).updatedAt = "2026-11-27T00:00:00.000Z";
    expect(runChecks(projectTrip(agg, kenny), { nowMs: FIXTURE_TODAY_MS, dismissedKeys: new Set([first.key]) })).toHaveLength(found.length);
  });

  it("a viewer without deadlines sees no checks", () => {
    const agg = buildFixtureTrip();
    agg.memberships.push({ tripId: TRIP_ID, userId: "user-mom", role: "viewer" });
    expect(sentences(agg, { kind: "member", userId: "user-mom", homeZone: NY })).toEqual([]);
  });
});

describe("hidden items in checks", () => {
  function withHidden(showAsBusy: boolean) {
    const agg = buildFixtureTrip();
    const base = fixtureItem(agg, byTitle("Marlowe"));
    agg.items.push({
      ...base, id: "item-secret", title: "Ring shopping", createdBy: USERS.jacob.id, visibility: "only_me", showAsBusy,
      start: fromLocal("2026-12-05T17:30", "Asia/Hong_Kong"), end: fromLocal("2026-12-05T18:00", "Asia/Hong_Kong"),
    });
    return agg;
  }
  it("a busy block only says you have something else", () => {
    const s = sentences(withHidden(true));
    expect(s).toContain("You have something else at 5:30pm.");
    expect(s.join(" ")).not.toContain("Ring");
  });
  it("a hidden item not shown as busy is ignored entirely", () => {
    expect(sentences(withHidden(false))).toEqual(sentences());
  });
});

describe("other checks", () => {
  it("nowhere to sleep, plan outside places and tight connection", () => {
    const agg = buildFixtureTrip();
    agg.items = agg.items.filter((i) => !i.title.startsWith("Lychee"));
    const marlowe = fixtureItem(agg, byTitle("Marlowe"));
    marlowe.start = fromLocal("2026-12-05T14:30", "Asia/Hong_Kong");
    const s = sentences(agg);
    expect(s).toContain("Nowhere booked for the night of Dec 8 in Hong Kong.");
    expect(s).toContain("You land at 1:25pm and your next plan is at 2:30pm. That may be tight after immigration.");
    const agg2 = buildFixtureTrip();
    const tailor = fixtureItem(agg2, byTitle("Marlowe"));
    tailor.start = fromLocal("2026-12-07T17:00", "Asia/Hong_Kong");
    tailor.end = fromLocal("2026-12-07T18:00", "Asia/Hong_Kong");
    expect(sentences(agg2)).toContain("Marlowe Tailor is in Hong Kong, but you are in Shenzhen at 5:00pm on Dec 7.");
  });
});

describe("importance", () => {
  it("puts disagreements and unclear places first and airport switches last", () => {
    const kinds = byImportance(runChecks(projectTrip(buildFixtureTrip(), kenny), { nowMs: FIXTURE_TODAY_MS })).map((f) => f.kind);
    expect(kinds[0]).toBe("overlapping_stays");
    expect(kinds.at(-1)).toBe("airport_switch");
  });
});

describe("flagged places", () => {
  it("are reported once, by the place flag, not again as a plan outside the trip", () => {
    const agg = buildFixtureTrip();
    const marlowe = fixtureItem(agg, byTitle("Marlowe"));
    marlowe.start = fromLocal("2026-12-07T17:00", "Asia/Hong_Kong");
    marlowe.end = fromLocal("2026-12-07T18:00", "Asia/Hong_Kong");
    marlowe.flags = ["We could not tell where this place is."];
    const found = runChecks(projectTrip(agg, kenny), { nowMs: FIXTURE_TODAY_MS }).filter((f) => f.itemIds.includes(marlowe.id));
    expect(found.map((f) => f.kind)).toEqual(["unsure_place"]);
  });
});

describe("a stay that outlasts its city", () => {
  const phantomNight = () => {
    const agg = buildFixtureTrip();
    agg.items = agg.items.filter((i) => !i.title.startsWith("Stay at Total"));
    const airbnb = fixtureItem(agg, byTitle("Cordis"));
    airbnb.end = fromLocal("2026-12-14T11:00", "Asia/Hong_Kong");
    airbnb.endIsEstimated = true;
    return { agg, airbnb };
  };

  it("says the stay runs past the flight out and offers to end it that day at 11:00, estimated", () => {
    const { agg, airbnb } = phantomNight();
    const found = runChecks(projectTrip(agg, kenny), { nowMs: FIXTURE_TODAY_MS });
    const past = found.filter((f) => f.kind === "stay_after_leaving");
    expect(past.map((f) => f.sentence)).toEqual(["Cordis, 555 Shanghai Street runs to Mon Dec 14, but you fly to Tokyo on Sun Dec 13."]);
    expect(past[0]?.actions.dismissLabel).toBe("That's right");
    expect(past[0]?.actions.fixes).toEqual([
      { kind: "apply", label: "End it on Dec 13", done: "Cordis, 555 Shanghai Street now ends Dec 13.", op: { type: "checkOut", itemId: airbnb.id, end: fromLocal("2026-12-13T11:00", "Asia/Hong_Kong") } },
    ]);
  });

  it("does not also list the overlap with the Tokyo hotel for the same night", () => {
    const { agg } = phantomNight();
    const found = runChecks(projectTrip(agg, kenny), { nowMs: FIXTURE_TODAY_MS });
    expect(found.filter((f) => f.kind === "overlapping_stays")).toEqual([]);
  });

  it("brings the overlap back once the stay past leaving is marked right", () => {
    const { agg } = phantomNight();
    const view = projectTrip(agg, kenny);
    const past = runChecks(view, { nowMs: FIXTURE_TODAY_MS }).filter((f) => f.kind === "stay_after_leaving").map((f) => f.key);
    const found = runChecks(view, { nowMs: FIXTURE_TODAY_MS, dismissedKeys: new Set(past) });
    expect(found.map((f) => f.sentence)).toContain("Two stays overlap Dec 13 to 14: Cordis, 555 Shanghai Street and 'Hotel Kikyo Asakusa'.");
    expect(allFindings(wholeTripView(view), { nowMs: FIXTURE_TODAY_MS, dismissedKeys: new Set(past) }).filter((f) => f.kind === "stay_after_leaving")).toHaveLength(1);
  });

  it("a stay with a return trip inside it raises nothing", () => {
    const agg = buildFixtureTrip();
    const cx573 = fixtureItem(agg, byTitle("CX573"));
    agg.items.push(
      { ...cx573, id: "day-trip-out", title: "CX500", flight: { flightNumber: "CX500", airline: "Cathay Pacific", fromAirport: "HKG", toAirport: "NRT" }, start: fromLocal("2026-12-11T08:00", "Asia/Hong_Kong"), end: fromLocal("2026-12-11T13:00", "Asia/Tokyo") },
      { ...cx573, id: "day-trip-back", title: "CX501", flight: { flightNumber: "CX501", airline: "Cathay Pacific", fromAirport: "NRT", toAirport: "HKG" }, start: fromLocal("2026-12-12T09:00", "Asia/Tokyo"), end: fromLocal("2026-12-12T13:00", "Asia/Hong_Kong") },
    );
    expect(runChecks(projectTrip(agg, kenny), { nowMs: FIXTURE_TODAY_MS }).filter((f) => f.kind === "stay_after_leaving")).toEqual([]);
  });

  it("leaving on the check-out day is the normal case and raises nothing", () => {
    expect(runChecks(projectTrip(buildFixtureTrip(), kenny), { nowMs: FIXTURE_TODAY_MS }).filter((f) => f.kind === "stay_after_leaving")).toEqual([]);
  });
});

describe("the same booking, two records", () => {
  const withGmailCopy = (address: string) => {
    const agg = buildFixtureTrip();
    const airbnb = fixtureItem(agg, byTitle("Cordis"));
    airbnb.location = { name: airbnb.title, city: "Hong Kong", address: "Cordis Hong Kong, 555 Shanghai Street, Mong Kok, Kowloon, Hong Kong" };
    agg.items.push({
      ...airbnb,
      id: "gmail-copy",
      title: "Stay at Bright 2BR flat near MTR",
      stay: { propertyName: "Stay at Bright 2BR flat near MTR", kind: "other" },
      location: { name: "Stay at Bright 2BR flat", city: "Hong Kong", address },
      startIsEstimated: true,
      endIsEstimated: true,
      deadlines: [],
      createdAt: "2026-12-01T00:00:00.000Z",
    });
    return { agg, airbnb };
  };

  it("reads as one booking with Keep for the fuller record, Undo-able delete of the other, and They're different", () => {
    const { agg, airbnb } = withGmailCopy("555 Shanghai St, Mong Kok");
    const found = runChecks(projectTrip(agg, kenny), { nowMs: FIXTURE_TODAY_MS });
    const same = found.filter((f) => f.kind === "likely_duplicate_stay");
    expect(same.map((f) => f.sentence)).toEqual(["These look like the same booking: Cordis, 555 Shanghai Street."]);
    expect(same[0]?.actions).toEqual({
      fixes: [{ kind: "apply", label: "Keep Cordis, 555 Shanghai Street", done: "Deleted Stay at Bright 2BR flat near MTR.", op: { type: "delete", itemId: "gmail-copy" } }],
      dismissLabel: "They're different",
    });
    expect(found.filter((f) => f.kind === "overlapping_stays" && f.itemIds.includes(airbnb.id) && f.itemIds.includes("gmail-copy"))).toEqual([]);
  });

  it("stays an ordinary overlap when nothing strong is shared", () => {
    const { agg } = withGmailCopy("12 Austin Road, Kowloon");
    const found = runChecks(projectTrip(agg, kenny), { nowMs: FIXTURE_TODAY_MS });
    expect(found.filter((f) => f.kind === "likely_duplicate_stay")).toEqual([]);
    expect(found.map((f) => f.sentence)).toContain("Two stays overlap Dec 10 to 13: Cordis, 555 Shanghai Street and 'Stay at Bright 2BR flat near MTR'.");
  });
});

describe("a shared street is not the same booking on its own", () => {
  const twoStays = (stayTitle: string, city: string, addresses: [string, string], otherTitle: string) => {
    const agg = buildFixtureTrip();
    const stay = fixtureItem(agg, byTitle(stayTitle));
    stay.location = { name: stay.title, city, address: addresses[0] };
    agg.items.push({
      ...stay,
      id: "other-stay",
      title: otherTitle,
      stay: { propertyName: otherTitle, kind: "hotel" },
      location: { name: otherTitle, city, address: addresses[1] },
      private: [],
      deadlines: [],
      createdAt: "2026-12-01T00:00:00.000Z",
    });
    return { agg, stay };
  };
  const kinds = ({ agg, stay }: ReturnType<typeof twoStays>) =>
    runChecks(projectTrip(agg, kenny), { nowMs: FIXTURE_TODAY_MS })
      .filter((f) => f.itemIds.includes("other-stay") && f.itemIds.includes(stay.id))
      .map((f) => f.kind);

  it("two Tokyo hotels that share only 'Tokyo 111-0032' are an overlap, not one booking", () => {
    const pair = twoStays("Hotel Kikyo Asakusa", "Tokyo", ["Hotel Kikyo Asakusa, Taito-ku, Tokyo 111-0032, Japan", "Mitsui Garden Ueno, Taito-ku, Tokyo 111-0032, Japan"], "Mitsui Garden Ueno");
    expect(kinds(pair)).toEqual(["overlapping_stays"]);
  });

  it.each([
    ["Shop 3, 12 Shanghai St, Mong Kok", "Shop 3, 500 Shanghai Street, Mong Kok"],
    ["Floor 2, 12 Shanghai St, Mong Kok", "Floor 2, 500 Shanghai Street, Mong Kok"],
    ["555 Shanghai Street, Mong Kok", "380 Shanghai Street, Mong Kok"],
  ])("%s and %s are an overlap, not one booking", (a, b) => {
    expect(kinds(twoStays("Cordis", "Hong Kong", [a, b], "Eaton HK"))).toEqual(["overlapping_stays"]);
  });

  it("the same house number and street is", () => {
    expect(kinds(twoStays("Cordis", "Hong Kong", ["Shop 3, 555 Shanghai Street, Mong Kok", "Floor 2, 555 Shanghai St., Mong Kok"], "Eaton HK"))).toEqual(["likely_duplicate_stay"]);
  });
});

describe("They're different", () => {
  it("brings back the overlap once the same-booking line is dismissed", () => {
    const agg = buildFixtureTrip();
    const airbnb = fixtureItem(agg, byTitle("Cordis"));
    agg.items.push({ ...airbnb, id: "gmail-copy", title: "Flat 555", stay: { propertyName: "Flat 555", kind: "rental" }, location: { name: "Flat 555", city: "Hong Kong", address: "555 Shanghai Street, Mong Kok" }, createdAt: "2026-12-01T00:00:00.000Z" });
    airbnb.location = { name: airbnb.title, city: "Hong Kong", address: "Cordis Hong Kong, 555 Shanghai St, Mong Kok" };
    const view = projectTrip(agg, kenny);
    const pair = (f: { itemIds: string[] }) => f.itemIds.includes(airbnb.id) && f.itemIds.includes("gmail-copy");
    const open = runChecks(view, { nowMs: FIXTURE_TODAY_MS }).filter(pair);
    expect(open.map((f) => f.kind)).toEqual(["likely_duplicate_stay"]);
    const different = new Set(open.map((f) => f.key));
    expect(runChecks(view, { nowMs: FIXTURE_TODAY_MS, dismissedKeys: different }).filter(pair).map((f) => f.kind)).toEqual(["overlapping_stays"]);
  });
});

const tokyo = (local: string) => fromLocal(local, "Asia/Tokyo");
const hongKong = (local: string) => fromLocal(local, "Asia/Hong_Kong");
const ofKind = (agg: TripAggregate, kind: CheckKind, nowMs = FIXTURE_TODAY_MS) =>
  runChecks(projectTrip(agg, kenny), { nowMs }).filter((f) => f.kind === kind).map((f) => f.sentence);

function checkInDay(landAt: string, plans: [title: string, from: string, to: string][]): TripAggregate {
  const agg = buildFixtureTrip();
  fixtureItem(agg, byFlight("NH147")).end = tokyo(landAt);
  const spa = fixtureItem(agg, byTitle("Head spa"));
  agg.items = agg.items.filter((i) => i.id !== spa.id);
  plans.forEach(([title, from, to], n) => agg.items.push({ ...spa, id: `check-in-day-${n}`, title, start: tokyo(from), end: tokyo(to) }));
  return agg;
}

function withTransferToTokyo(agg: TripAggregate, title: string, fromCity: string, start: ReturnType<typeof fromLocal>, end: ReturnType<typeof fromLocal>): TripAggregate {
  const spa = fixtureItem(agg, byTitle("Head spa"));
  agg.items.push({
    ...spa, id: `transfer-${agg.items.length}`, type: "transfer", title, deadlines: [], private: [], start, end,
    location: { name: "Hotel Kikyo Asakusa", city: "Tokyo" },
    transfer: { mode: "car", fromPlace: { name: fromCity, city: fromCity }, toPlace: { name: "Hotel Kikyo Asakusa", city: "Tokyo" } },
  });
  return agg;
}

const SPA = "Head spa, Kaze Scalp Studio";
const SPA_LATE = "Your head spa ends at 10:00pm and Hotel Kikyo Asakusa asks to be told about arrivals after 9:00pm. Let them know, or make time to check in first.";
const DECEMBER_SPA_LATE = "Your head spa ends at 9:00pm and Hotel Kikyo Asakusa asks to be told about arrivals after 9:00pm. Let them know, or make time to check in first.";

describe("late arrival only when you cannot check in first", () => {
  it("is quiet on the December trip: check-in opens at 3:00pm, you landed at 5:25am and the head spa is not until 6:30pm", () => {
    expect(ofKind(buildFixtureTrip(), "late_arrival")).toEqual([]);
  });

  it("warns when you land at 8:00pm and go straight to a plan from 8:30pm to 10:00pm", () => {
    expect(ofKind(checkInDay("2026-12-02T20:00", [[SPA, "2026-12-02T20:30", "2026-12-02T22:00"]]), "late_arrival")).toEqual([SPA_LATE]);
  });

  it("warns when plans run back to back from the 2:00pm landing until 10:00pm", () => {
    const agg = checkInDay("2026-12-02T14:00", [
      ["Sushi class", "2026-12-02T15:30", "2026-12-02T18:00"],
      [SPA, "2026-12-02T18:00", "2026-12-02T22:00"],
    ]);
    expect(ofKind(agg, "late_arrival")).toEqual([SPA_LATE]);
  });

  it(`needs a free window of ${CHECK_IN_WINDOW_MS / 60_000} minutes after check-in opens to count as could check in first`, () => {
    const withGap = (sushiEnds: string) => checkInDay("2026-12-02T05:25", [["Sushi class", "2026-12-02T13:00", sushiEnds], [SPA, "2026-12-02T16:00", "2026-12-02T21:00"]]);
    expect(ofKind(withGap("2026-12-02T15:30"), "late_arrival")).toEqual([]);
    expect(ofKind(withGap("2026-12-02T15:31"), "late_arrival")).toHaveLength(1);
  });

  it("still warns about a flight that gets you out of the airport after the cutoff, as before", () => {
    expect(ofKind(checkInDay("2026-12-02T21:00", []), "late_arrival")).toEqual([
      "Your flight NH147 gets you out of the airport at 10:30pm and Hotel Kikyo Asakusa asks to be told about arrivals after 9:00pm. Let them know, or make time to check in first.",
    ]);
  });

  it.each([
    ["after the head spa", "2026-12-02T21:00", "2026-12-02T21:30"],
    ["a little after the head spa", "2026-12-02T21:05", "2026-12-02T21:40"],
    ["leaving during the head spa", "2026-12-02T20:50", "2026-12-02T21:20"],
  ])("a taxi to the hotel %s does not bring the warning back", (_when, from, to) => {
    const agg = withTransferToTokyo(buildFixtureTrip(), "Taxi to Hotel Kikyo Asakusa", "Tokyo", tokyo(from), tokyo(to));
    expect(ofKind(agg, "late_arrival")).toEqual([]);
  });

  it.each([
    ["2026-12-02T17:30", []],
    ["2026-12-02T18:00", []],
    ["2026-12-02T18:10", [DECEMBER_SPA_LATE]],
    ["2026-12-02T18:29", [DECEMBER_SPA_LATE]],
    ["2026-12-02T18:30", [DECEMBER_SPA_LATE]],
    ["2026-12-02T18:45", [DECEMBER_SPA_LATE]],
  ])("a train from Nikko leaving at 3:30pm and arriving at %s, with the head spa at 6:30pm", (arrives, expected) => {
    const agg = withTransferToTokyo(buildFixtureTrip(), "Train from Nikko", "Nikko", tokyo("2026-12-02T15:30"), tokyo(arrives));
    expect(ofKind(agg, "late_arrival")).toEqual(expected);
  });

  it.each([
    ["2026-12-02T18:00", "2026-12-02T18:25"],
    ["2026-12-02T17:50", "2026-12-02T18:10"],
  ])("a taxi within Tokyo from %s to %s before the head spa is not an arrival: you were free from 3:00pm", (from, to) => {
    const agg = withTransferToTokyo(buildFixtureTrip(), "Taxi to the head spa", "Tokyo", tokyo(from), tokyo(to));
    expect(ofKind(agg, "late_arrival")).toEqual([]);
  });

  it("a journey into Tokyo with no known start counts as an arrival, so a late arrival is never missed", () => {
    const agg = withTransferToTokyo(buildFixtureTrip(), "Car", "Tokyo", tokyo("2026-12-02T18:00"), tokyo("2026-12-02T18:25"));
    const car = fixtureItem(agg, (i) => i.title === "Car");
    car.transfer = { mode: "car", toPlace: { name: "Hotel Kikyo Asakusa", city: "Tokyo" } };
    expect(ofKind(agg, "late_arrival")).toEqual([DECEMBER_SPA_LATE]);
  });

  describe("when the stay's city is unknown, by zone", () => {
    const placeless = (start: ReturnType<typeof fromLocal>, end: ReturnType<typeof fromLocal>) => {
      const agg = buildFixtureTrip();
      const kikyo = fixtureItem(agg, byTitle("Hotel Kikyo Asakusa"));
      kikyo.location = null;
      const spa = fixtureItem(agg, byTitle("Head spa"));
      agg.items.push({ ...spa, id: "placeless-transfer", type: "transfer", title: "Taxi", deadlines: [], private: [], location: null, transfer: { mode: "car" }, start, end });
      return agg;
    };

    it("a transfer that starts and ends in the stay's zone is not an arrival", () => {
      expect(ofKind(placeless(tokyo("2026-12-02T18:00"), tokyo("2026-12-02T18:25")), "late_arrival")).toEqual([]);
    });

    it("a transfer from another zone into the stay's zone is", () => {
      expect(ofKind(placeless(fromLocal("2026-12-02T15:00", "Asia/Shanghai"), tokyo("2026-12-02T18:25")), "late_arrival")).toEqual([DECEMBER_SPA_LATE]);
    });
  });

  it("an arrival stored in a zone where it is still the day before is placed on the check-in day in the stay's zone", () => {
    const agg = withTransferToTokyo(buildFixtureTrip(), "Car from Nikko", "Nikko", tokyo("2026-12-02T16:00"), fromLocal("2026-12-01T23:50", "America/Los_Angeles"));
    const spa = fixtureItem(agg, byTitle("Head spa"));
    spa.start = tokyo("2026-12-02T17:10");
    expect(ofKind(agg, "late_arrival")).toEqual([
      "Your head spa ends at 9:00pm and Hotel Kikyo Asakusa asks to be told about arrivals after 9:00pm. Let them know, or make time to check in first.",
    ]);
  });
});

describe("nothing for what is over", () => {
  const LASTING: CheckKind[] = ["overlapping_stays", "likely_duplicate_stay", "stay_after_leaving", "nowhere_to_sleep", "city_change_no_transport", "records_disagree", "unsure_place", "stay_city_unknown"];

  it("the late arrival goes once the check-in day is over in Tokyo", () => {
    const agg = checkInDay("2026-12-02T20:00", [[SPA, "2026-12-02T20:30", "2026-12-02T22:00"]]);
    expect(ofKind(agg, "late_arrival", instantMs(tokyo("2026-12-02T23:59")))).toEqual([SPA_LATE]);
    expect(ofKind(agg, "late_arrival", instantMs(tokyo("2026-12-03T00:00")))).toEqual([]);
    expect(ofKind(agg, "late_arrival", instantMs(tokyo("2026-12-03T12:00")))).toEqual([]);
  });

  it("a late arrival after midnight stays until you are out of the airport", () => {
    const agg = checkInDay("2026-12-02T23:30", []);
    expect(ofKind(agg, "late_arrival", instantMs(tokyo("2026-12-03T00:59")))).toHaveLength(1);
    expect(ofKind(agg, "late_arrival", instantMs(tokyo("2026-12-03T01:00")))).toEqual([]);
  });

  const withMarlowe = (start: string, end: string) => {
    const agg = buildFixtureTrip();
    const marlowe = fixtureItem(agg, byTitle("Marlowe"));
    marlowe.start = hongKong(start);
    marlowe.end = hongKong(end);
    return agg;
  };
  const cases: [kind: CheckKind, build: () => TripAggregate, overAt: ReturnType<typeof fromLocal>, about?: string][] = [
    ["airport_switch", () => buildFixtureTrip(), tokyo("2026-12-05T08:50"), "Haneda on Dec 2"],
    ["tight_connection", () => withMarlowe("2026-12-05T14:30", "2026-12-05T15:30"), hongKong("2026-12-05T14:30")],
    ["plan_outside_places", () => withMarlowe("2026-12-07T17:00", "2026-12-07T18:00"), hongKong("2026-12-07T18:00")],
    [
      "busy_overlap",
      () => {
        const agg = buildFixtureTrip();
        const base = fixtureItem(agg, byTitle("Marlowe"));
        agg.items.push({ ...base, id: "item-secret", title: "Ring shopping", createdBy: USERS.jacob.id, visibility: "only_me", showAsBusy: true, start: hongKong("2026-12-05T17:30"), end: hongKong("2026-12-05T18:00") });
        return agg;
      },
      hongKong("2026-12-05T18:30"),
    ],
    [
      "wrong_time",
      () => {
        const agg = buildFixtureTrip();
        const spa = fixtureItem(agg, byTitle("Head spa"));
        agg.items.push({ ...spa, id: "early-dinner", title: "Dinner at Ichiran", deadlines: [], start: tokyo("2026-12-03T06:00"), end: tokyo("2026-12-03T07:00") });
        return agg;
      },
      tokyo("2026-12-03T07:00"),
    ],
    [
      "risky_connection",
      () => {
        const agg = buildFixtureTrip();
        const cx562 = fixtureItem(agg, byFlight("CX562"));
        agg.items.push({
          ...cx562, id: "scratch-br892", title: "BR892", travelerIds: [TRAVELERS.kenny], deadlines: [],
          private: [{ travelerId: null, confirmationCode: "EVA777" }],
          flight: { airline: "EVA Air", flightNumber: "BR892", fromAirport: "HKG", toAirport: "TPE" },
          start: hongKong("2026-12-05T14:20"), end: fromLocal("2026-12-05T16:05", "Asia/Taipei"),
        });
        return agg;
      },
      hongKong("2026-12-05T14:20"),
    ],
    ["no_base_gap", () => buildFixtureTrip(), tokyo("2026-12-02T15:00"), "Wed Dec 2"],
    ["late_arrival", () => checkInDay("2026-12-02T20:00", [[SPA, "2026-12-02T20:30", "2026-12-02T22:00"]]), tokyo("2026-12-03T00:00")],
  ];

  it.each(cases)("%s shows until its moment has passed and not after", (kind, build, overAt, about = "") => {
    const agg = build();
    const found = (nowMs?: number) => ofKind(agg, kind, nowMs).filter((s) => s.includes(about));
    expect(found()).toHaveLength(1);
    expect(found(instantMs(overAt) - 60_000)).toEqual(found());
    expect(found(instantMs(overAt))).toEqual([]);
  });

  it("problems with the records stay after the trip: overlaps, two records, a city change with nothing booked and a night with nowhere to sleep", () => {
    const agg = buildFixtureTrip();
    agg.items = agg.items.filter((i) => !i.title.startsWith("Lychee"));
    const afterTheTrip = instantMs(fromLocal("2027-01-15T12:00", "America/New_York"));
    const kept = (nowMs: number) => runChecks(projectTrip(agg, kenny), { nowMs }).filter((f) => LASTING.includes(f.kind)).map((f) => f.key);
    expect(kept(afterTheTrip)).toEqual(kept(FIXTURE_TODAY_MS));
    expect(kept(afterTheTrip).length).toBeGreaterThan(0);
  });

  it("as time passes findings only go away, and the lasting kinds never do", () => {
    fc.assert(
      fc.property(scenario, fc.integer({ min: 0, max: 60 * 86400_000 }), fc.integer({ min: 0, max: 30 * 86400_000 }), ({ agg, requester }, from, step) => {
        if (!oracleFor(agg, requester).allowed) return;
        const view = projectTrip(agg, requester);
        const keys = (nowMs: number) => runChecks(view, { nowMs }).map((f) => f.key);
        const lasting = (nowMs: number) => runChecks(view, { nowMs }).filter((f) => LASTING.includes(f.kind)).map((f) => f.key);
        const earlier = FIXTURE_TODAY_MS - 30 * 86400_000 + from;
        const later = keys(earlier + step);
        const before = new Set(keys(earlier));
        for (const key of later) expect(before.has(key)).toBe(true);
        expect(lasting(earlier + step)).toEqual(lasting(earlier));
      }),
      fcParams(150),
    );
  });
});

describe("a stay with no readable city (WP-96)", () => {
  const SENTENCE = "We can't tell which city Kestrel Hotel is in. Add the city so it shows in the right place.";
  const withoutCity = () => {
    const agg = buildFixtureTrip();
    agg.items = agg.items.map((i) => (i.title === "Kestrel Hotel" ? { ...i, location: { name: i.title, address: "42 Fife Street" } } : i));
    return agg;
  };

  it("asks for the city, with Edit place opening the place field", () => {
    const agg = withoutCity();
    const finding = allFindings(wholeTripView(projectTrip(agg, kenny)), { nowMs: FIXTURE_TODAY_MS }).find((f) => f.kind === "stay_city_unknown");
    const kestrel = fixtureItem(agg, byTitle("Kestrel Hotel"));
    expect(finding).toMatchObject({ sentence: SENTENCE, itemIds: [kestrel.id] });
    expect(finding?.actions).toEqual({ fixes: [{ kind: "link", label: "Edit place", href: `/trips/${TRIP_ID}/items/${kestrel.id}/edit?focus=place` }], dismissLabel: "I know where it is" });
  });

  it("says nothing for Hong Kong stays whose place is an address only", () => {
    const agg = buildFixtureTrip();
    agg.items = agg.items.map((i) => (i.title === "Kestrel Hotel" ? { ...i, location: { name: i.title, address: "Kestrel Hotel, 42 Fife Street, Mong Kok, Kowloon, Hong Kong" } } : i));
    expect(sentences(agg)).toEqual(sentences());
  });

  it("gives a viewer nothing for a stay hidden from them", () => {
    const agg = withoutCity();
    agg.items = agg.items.map((i) => (i.title === "Kestrel Hotel" ? { ...i, createdBy: USERS.jacob.id, visibility: "only_me" as const, showAsBusy: false } : i));
    expect(sentences(agg).join(" ")).not.toContain("Kestrel");
    const jacob: Requester = { kind: "member", userId: USERS.jacob.id, homeZone: NY };
    expect(sentences(agg, jacob)).toContain(SENTENCE);
  });

  it("stays quiet for a Not sure yet stay, such as the fixture's Stay at Total, which has no city", () => {
    const total = fixtureItem(buildFixtureTrip(), byTitle("Stay at Total"));
    expect([total.status, total.location?.city]).toEqual(["needs_review", undefined]);
    expect(runChecks(projectTrip(buildFixtureTrip(), kenny), { nowMs: FIXTURE_TODAY_MS }).filter((f) => f.kind === "stay_city_unknown")).toEqual([]);
  });

  it("stays quiet for a stay already flagged as an unsure place, which gets that line instead", () => {
    const agg = withoutCity();
    agg.items = agg.items.map((i) => (i.title === "Kestrel Hotel" ? { ...i, flags: ["We could not tell where 42 Fife Street is."] } : i));
    const kinds = runChecks(projectTrip(agg, kenny), { nowMs: FIXTURE_TODAY_MS }).filter((f) => f.itemIds.includes(fixtureItem(agg, byTitle("Kestrel Hotel")).id)).map((f) => f.kind);
    expect(kinds).toContain("unsure_place");
    expect(kinds).not.toContain("stay_city_unknown");
  });

  it("comes after the booking problems", () => {
    const kinds = byImportance(runChecks(projectTrip(withoutCity(), kenny), { nowMs: FIXTURE_TODAY_MS })).map((f) => f.kind);
    expect(kinds.at(-1)).toBe("stay_city_unknown");
  });

  it("has no fix for someone who cannot edit", () => {
    const agg = withoutCity();
    const view = projectTrip(agg, kenny);
    const finding = allFindings(wholeTripView({ ...view, permissions: { ...view.permissions, canEdit: false } }), { nowMs: FIXTURE_TODAY_MS }).find((f) => f.kind === "stay_city_unknown");
    expect(finding?.actions).toEqual({ fixes: [], dismissLabel: null });
  });
});
