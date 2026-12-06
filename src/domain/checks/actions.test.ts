import { describe, expect, it } from "vitest";
import { buildFixtureTrip, byTitle, fixtureItem, TRIP_ID, USERS, FIXTURE_TODAY_MS } from "@/fixtures/december-trip";
import { fromLocal } from "../time/format";
import { projectTrip, type TripView, type VisibleItem } from "../visibility/project";
import type { Requester } from "../types";
import { present } from "@/testing/present";
import {
  addHref,
  duplicateCandidates,
  MAX_LABEL_TITLE,
  riskyConnectionActions,
  shortTitle,
  toClientActions,
  toListed,
  wrongTimeActions,
  type CheckActions,
  type CheckFix,
} from "./actions";
import { runChecks, type CheckKind, type Finding } from "./checks";

const NY = "America/New_York";
const kenny: Requester = { kind: "member", userId: USERS.kenny.id, homeZone: NY };
const viewerId = "00000000-0000-4000-8100-000000000c01";

function findingsFor(agg = buildFixtureTrip(), requester: Requester = kenny): Finding[] {
  return runChecks(projectTrip(agg, requester), { nowMs: FIXTURE_TODAY_MS });
}

function ofKind(findings: Finding[], kind: CheckKind): Finding {
  return present(findings.find((f) => f.kind === kind));
}

const labels = (actions: CheckActions) => actions.fixes.map((f) => f.label);

function link(fix: CheckFix | undefined): string {
  if (fix?.kind !== "link") throw new Error("expected a link");
  return fix.href;
}

const base = (id: string, over: Partial<VisibleItem> = {}): VisibleItem => ({
  ...(present(projectTrip(buildFixtureTrip(), kenny).items.find((i) => i.type === "stay"))),
  id,
  booked: true,
  private: [],
  deadlines: [],
  notes: "",
  createdAt: "2026-11-01T00:00:00.000Z",
  ...over,
});

describe("overlapping stays: which one to delete", () => {
  it("offers the one with fewer details first and the other second", () => {
    const rich = base("rich", { notes: "Late check in", deadlines: [] });
    const bare = base("bare");
    expect(duplicateCandidates(rich, bare).map((s) => s.id)).toEqual(["bare", "rich"]);
    expect(duplicateCandidates(bare, rich).map((s) => s.id)).toEqual(["bare", "rich"]);
  });

  it("with equal details offers the later created first", () => {
    const early = base("early");
    const late = base("late", { createdAt: "2026-11-05T00:00:00.000Z" });
    expect(duplicateCandidates(early, late).map((s) => s.id)).toEqual(["late", "early"]);
  });

  it("never offers a stay that is booked when the other is not", () => {
    const booked = base("booked");
    const idea = base("idea", { booked: false, notes: "Nice garden", createdAt: "2026-10-01T00:00:00.000Z" });
    expect(duplicateCandidates(booked, idea).map((s) => s.id)).toEqual(["idea"]);
    expect(duplicateCandidates(idea, booked).map((s) => s.id)).toEqual(["idea"]);
  });

  it("on the December trip the overlap gets two deletes by stay name and Both are right", () => {
    const found = findingsFor().filter((f) => f.kind === "overlapping_stays");
    expect(found).toHaveLength(1);
    for (const f of found) {
      expect(f.question).toBe("Is one a duplicate?");
      expect(f.actions.dismissLabel).toBe("Both are right");
      expect(f.actions.fixes).toHaveLength(2);
      for (const fix of f.actions.fixes) {
        expect(fix.kind).toBe("apply");
        if (fix.kind === "apply") {
          expect(fix.op.type).toBe("delete");
          expect(f.itemIds).toContain(fix.op.itemId);
          expect(fix.done).toMatch(/^Deleted .+\.$/);
          expect(fix.label).toMatch(/^Delete .+/);
        }
      }
    }
  });
});

