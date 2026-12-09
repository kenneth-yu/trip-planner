import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { fixtureUuid } from "@/fixtures/december-trip";
import { present } from "@/testing/present";
import { tripScreens } from "@/testing/night-invariants";
import { sameDayFlightTimes } from "@/domain/time/flight-card";
import { fromLocal } from "@/domain/time/format";
import { projectTrip } from "@/domain/visibility/project";
import type { Item, Requester, TripAggregate } from "@/domain/types";
import { PhoneOverviewList } from "./phone-overview";

vi.mock("@/app/ui/link", () => ({
  default: (props: { href: string; children?: ReactNode; className?: string }) => createElement("a", { href: props.href, className: props.className }, props.children),
}));

const LONDON = "Europe/London";
const PARIS = "Europe/Paris";
const TRIP = fixtureUuid(9, 3);
const ALEX = { user: fixtureUuid(9, 31), traveller: fixtureUuid(9, 41) };
const SAM = { user: fixtureUuid(9, 32), traveller: fixtureUuid(9, 42) };
const NOW_MS = Date.parse("2027-03-01T12:00:00Z");
const asAlex: Requester = { kind: "member", userId: ALEX.user, homeZone: LONDON };

const item = (id: number, change: Partial<Item>): Item => ({
  id: fixtureUuid(9, 300 + id),
  tripId: TRIP,
  type: "flight",
  title: "",
  start: fromLocal("2027-03-10T09:00", LONDON),
  end: fromLocal("2027-03-10T10:00", LONDON),
  startIsEstimated: false,
  endIsEstimated: false,
  location: null,
  travelerIds: [ALEX.traveller],
  visibility: "everyone",
  visibleToUserIds: [],
  showAsBusy: false,
  booked: true,
  status: "confirmed",
  notes: "",
  flags: [],
  private: [],
  deadlines: [],
  createdBy: ALEX.user,
  updatedBy: ALEX.user,
  createdAt: "2027-02-01T00:00:00.000Z",
  updatedAt: "2027-02-01T00:00:00.000Z",
  ...change,
});

const flight = (id: number, number: string, from: [string, string, string], to: [string, string, string], change: Partial<Item> = {}): Item =>
  item(id, { title: number, start: fromLocal(from[1], from[2]), end: fromLocal(to[1], to[2]), flight: { flightNumber: number, airline: "Example Air", fromAirport: from[0], toAirport: to[0] }, ...change });

const stay = item(1, {
  type: "stay",
  title: "Rue Example Rooms",
  start: fromLocal("2027-03-10T15:00", PARIS),
  end: fromLocal("2027-03-14T11:00", PARIS),
  location: { name: "Rue Example Rooms", city: "Paris" },
  stay: { propertyName: "Rue Example Rooms", kind: "hotel" },
  travelerIds: [],
});
const hop = (change: Partial<Item> = {}) => flight(2, "XX310", ["LHR", "2027-03-10T09:05", LONDON], ["CDG", "2027-03-10T11:25", PARIS], change);
const longHaul = flight(3, "XX200", ["CDG", "2027-03-14T19:00", PARIS], ["AKL", "2027-03-16T06:00", "Pacific/Auckland"]);
const samHop = flight(4, "XX312", ["LHR", "2027-03-12T08:00", LONDON], ["CDG", "2027-03-12T10:20", PARIS], { travelerIds: [SAM.traveller] });
const samOvernight = flight(5, "XX88", ["JFK", "2027-03-12T18:00", "America/New_York"], ["CDG", "2027-03-13T07:30", PARIS], { travelerIds: [SAM.traveller] });

const trip = (...items: Item[]): TripAggregate => ({
  trip: { id: TRIP, name: "Spring trip", ownerId: ALEX.user, viewersSeeDeadlines: false, createdAt: "2027-02-01T00:00:00.000Z", updatedAt: "2027-02-01T00:00:00.000Z" },
  memberships: [
    { tripId: TRIP, userId: ALEX.user, role: "owner" },
    { tripId: TRIP, userId: SAM.user, role: "editor" },
  ],
  travelers: [
    { id: ALEX.traveller, tripId: TRIP, name: "Alex", userId: ALEX.user },
    { id: SAM.traveller, tripId: TRIP, name: "Sam", userId: SAM.user },
  ],
  items,
  shareLink: { enabled: true, showsDeadlines: false },
});

