import { describe, expect, it } from "vitest";
import { buildFixtureTrip, byTitle, fixtureItem, FIXTURE_TODAY_MS, TRAVELERS, USERS } from "@/fixtures/december-trip";
import { present } from "@/testing/present";
import { fromLocal } from "../time/format";
import { projectTrip } from "../visibility/project";
import type { Item, Requester, TripAggregate } from "../types";
import { personalView } from "../people/personal";
import { allFindings, runChecks, type Finding } from "./checks";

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

  it("a train between the two cities splits the day as before, with no city change to dismiss", () => {
    const agg = buildFixtureTrip();
    agg.items = [...agg.items, trainFor(agg)];
    const shown = sentences(agg);
    expect(shown).not.toContain(DEC_6_MOVE);
    expect(shown.filter((s) => s.includes("Dec 6"))).toEqual([]);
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