describe("one fix and one worded dismiss for every kind", () => {
  it("nowhere to sleep adds a stay with the city and the night filled", () => {
    const agg = buildFixtureTrip();
    agg.items = agg.items.filter((i) => !i.title.startsWith("Lychee"));
    const f = ofKind(findingsFor(agg), "nowhere_to_sleep");
    expect(labels(f.actions)).toEqual(["Add a stay"]);
    expect(link(f.actions.fixes[0])).toBe(`/trips/${TRIP_ID}/add?type=stay&city=Hong+Kong&checkIn=2026-12-06&checkOut=2026-12-07`);
    expect(f.actions.dismissLabel).toBe("I have somewhere");
  });

  it("city change with no transport asks how and offers a train or bus, then a flight", () => {
    const f = ofKind(findingsFor(), "city_change_no_transport");
    expect(f.question).toBe("How are you getting to Shenzhen?");
    expect(labels(f.actions)).toEqual(["Add a train or bus", "Add a flight"]);
    expect(link(f.actions.fixes[0])).toBe(`/trips/${TRIP_ID}/add?type=transfer&from=Hong+Kong&to=Shenzhen&date=2026-12-06`);
    expect(link(f.actions.fixes[1])).toBe(`/trips/${TRIP_ID}/add?type=flight&from=Hong+Kong&to=Shenzhen&date=2026-12-06`);
    expect(f.actions.dismissLabel).toBe("Already sorted");
  });

  it("airport switch adds a transfer between the two airports on the day of the next flight", () => {
    const f = ofKind(findingsFor(), "airport_switch");
    expect(labels(f.actions)).toEqual(["Add a transfer"]);
    expect(link(f.actions.fixes[0])).toBe(`/trips/${TRIP_ID}/add?type=transfer&from=Haneda+Airport%2C+Tokyo&to=Narita+Airport%2C+Tokyo&date=2026-12-05`);
    expect(f.actions.dismissLabel).toBe("That's planned");
  });

  it("late arrival edits the check in time and dismisses with I told them", () => {
    const agg = buildFixtureTrip();
    const spa = fixtureItem(agg, byTitle("Head spa"));
    spa.start = fromLocal("2026-12-02T15:10", "Asia/Tokyo");
    const f = ofKind(findingsFor(agg), "late_arrival");
    expect(labels(f.actions)).toEqual(["Edit check-in"]);
    expect(link(f.actions.fixes[0])).toBe(`/trips/${TRIP_ID}/items/${f.itemIds[0]}/edit?focus=start`);
    expect(f.actions.dismissLabel).toBe("I told them");
  });

  it("plan outside the trip's places changes the date", () => {
    const agg = buildFixtureTrip();
    const tailor = fixtureItem(agg, byTitle("Marlowe"));
    tailor.start = fromLocal("2026-12-07T17:00", "Asia/Hong_Kong");
    tailor.end = fromLocal("2026-12-07T18:00", "Asia/Hong_Kong");
    const f = ofKind(findingsFor(agg), "plan_outside_places");
    expect(labels(f.actions)).toEqual(["Change the date"]);
    expect(link(f.actions.fixes[0])).toBe(`/trips/${TRIP_ID}/items/${tailor.id}/edit?focus=date`);
    expect(f.actions.dismissLabel).toBe("That's right");
  });

  it("tight connection moves the next plan later, named by its title", () => {
    const agg = buildFixtureTrip();
    const tailor = fixtureItem(agg, byTitle("Marlowe"));
    tailor.start = fromLocal("2026-12-05T14:30", "Asia/Hong_Kong");
    const f = ofKind(findingsFor(agg), "tight_connection");
    expect(labels(f.actions)).toEqual(["Move Marlowe Tailor later"]);
    expect(link(f.actions.fixes[0])).toBe(`/trips/${TRIP_ID}/items/${tailor.id}/edit?focus=start`);
    expect(f.actions.dismissLabel).toBe("I'll make it");
  });

  it("busy overlap changes the time of the visible item and never names the hidden one", () => {
    const agg = buildFixtureTrip();
    const tailor = fixtureItem(agg, byTitle("Marlowe"));
    agg.items.push({
      ...tailor,
      id: "item-secret",
      title: "Ring shopping",
      createdBy: USERS.jacob.id,
      visibility: "only_me",
      showAsBusy: true,
      start: fromLocal("2026-12-05T17:30", "Asia/Hong_Kong"),
      end: fromLocal("2026-12-05T18:00", "Asia/Hong_Kong"),
    });
    const f = ofKind(findingsFor(agg), "busy_overlap");
    expect(labels(f.actions)).toEqual(["Change the time"]);
    expect(link(f.actions.fixes[0])).not.toContain("item-secret");
    expect(JSON.stringify(f.actions)).not.toContain("Ring");
    expect(f.actions.dismissLabel).toBe("Both are right");
  });

  it("unsure place fixes the place", () => {
    const agg = buildFixtureTrip();
    const tailor = fixtureItem(agg, byTitle("Marlowe"));
    tailor.flags = ["We could not tell where this place is."];
    const f = ofKind(findingsFor(agg), "unsure_place");
    expect(labels(f.actions)).toEqual(["Fix the place"]);
    expect(link(f.actions.fixes[0])).toBe(`/trips/${TRIP_ID}/items/${tailor.id}/edit?focus=place`);
    expect(f.actions.dismissLabel).toBe("That's right");
  });

  it("wrong time keeps its one tap fix and dismisses with That's right", () => {
    const start = { at: "2026-12-09T10:30:00.000Z", zone: "Asia/Hong_Kong" };
    const end = { at: "2026-12-09T11:30:00.000Z", zone: "Asia/Hong_Kong" };
    const actions = wrongTimeActions(true, "p1", { label: "Change to 6:30pm", done: "Changed to 6:30pm.", start, end });
    expect(actions.fixes).toEqual([{ kind: "apply", label: "Change to 6:30pm", done: "Changed to 6:30pm.", op: { type: "retime", itemId: "p1", start, end } }]);
    expect(actions.dismissLabel).toBe("That's right");
    expect(wrongTimeActions(true, "p1", undefined).fixes).toEqual([]);
  });

  it("risky connection changes the plan and dismisses with I'll make it", () => {
    const actions = riskyConnectionActions(true, TRIP_ID, "f2");
    expect(labels(actions)).toEqual(["Change the plan"]);
    expect(link(actions.fixes[0])).toBe(`/trips/${TRIP_ID}/items/f2/edit?focus=start`);
    expect(actions.dismissLabel).toBe("I'll make it");
  });

  it("no check on the December trip says This is fine, and every one that can be dismissed says what is true", () => {
    for (const f of findingsFor()) {
      expect(f.actions.fixes.length).toBeGreaterThan(0);
      expect(f.actions.dismissLabel).not.toBeNull();
      expect(f.actions.dismissLabel).not.toBe("This is fine");
    }
  });
});

