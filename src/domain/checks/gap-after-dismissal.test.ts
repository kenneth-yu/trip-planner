import { describe, expect, it } from "vitest";
import { buildFixtureTrip, byTitle, fixtureItem, FIXTURE_TODAY_MS, TRAVELERS, USERS } from "@/fixtures/december-trip";
import { present } from "@/testing/present";
import { fromLocal, instantMs } from "../time/format";
import { projectTrip } from "../visibility/project";
import type { Item, Requester, TripAggregate } from "../types";
import { personalView, wholeTripView } from "../people/personal";
import { allFindings, liveFindings, runChecks, type Finding } from "./checks";
import { isNoBaseCheck, noBaseWindows } from "./no-base";

const kenny: Requester = { kind: "member", userId: USERS.kenny.id, homeZone: "America/New_York" };
const HK = "Asia/Hong_Kong";
const SZ = "Asia/Shanghai";
const DEC_6_GAP = "Probably 3 hours with no room on Sun Dec 6: check-out at 11:00am, check-in from 2:00pm.";
const DEC_6_MOVE = "Nothing booked to get from Hong Kong to Shenzhen on Dec 6.";

const checks = (agg: TripAggregate, dismissed: string[] = []): Finding[] =>
  runChecks(projectTrip(agg, kenny), { nowMs: FIXTURE_TODAY_MS, dismissedKeys: new Set(dismissed) });
const sentences = (agg: TripAggregate, dismissed: string[] = []) => checks(agg, dismissed).map((f) => f.sentence);
const keyOf = (agg: TripAggregate, sentence: string, dismissed: string[] = []) => present(checks(agg, dismissed).find((f) => f.sentence === sentence)).key;

function withStays(change: (stanford: Item, mumian: Item) => [Item, Item]): TripAggregate {
  const agg = buildFixtureTrip();
  const stanford = fixtureItem(agg, byTitle("Stanford"));
  const mumian = fixtureItem(agg, byTitle("Mumian"));
  const [s, m] = change(stanford, mumian);
  agg.items = agg.items.map((i) => (i.id === s.id ? s : i.id === m.id ? m : i));
  return agg;
}

describe("a dismissal hides only its own finding (WP-99)", () => {
  it("while the Dec 6 city change is open it holds the gap between the two cities, as before", () => {
    const shown = sentences(buildFixtureTrip());
    expect(shown).toContain(DEC_6_MOVE);
    expect(shown).not.toContain(DEC_6_GAP);
  });

  it("dismissing the Dec 6 city change with Already sorted leaves the 3 hour gap from check-out in Hong Kong to check-in in Shenzhen", () => {
    const agg = buildFixtureTrip();
    const move = keyOf(agg, DEC_6_MOVE);
    const shown = sentences(agg, [move]);
    expect(shown).not.toContain(DEC_6_MOVE);
    expect(shown).toContain(DEC_6_GAP);
  });

  it("dismissing the gap leaves the city change, and dismissing both hides both", () => {
    const agg = buildFixtureTrip();
    const move = keyOf(agg, DEC_6_MOVE);
    const gap = keyOf(agg, DEC_6_GAP, [move]);
    expect(gap).not.toBe(move);
    expect(sentences(agg, [gap])).toContain(DEC_6_MOVE);
    expect(sentences(agg, [move, gap])).not.toContain(DEC_6_GAP);
    expect(sentences(agg, [move, gap])).not.toContain(DEC_6_MOVE);
  });

  it("changing either stay brings the dismissed gap back", () => {
    const agg = buildFixtureTrip();
    const move = keyOf(agg, DEC_6_MOVE);
    const gap = keyOf(agg, DEC_6_GAP, [move]);
    const edited = withStays((s, m) => [s, { ...m, updatedAt: "2026-12-01T00:00:00.000Z" }]);
    const editedMove = keyOf(edited, DEC_6_MOVE);
    expect(sentences(edited, [editedMove, gap])).toContain(DEC_6_GAP);
  });

  it("a gap overnight between the two cities is the nowhere to sleep check's, and dismissing the city change leaves it", () => {
    const agg = withStays((s, m) => [s, { ...m, start: fromLocal("2026-12-07T14:00", SZ) }]);
    const move = keyOf(agg, "Nothing booked to get from Hong Kong to Shenzhen on Dec 7.");
    const shown = sentences(agg, [move]);
    expect(shown).toContain("Nowhere booked for the night of Dec 6 in Hong Kong.");
    expect(shown.some((s) => s.includes("no room on Sun Dec 6"))).toBe(false);
  });

  it("a train only Jacob is booked on covers Kenny's city change, and makes no gap for Kenny either", () => {
    const agg = buildFixtureTrip();
    agg.items = [...agg.items, { ...trainFor(agg), travelerIds: [TRAVELERS.jacob], booked: true, status: "confirmed" }];
    const kennys = allFindings(personalView(projectTrip(agg, kenny)).mine, { nowMs: FIXTURE_TODAY_MS }).map((f) => f.sentence);
    expect(kennys).not.toContain(DEC_6_MOVE);
    expect(kennys.some((s) => s.includes("no room on Sun Dec 6"))).toBe(false);
  });

  it("a train inside the gap, after check-out and before check-in, splits the day as before, with no city change to dismiss", () => {
    const agg = buildFixtureTrip();
    agg.items = [...agg.items, trainFor(agg)];
    const shown = sentences(agg);
    expect(shown).not.toContain(DEC_6_MOVE);
    expect(shown.filter((s) => s.includes("Dec 6"))).toEqual([]);
  });

  it("with the city change dismissed, the gap shows until check-in and expires at 2:00pm", () => {
    const agg = buildFixtureTrip();
    const move = keyOf(agg, DEC_6_MOVE);
    const at = (local: string) => runChecks(projectTrip(agg, kenny), { nowMs: instantMs(fromLocal(local, HK)), dismissedKeys: new Set([move]) }).map((f) => f.sentence);
    expect(at("2026-12-06T13:59")).toContain(DEC_6_GAP);
    expect(at("2026-12-06T14:00")).not.toContain(DEC_6_GAP);
  });
});