function seen(...items: Item[]) {
  const { grid, overview } = tripScreens(projectTrip(trip(...items), asAlex), NOW_MS);
  const g = present(grid);
  const o = present(overview);
  const on = (key: string) => g.days.findIndex((d) => d.key === key);
  const html = renderToStaticMarkup(createElement(PhoneOverviewList, { overview: { ...o, start: 0, visible: o.rows.length }, selectedKey: null }));
  const rowHtml = (key: string) => present(html.split("<li>").find((li) => li.includes(`?day=${key}`)));
  return { cell: (key: string) => g.travel[on(key)] ?? [], row: (key: string) => o.rows[on(key)], rowHtml };
}

describe("Trip at a glance gives a same-day flight's departure time as well as its landing (WP-140)", () => {
  it("a flight that leaves and lands on one day shows both local times, departure first, across a zone change", () => {
    const { row, rowHtml } = seen(stay, hop(), longHaul);
    expect(row("2027-03-10").line).toEqual({ kind: "travel", text: "XX310 9:05am to 11:25am", clocks: "+1h" });
    expect(row("2027-03-10").more).toBe(0);
    expect(row("2027-03-10").label).toContain("XX310 departs 9:05am, lands 11:25am, clocks forward 1 hour");
    expect(rowHtml("2027-03-10")).toMatch(/XX310 9:05am to 11:25am<span class="_clocks_[^"]*"> · clocks \+1h<\/span>/);
  });

  it("an overnight flight says departs on its first day and lands on the day it lands, as before", () => {
    const { row, cell } = seen(stay, hop(), longHaul);
    expect(row("2027-03-14").line).toEqual({ kind: "travel", text: "XX200 departs 7:00pm", clocks: null });
    expect(row("2027-03-16").line).toEqual({ kind: "travel", text: "XX200 lands 6:00am", clocks: "+12h" });
    expect(row("2027-03-16").label).toContain("XX200 lands 6:00am, clocks forward 12 hours");
    expect(present(cell("2027-03-16").find((t) => t.kind === "lands"))).toMatchObject({ title: "Land in Auckland", time: "6:00am, clocks +12h" });
    expect(present(cell("2027-03-14").find((t) => t.kind === "departs"))).toMatchObject({ title: "XX200 to Auckland", time: "leaves 7:00pm" });
  });

  it("a flight in Not sure yet keeps not sure yet after the times", () => {
    const { row } = seen(stay, hop({ status: "needs_review" }), longHaul);
    expect(row("2027-03-10").line).toEqual({ kind: "travel", text: "XX310 9:05am to 11:25am, not sure yet", clocks: "+1h" });
    expect(row("2027-03-10").label).toContain("XX310 departs 9:05am, lands 11:25am, not sure yet, clocks forward 1 hour");
  });

  it("another traveller's flight gets both times in the shortest form, and the grid bubble is unchanged", () => {
    const { row, cell } = seen(stay, hop(), longHaul, samHop);
    expect(row("2027-03-12").line).toEqual({ kind: "travel", text: "Sam 8:00am to 10:20am", clocks: null });
    expect(row("2027-03-12").label).toContain("Sam departs 8:00am, lands 10:20am");
    expect(present(cell("2027-03-12").find((t) => t.kind === "other")).title).toBe("lands 10:20am");
  });

  it("another traveller's overnight flight still says only when it lands", () => {
    const { row } = seen(stay, hop(), longHaul, samOvernight);
    expect(row("2027-03-13").line).toEqual({ kind: "travel", text: "Sam lands 7:30am", clocks: null });
    expect(row("2027-03-13").label).toContain("Sam lands 7:30am");
  });

  it("another traveller's not sure yet flight keeps not sure yet at the end", () => {
    const { row } = seen(stay, hop(), longHaul, { ...samHop, status: "needs_review" });
    expect(row("2027-03-12").line.text).toBe("Sam 8:00am to 10:20am, not sure yet");
  });
});

describe("sameDayFlightTimes", () => {
  it("agrees with more than one name, and gives nothing for a flight that lands on another day", () => {
    expect(sameDayFlightTimes(hop(), true)).toEqual({ text: "9:05am to 11:25am", words: "depart 9:05am, land 11:25am" });
    expect(sameDayFlightTimes(longHaul)).toBeNull();
  });
});
