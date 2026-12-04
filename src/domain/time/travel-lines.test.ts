import { describe, expect, it } from "vitest";
import { buildFixtureTrip, byFlight, fixtureItem, USERS } from "@/fixtures/december-trip";
import { projectTrip } from "../visibility/project";
import type { Requester } from "../types";
import { buildDays, type DayEntry } from "./days";
import { travelLines } from "./travel-lines";

const NY = "America/New_York";
const member: Requester = { kind: "member", userId: USERS.kenny.id, homeZone: NY };
const jacob: Requester = { kind: "member", userId: USERS.jacob.id, homeZone: NY };
const visitor: Requester = { kind: "link", homeZone: NY };

function linesFor(requester: Requester, key: string, mutate?: (agg: ReturnType<typeof buildFixtureTrip>) => void) {
  const agg = buildFixtureTrip();
  mutate?.(agg);
  const day = buildDays(projectTrip(agg, requester)).find((d) => d.key === key);
  return travelLines(day?.entries ?? []);
}

function allLines(requester: Requester, mutate: (agg: ReturnType<typeof buildFixtureTrip>) => void): string[] {
  const agg = buildFixtureTrip();
  mutate(agg);
  return buildDays(projectTrip(agg, requester)).flatMap((d) => travelLines(d.entries).lines);
}

function flightEntry(label: string, time: string, at: string): DayEntry {
  const base = buildDays(projectTrip(buildFixtureTrip(), member)).flatMap((d) => d.entries).find((e) => e.kind === "flight");
  if (!base || base.kind !== "flight") throw new Error("fixture has a flight");
  return { ...base, at, card: { ...base.card, label, depart: { ...base.card.depart, time } } };
}

describe("travel day header lines", () => {
  it("Dec 1 says NH159 to Tokyo leaves at its local time", () => {
    const { lines, more } = linesFor(member, "2026-12-01");
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^NH159 to Tokyo · leaves \d{1,2}(:\d\d)?(am|pm)$/);
    expect(more).toBeNull();
  });

  it("Dec 2 is the overnight landing, so it says lands with the arrival time", () => {
    const { lines } = linesFor(member, "2026-12-02");
    expect(lines).toEqual(["NH159 to Tokyo · lands 5:25am"]);
  });

  it("a day with no flight has no lines", () => {
    expect(linesFor(member, "2026-12-03")).toEqual({ lines: [], more: null });
  });

  it("caps at two lines and says how many more", () => {
    const entries = [flightEntry("A1 to X", "6:00am", "2026-12-01T06:00:00Z"), flightEntry("B2 to Y", "9:00am", "2026-12-01T09:00:00Z"), flightEntry("C3 to Z", "1:00pm", "2026-12-01T13:00:00Z")];
    expect(travelLines(entries)).toEqual({ lines: ["A1 to X · leaves 6:00am", "B2 to Y · leaves 9:00am"], more: "and 1 more flight" });
    expect(travelLines([...entries, flightEntry("D4 to W", "8:00pm", "2026-12-01T20:00:00Z")]).more).toBe("and 2 more flights");
  });

  it("a flight hidden from the viewer shows as Busy and never in the header line", () => {
    const hide = (agg: ReturnType<typeof buildFixtureTrip>) => {
      const flight = fixtureItem(agg, byFlight("NH159"));
      flight.visibility = "specific";
      flight.visibleToUserIds = [USERS.kenny.id];
      flight.createdBy = USERS.kenny.id;
      flight.showAsBusy = true;
    };
    const hiddenFrom = linesFor(jacob, "2026-12-01", hide);
    expect(hiddenFrom).toEqual({ lines: [], more: null });
    expect(linesFor(jacob, "2026-12-02", hide)).toEqual({ lines: [], more: null });
    expect(allLines(jacob, hide).some((l) => l.includes("NH159"))).toBe(false);
    expect(linesFor(member, "2026-12-01", hide).lines).toHaveLength(1);
  });

  it("a visitor on the share link never sees a hidden flight in the header line", () => {
    const hide = (agg: ReturnType<typeof buildFixtureTrip>) => {
      const flight = fixtureItem(agg, byFlight("NH159"));
      flight.visibility = "only_me";
      flight.showAsBusy = true;
    };
    expect(linesFor(visitor, "2026-12-01", hide)).toEqual({ lines: [], more: null });
    expect(linesFor(visitor, "2026-12-02", hide)).toEqual({ lines: [], more: null });
    expect(allLines(visitor, hide).some((l) => l.includes("NH159"))).toBe(false);
    expect(linesFor(visitor, "2026-12-01").lines).toHaveLength(1);
  });
});