describe("a move outside the gap clears the city change but never the gap (WP-99)", () => {
  const withTrain = (train: Partial<Item>) => {
    const agg = buildFixtureTrip();
    agg.items = [...agg.items, { ...trainFor(agg), ...train }];
    return agg;
  };
  const leaving = (at: string, arrives: string) => withTrain({ start: fromLocal(`2026-12-06T${at}`, HK), end: fromLocal(`2026-12-06T${arrives}`, SZ) });

  it("a train at 4:00pm, after the 2:00pm check-in: the hours in Hong Kong run to an hour before the train", () => {
    const shown = sentences(leaving("16:00", "16:45"));
    expect(shown).not.toContain(DEC_6_MOVE);
    expect(shown).toContain("Probably 4 hours with no room on Sun Dec 6: check-out at 11:00am, leave for the station around 3:00pm.");
  });

  it("a train at 3:00pm: 3 hours with no room", () => {
    const shown = sentences(leaving("15:00", "15:45"));
    expect(shown).not.toContain(DEC_6_MOVE);
    expect(shown).toContain("Probably 3 hours with no room on Sun Dec 6: check-out at 11:00am, leave for the station around 2:00pm.");
  });

  it("a train at 2:30pm: the window is still measured, 2 hours 30 to an hour before the train, under the 3 hour check", () => {
    const agg = leaving("14:30", "15:15");
    const shown = sentences(agg);
    expect(shown).not.toContain(DEC_6_MOVE);
    expect(shown.some((s) => s.includes("no room on Sun Dec 6"))).toBe(false);
    const windows = noBaseWindows(wholeTripView(projectTrip(agg, kenny))).filter((w) => w.before.title.startsWith("Stanford"));
    expect(windows.map((w) => [w.after.title, (w.toMs - w.fromMs) / 60_000, isNoBaseCheck(w)])).toEqual([["Train to Shenzhen", 150, false]]);
  });

  it("a train at 8:00am, before the 11:00am check-out: the gap from check-out to check-in shows", () => {
    const shown = sentences(leaving("08:00", "08:45"));
    expect(shown).not.toContain(DEC_6_MOVE);
    expect(shown).toContain(DEC_6_GAP);
  });

  const dayTrip = (agg: TripAggregate): TripAggregate => {
    const out = trainFor(agg);
    const guangzhou = { name: "Guangzhou", city: "Guangzhou" };
    const shenzhen = { name: "Shenzhen", city: "Shenzhen" };
    const legs: Item[] = [
      { ...out, id: "00000000-0000-4000-8000-000000000994", title: "Train to Guangzhou", start: fromLocal("2026-12-07T10:00", SZ), end: fromLocal("2026-12-07T10:45", SZ), transfer: { mode: "train", fromPlace: shenzhen, toPlace: guangzhou } },
      { ...out, id: "00000000-0000-4000-8000-000000000995", title: "Train back to Shenzhen", start: fromLocal("2026-12-07T17:00", SZ), end: fromLocal("2026-12-07T17:45", SZ), transfer: { mode: "train", fromPlace: guangzhou, toPlace: shenzhen } },
    ];
    return { ...agg, items: [...agg.items, ...legs] };
  };
  const onDec7 = (shown: string[]) => shown.filter((s) => s.includes("Dec 7"));

  it("a day trip from Shenzhen to Guangzhou and back on Dec 7 does not move the Mumian base: the Dec 6 gap shows and Dec 7 has no line", () => {
    const shown = sentences(dayTrip(buildFixtureTrip()));
    expect(shown.some((s) => s === DEC_6_MOVE || s === DEC_6_GAP)).toBe(true);
    expect(onDec7(shown)).toEqual([]);
  });

  it("the day trip plus a 12:00 train on Dec 6: no Dec 6 gap and no Dec 7 line", () => {
    const shown = sentences(dayTrip(withTrain({})));
    expect(shown.filter((s) => s.includes("Dec 6") && (s.includes("no room") || s.startsWith("Nothing booked")))).toEqual([]);
    expect(onDec7(shown)).toEqual([]);
  });

  it("a Shenzhen to Guangzhou train on Dec 7 clears neither city change, so the Dec 6 gap stays held under the open change (WP-116)", () => {
    const agg = withTrain({
      title: "Train to Guangzhou",
      start: fromLocal("2026-12-07T10:00", SZ),
      end: fromLocal("2026-12-07T10:45", SZ),
      transfer: { mode: "train", fromPlace: { name: "Shenzhen", city: "Shenzhen" }, toPlace: { name: "Guangzhou", city: "Guangzhou" } },
    });
    const shown = sentences(agg);
    expect(shown.filter((s) => s.startsWith("Nothing booked to get from"))).toEqual([DEC_6_MOVE, "Nothing booked to get from Shenzhen to Hong Kong on Dec 10."]);
    expect(shown).not.toContain(DEC_6_GAP);
    expect(sentences(agg, [keyOf(agg, DEC_6_MOVE)])).toContain(DEC_6_GAP);
  });
});

