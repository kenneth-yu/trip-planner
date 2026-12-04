import { describe, expect, it } from "vitest";
import { buildFixtureTrip, FIXTURE_TODAY, USERS } from "@/fixtures/december-trip";
import { projectTrip } from "../visibility/project";
import { buildDeadlineLines, withDone, type ListedDeadline } from "../deadlines/deadlines";
import { attentionCounts, freshDisplay, freshLabel, unseenKeys } from "./counts";

const nowMs = Date.parse(FIXTURE_TODAY);
const afterSome = Date.parse("2026-11-30T12:00:00-05:00");
const requester = { kind: "member" as const, userId: USERS.kenny.id, homeZone: "America/New_York" };

function lines(done: string[] = [], at = nowMs): ListedDeadline[] {
  return withDone(buildDeadlineLines(projectTrip(buildFixtureTrip(), requester), at), new Set(done));
}

const open = (all: ListedDeadline[]) => all.filter((l) => !l.passed);

describe("attention counts", () => {
  it("has open deadlines to count on the December trip", () => {
    expect(open(lines()).length).toBeGreaterThan(1);
    expect(open(lines()).some((l) => l.warning)).toBe(true);
  });

  it("counts open deadlines by section and everything unseen for the nav", () => {
    const all = lines();
    const counts = attentionCounts({ deadlines: all, checks: [{ anchor: "a" }, { anchor: "b" }], seen: new Set() });
    expect(counts.decideSoon).toBe(open(all).filter((l) => l.warning).length);
    expect(counts.later).toBe(open(all).filter((l) => !l.warning).length);
    expect(counts.worthALook).toBe(2);
    expect(counts.fresh).toBe(open(all).length + 2);
    expect(counts.freshIsUrgent).toBe(true);
  });

  it("never counts a passed deadline, in a section or as new", () => {
    const all = lines([], afterSome);
    const passed = all.filter((l) => l.passed);
    expect(passed.length).toBeGreaterThan(0);
    const counts = attentionCounts({ deadlines: all, checks: [], seen: new Set() });
    expect(counts.decideSoon + counts.later).toBe(open(all).length);
    expect(unseenKeys({ deadlines: all, checks: [], seen: new Set() })).not.toContain(passed[0].id);
  });

  it("drops a deadline marked done from every count and brings it back when undone", () => {
    const first = open(lines())[0];
    const before = attentionCounts({ deadlines: lines(), checks: [], seen: new Set() });
    const after = attentionCounts({ deadlines: lines([first.id]), checks: [], seen: new Set() });
    expect(after.fresh).toBe(before.fresh - 1);
    expect(after.decideSoon + after.later).toBe(before.decideSoon + before.later - 1);
  });

  it("clears the nav count once everything is seen but keeps the section counts", () => {
    const all = lines();
    const seen = new Set([...open(all).map((l) => l.id), "a"]);
    const counts = attentionCounts({ deadlines: all, checks: [{ anchor: "a" }], seen });
    expect(counts.fresh).toBe(0);
    expect(counts.freshIsUrgent).toBe(false);
    expect(counts.worthALook).toBe(1);
    expect(counts.decideSoon + counts.later).toBe(open(all).length);
  });

  it("brings the count back for a new check and flags urgency only for a new deadline within 3 days", () => {
    const all = lines();
    const seen = new Set(open(all).map((l) => l.id));
    const withNewCheck = attentionCounts({ deadlines: all, checks: [{ anchor: "fresh" }], seen });
    expect(withNewCheck.fresh).toBe(1);
    expect(withNewCheck.freshIsUrgent).toBe(false);
    const soon = open(all).filter((l) => l.warning);
    const someSeen = new Set(open(all).filter((l) => !soon.includes(l)).map((l) => l.id));
    expect(attentionCounts({ deadlines: all, checks: [], seen: someSeen }).freshIsUrgent).toBe(true);
  });

  it("an open deadline that is not within 3 days is new but not urgent", () => {
    const later = lines().filter((l) => !l.passed && !l.warning);
    const counts = attentionCounts({ deadlines: later, checks: [], seen: new Set() });
    expect(counts.fresh).toBe(later.length);
    expect(counts.freshIsUrgent).toBe(false);
  });

  it("keeps the nav pill short and names the same number the pill shows", () => {
    expect([1, 8, 9, 10, 99, 250].map(freshDisplay)).toEqual(["1", "8", "9", "9+", "9+", "9+"]);
    expect(freshLabel(7)).toBe("Deadlines, 7 new");
    expect(freshLabel(14)).toBe("Deadlines, 9+ new");
    expect(freshLabel(250)).toBe("Deadlines, 9+ new");
  });
});
