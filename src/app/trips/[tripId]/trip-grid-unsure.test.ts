import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { buildFixtureTrip, byFlight, fixtureItem, fixtureUuid, FIXTURE_TODAY_MS, TRAVELERS, TRIP_ID, USERS } from "@/fixtures/december-trip";
import { present } from "@/testing/present";
import { tripScreens, visitorScreens } from "@/testing/night-invariants";
import { TripGridView } from "./trip-grid";
import { allFindings } from "@/domain/checks/checks";
import { personalView } from "@/domain/people/personal";
import { fromLocal } from "@/domain/time/format";
import { projectTrip } from "@/domain/visibility/project";
import type { Item, Requester, TripAggregate } from "@/domain/types";

const as = (user: "kenny" | "jacob"): Requester => ({ kind: "member", userId: USERS[user].id, homeZone: "America/New_York" });
const CAR = fixtureUuid(4, 1281);
const NO_WAY = "No way to Shenzhen booked";
const LINE = "Nothing booked to get from Hong Kong to Shenzhen on Dec 6.";

function withCar(change: Partial<Item> = {}): TripAggregate {
  const agg = buildFixtureTrip();
  const car: Item = {
    ...fixtureItem(agg, byFlight("CX562")),
    id: CAR,
    type: "transfer",
    title: "Car to Lychee Hotel Luohu",
    flight: undefined,
    location: null,
    start: fromLocal("2026-12-06T11:30", "Asia/Hong_Kong"),
    end: fromLocal("2026-12-06T12:45", "Asia/Shanghai"),
    transfer: { mode: "car", fromPlace: { city: "Hong Kong" }, toPlace: { city: "Shenzhen" } },
    travelerIds: [TRAVELERS.kenny, TRAVELERS.jacob],
    status: "needs_review",
    booked: false,
    private: [],
    deadlines: [],
    ...change,
  };
  return { ...agg, items: [...agg.items, car] };
}

const VISITOR: Requester = { kind: "link", homeZone: "America/New_York" };
const MOM: Requester = { kind: "member", userId: "user-mom", homeZone: "America/New_York" };

function withMom(agg: TripAggregate): TripAggregate {
  return { ...agg, memberships: [...agg.memberships, { tripId: TRIP_ID, userId: "user-mom", role: "viewer" }] };
}

function seen(agg: TripAggregate, who: "kenny" | "jacob" | Requester) {
  const requester = typeof who === "string" ? as(who) : who;
  const view = projectTrip(agg, requester);
  const { grid, overview } = requester.kind === "link" ? visitorScreens(view, FIXTURE_TODAY_MS) : tripScreens(view, FIXTURE_TODAY_MS);
  const g = present(grid);
  const dec6 = g.days.findIndex((d) => d.key === "2026-12-06");
  const lines = requester.kind === "link" ? [] : allFindings(personalView(view).mine, { nowMs: FIXTURE_TODAY_MS }).filter((f) => f.kind === "city_change_no_transport").map((f) => f.sentence);
  const markup = renderToStaticMarkup(createElement(TripGridView, { grid: g, dayHref: (k: string) => `/d/${k}`, itemHref: (id: string) => `/i/${id}`, selectedKey: null, checkHref: () => null }));
  return { grid: g, cell: g.travel[dec6], row: overview?.rows[dec6] ?? null, lines, markup };
}