describe("liveFindings", () => {
  const withViewer = (viewersSeeDeadlines: boolean): TripAggregate => {
    const agg = buildFixtureTrip();
    agg.trip = { ...agg.trip, viewersSeeDeadlines };
    agg.memberships.push({ tripId: agg.trip.id, userId: "user-mom", role: "viewer" });
    return agg;
  };
  const live = (agg: TripAggregate, who: Requester) => liveFindings(wholeTripView(projectTrip(agg, who)), { nowMs: FIXTURE_TODAY_MS });
  const mom: Requester = { kind: "member", userId: "user-mom", homeZone: "America/New_York" };

  it("returns nothing for a view that may not see checks, held findings included", () => {
    expect(live(withViewer(false), mom)).toEqual([]);
  });

  it("returns every live finding, held ones included, for a view that may", () => {
    const sentences = live(withViewer(true), mom).map((f) => f.sentence);
    expect(sentences).toContain(DEC_6_MOVE);
    expect(sentences).toContain(DEC_6_GAP);
    expect(live(buildFixtureTrip(), kenny).map((f) => f.sentence)).toContain(DEC_6_GAP);
  });
});

function trainFor(agg: TripAggregate): Item {
  const stanford = fixtureItem(agg, byTitle("Stanford"));
  return {
    ...stanford,
    id: "00000000-0000-4000-8000-000000000991",
    type: "transfer",
    title: "Train to Shenzhen",
    start: fromLocal("2026-12-06T12:00", HK),
    end: fromLocal("2026-12-06T12:45", SZ),
    startIsEstimated: false,
    endIsEstimated: false,
    stay: undefined,
    location: null,
    transfer: { mode: "train", fromPlace: { name: "Hong Kong", city: "Hong Kong" }, toPlace: { name: "Shenzhen", city: "Shenzhen" } },
    private: [],
    deadlines: [],
  };
}