describe("who gets actions", () => {
  function viewerView(): TripView {
    const agg = buildFixtureTrip();
    agg.memberships.push({ tripId: TRIP_ID, userId: viewerId, role: "viewer" });
    agg.trip.viewersSeeDeadlines = true;
    return projectTrip(agg, { kind: "member", userId: viewerId, homeZone: NY });
  }

  it("a viewer who sees deadlines gets the sentences with no question, fix or dismiss", () => {
    const found = runChecks(viewerView(), { nowMs: FIXTURE_TODAY_MS });
    expect(found.length).toBeGreaterThan(0);
    for (const f of found) {
      expect(f.actions).toEqual({ fixes: [], dismissLabel: null });
      expect(f.question).toBeUndefined();
    }
  });

  it("every delete names an item the person can see", () => {
    const view = projectTrip(buildFixtureTrip(), kenny);
    const seen = new Set(view.items.map((i) => i.id));
    for (const f of runChecks(view, { nowMs: FIXTURE_TODAY_MS })) for (const fix of f.actions.fixes) if (fix.kind === "apply") expect(seen.has(fix.op.itemId)).toBe(true);
  });

  it("a stay hidden from this person never shows up in a delete label", () => {
    const agg = buildFixtureTrip();
    const airbnb = fixtureItem(agg, byTitle("Cordis"));
    airbnb.visibility = "only_me";
    airbnb.createdBy = USERS.jacob.id;
    const found = runChecks(projectTrip(agg, kenny), { nowMs: FIXTURE_TODAY_MS });
    expect(JSON.stringify(found)).not.toContain("Cordis");
  });
});

describe("what the page gets", () => {
  it("client actions carry labels and links but not the operation", () => {
    const f = ofKind(findingsFor(), "overlapping_stays");
    const client = toClientActions(f.actions);
    expect(client.fixes.map((x) => x.kind)).toEqual(["apply", "apply"]);
    expect(client.fixes.map((x) => (x.kind === "apply" ? x.index : -1))).toEqual([0, 1]);
    expect(JSON.stringify(client)).not.toContain("itemId");
    expect(toListed({ anchor: "a".repeat(16), sentence: f.sentence, question: f.question, actions: f.actions })).toMatchObject({ question: "Is one a duplicate?", actions: client });
  });

  it("long titles are cut to fit a button and short ones are kept whole", () => {
    expect(shortTitle("Cordis, 555 Shanghai Street")).toBe("Cordis, 555 Shanghai Street");
    const cut = shortTitle("A very long hotel name that goes on and on and on");
    expect(cut.length).toBeLessThanOrEqual(MAX_LABEL_TITLE);
    expect(cut.endsWith("…")).toBe(true);
  });

  it("an add link drops empty values", () => {
    expect(addHref(TRIP_ID, { type: "stay", city: undefined, checkIn: "2026-12-06" })).toBe(`/trips/${TRIP_ID}/add?type=stay&checkIn=2026-12-06`);
  });
});