describe("a Not sure yet move that clears a bubble is drawn on the grid (WP-128)", () => {
  it("a Not sure yet car from Hong Kong to Shenzhen clears the bubble and the line, and is drawn as not sure yet", () => {
    const { cell, lines, row, markup } = seen(withCar(), "kenny");
    expect(cell.map((t) => t.title)).not.toContain(NO_WAY);
    expect(lines).not.toContain(LINE);
    const car = present(cell.find((t) => t.itemId === CAR));
    expect(car).toMatchObject({ kind: "transfer", title: "Car to Lychee Hotel Luohu", time: "11:30am, not sure yet", unsure: true, draft: true });
    expect(present(row).line).toEqual({ kind: "transfer", text: "Car to Lychee Hotel Luohu 11:30am, not sure yet", clocks: null });
    expect(markup).toContain("Car to Lychee Hotel Luohu<small>11:30am, not sure yet</small>");
    expect(markup).toContain('title="Car to Lychee Hotel Luohu, not sure yet. Not booked yet"');
  });

  it("a view link visitor sees a booked Not sure yet car drawn as not sure yet, and never an unbooked one", () => {
    const booked = seen(withCar({ booked: true }), VISITOR);
    expect(present(booked.cell.find((t) => t.itemId === CAR))).toMatchObject({ time: "11:30am, not sure yet", unsure: true });
    expect(booked.markup).toContain('title="Car to Lychee Hotel Luohu, not sure yet"');
    const unbooked = seen(withCar(), VISITOR);
    expect(JSON.stringify(unbooked.grid)).not.toContain(CAR);
    expect(unbooked.markup).not.toContain("not sure yet</small>");
  });

  it("a viewer with no traveller of their own sees a booked Not sure yet car drawn, and its bubble cleared", () => {
    const booked = seen(withMom(withCar({ booked: true })), MOM);
    expect(present(booked.cell.find((t) => t.itemId === CAR))).toMatchObject({ unsure: true, time: "11:30am, not sure yet" });
    expect(booked.cell.map((t) => t.title)).not.toContain(NO_WAY);
    const unbooked = seen(withMom(withCar()), MOM);
    expect(JSON.stringify(unbooked.grid)).not.toContain(CAR);
    expect(unbooked.cell.map((t) => t.title)).toContain(NO_WAY);
  });

  it("a booked car still in Not sure yet says not sure yet in its title, and uses the dashed outline of a draft", () => {
    const { cell, markup } = seen(withCar({ booked: true }), "kenny");
    expect(present(cell.find((t) => t.itemId === CAR))).toMatchObject({ unsure: true, draft: false });
    const bubble = present(markup.match(/<a [^>]*title="Car to Lychee Hotel Luohu, not sure yet"[^>]*>/)?.[0]);
    const draftMarkup = seen(withCar({ status: "confirmed" }), "kenny").markup.match(/<a [^>]*title="Car to Lychee Hotel Luohu. Not booked yet"[^>]*>/)?.[0];
    expect(bubble).toMatch(/class="[^"]*draft/);
    expect(bubble.match(/class="([^"]*)"/)?.[1]).toBe(present(draftMarkup).match(/class="([^"]*)"/)?.[1]);
  });

  it("a confirmed, booked car reads as before, with no not sure yet", () => {
    const car = present(seen(withCar({ status: "confirmed", booked: true }), "kenny").cell.find((t) => t.itemId === CAR));
    expect(car).toEqual({ key: `tr:${CAR}`, itemId: CAR, kind: "transfer", title: "Car to Lychee Hotel Luohu", time: "11:30am", headline: "Car to Lychee Hotel Luohu 11:30am", clocks: null, clockWords: null, draft: false });
  });

  it("a Not sure yet car hidden from Kenny is neither drawn nor counted for him, and is both for Jacob", () => {
    const agg = withCar({ visibility: "only_me", visibleToUserIds: [], createdBy: USERS.jacob.id, updatedBy: USERS.jacob.id });
    const kenny = seen(agg, "kenny");
    expect(kenny.cell.map((t) => t.title)).toContain(NO_WAY);
    expect(kenny.lines).toContain(LINE);
    expect(JSON.stringify(kenny.grid)).not.toContain(CAR);
    expect(kenny.markup).not.toContain("Lychee Hotel Luohu<small>");
    expect(kenny.markup).not.toContain("not sure yet</small>");
    const jacob = seen(agg, "jacob");
    expect(jacob.cell.map((t) => t.title)).not.toContain(NO_WAY);
    expect(jacob.lines).not.toContain(LINE);
    expect(present(jacob.cell.find((t) => t.itemId === CAR)).unsure).toBe(true);
  });

  it("without the car, Kenny still has the bubble and the line", () => {
    const { cell, lines } = seen(buildFixtureTrip(), "kenny");
    expect(cell.map((t) => t.title)).toContain(NO_WAY);
    expect(lines).toContain(LINE);
  });
});
