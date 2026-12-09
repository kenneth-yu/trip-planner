import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { fixtureUuid } from "@/fixtures/december-trip";
import { present } from "@/testing/present";
import { tripScreens } from "@/testing/night-invariants";
import { TripGridView } from "./trip-grid";
import { fromLocal } from "@/domain/time/format";
import { projectTrip } from "@/domain/visibility/project";
import type { Item, Requester, TripAggregate } from "@/domain/types";

const LONDON = "Europe/London";
const TRIP = fixtureUuid(6, 2);
const A = { user: fixtureUuid(6, 31), traveller: fixtureUuid(6, 41) };
const B = { user: fixtureUuid(6, 32), traveller: fixtureUuid(6, 42) };
const NOW_MS = Date.parse("2027-03-01T12:00:00Z");
const asA: Requester = { kind: "member", userId: A.user, homeZone: LONDON };

const item = (id: number, change: Partial<Item>): Item => ({
  id: fixtureUuid(6, 200 + id),
  tripId: TRIP,
  type: "transfer",
  title: "",
  start: fromLocal("2027-03-10T15:00", LONDON),
  end: fromLocal("2027-03-14T11:00", LONDON),
  startIsEstimated: false,
  endIsEstimated: false,
  location: null,
  travelerIds: [A.traveller],
  visibility: "everyone",
  visibleToUserIds: [],
  showAsBusy: false,
  booked: true,
  status: "confirmed",
  notes: "",
  flags: [],
  private: [],
  deadlines: [],
  createdBy: A.user,
  updatedBy: A.user,
  createdAt: "2027-02-01T00:00:00.000Z",
  updatedAt: "2027-02-01T00:00:00.000Z",
  ...change,
});

const stay = item(1, { type: "stay", title: "Quayside Rooms", location: { name: "Quayside Rooms", city: "Bristol" }, stay: { propertyName: "Quayside Rooms", kind: "hotel" }, travelerIds: [] });

const flight = (change: Partial<Item> = {}): Item =>
  item(2, {
    type: "flight",
    title: "XX200",
    start: fromLocal("2027-03-14T19:00", LONDON),
    end: fromLocal("2027-03-16T06:00", "Pacific/Auckland"),
    flight: { flightNumber: "XX200", airline: "Example Air", fromAirport: "LHR", toAirport: "AKL" },
    ...change,
  });

const trainForB = (change: Partial<Item> = {}): Item =>
  item(3, {
    title: "Train to London",
    start: fromLocal("2027-03-14T11:30", LONDON),
    end: fromLocal("2027-03-14T13:15", LONDON),
    transfer: { mode: "train", fromPlace: { city: "Bristol" }, toPlace: { city: "London" } },
    travelerIds: [B.traveller],
    ...change,
  });

const trip = (...items: Item[]): TripAggregate => ({
  trip: { id: TRIP, name: "Spring trip", ownerId: A.user, viewersSeeDeadlines: false, createdAt: "2027-02-01T00:00:00.000Z", updatedAt: "2027-02-01T00:00:00.000Z" },
  memberships: [
    { tripId: TRIP, userId: A.user, role: "owner" },
    { tripId: TRIP, userId: B.user, role: "editor" },
  ],
  travelers: [
    { id: A.traveller, tripId: TRIP, name: "Traveller A", userId: A.user },
    { id: B.traveller, tripId: TRIP, name: "Traveller B", userId: B.user },
  ],
  items,
  shareLink: { enabled: true, showsDeadlines: false },
});

function seen(...items: Item[]) {
  const { grid, overview } = tripScreens(projectTrip(trip(...items), asA), NOW_MS);
  const g = present(grid);
  const on = (key: string) => g.days.findIndex((d) => d.key === key);
  const markup = renderToStaticMarkup(createElement(TripGridView, { grid: g, dayHref: (k: string) => `/d/${k}`, itemHref: (id: string) => `/i/${id}`, selectedKey: null, checkHref: () => null }));
  return { cell: (key: string) => g.travel[on(key)] ?? [], row: (key: string) => present(overview).rows[on(key)], markup };
}

const anchorTitled = (markup: string, title: string) => present(markup.match(new RegExp(`<a [^>]*title="${title}"[^>]*>(.*?)</a>`))).slice(0, 2);

describe("a Not sure yet flight reads as not sure yet on the grid (WP-133)", () => {
  const unsure = flight({ status: "needs_review" });

  it("says not sure yet when it leaves and when it lands, in the text, the title and the accessible name", () => {
    const { cell, markup } = seen(stay, unsure);
    expect(present(cell("2027-03-14").find((t) => t.kind === "departs"))).toMatchObject({ title: "XX200 to Auckland", time: "leaves 7:00pm, not sure yet", headline: "XX200 departs 7:00pm, not sure yet", unsure: true, draft: false });
    expect(present(cell("2027-03-16").find((t) => t.kind === "lands"))).toMatchObject({ title: "Land in Auckland", time: "6:00am, clocks +13h, not sure yet", headline: "XX200 Sun 7:00pm to 6:00am, not sure yet", spoken: "XX200 departs Sunday 7:00pm, lands 6:00am, not sure yet", unsure: true, draft: false });
    const [leaves, leavesName] = anchorTitled(markup, "XX200 to Auckland, not sure yet");
    expect(leaves).toMatch(/class="[^"]*draft/);
    expect(leavesName).toBe("XX200 to Auckland<small>leaves 7:00pm, not sure yet</small>");
    const [lands, landsName] = anchorTitled(markup, "Land in Auckland, not sure yet");
    expect(lands).toMatch(/class="[^"]*draft/);
    expect(landsName).toBe("Land in Auckland<small>6:00am, clocks +13h, not sure yet</small>");
  });

  it("uses the same dashed outline as an unbooked flight", () => {
    const draftClass = anchorTitled(seen(stay, flight({ booked: false })).markup, "XX200 to Auckland. Not booked yet")[0]?.match(/class="([^"]*)"/)?.[1];
    expect(anchorTitled(seen(stay, unsure).markup, "XX200 to Auckland, not sure yet")[0]?.match(/class="([^"]*)"/)?.[1]).toBe(present(draftClass));
  });

  it("says it the same way on Trip at a glance", () => {
    const { row } = seen(stay, unsure);
    expect(row("2027-03-14").line).toEqual({ kind: "travel", text: "XX200 departs 7:00pm, not sure yet", clocks: null });
    expect(row("2027-03-14").label).toContain("XX200 departs 7:00pm, not sure yet");
    expect(row("2027-03-16").line).toEqual({ kind: "travel", text: "XX200 Sun 7:00pm to 6:00am, not sure yet", clocks: "+13h" });
    expect(row("2027-03-16").label).toContain("XX200 departs Sunday 7:00pm, lands 6:00am, not sure yet, clocks forward 13 hours");
  });

  it("a confirmed flight reads as before, with no not sure yet and no outline", () => {
    const { cell, markup } = seen(stay, flight());
    const id = flight().id;
    expect(cell("2027-03-14").find((t) => t.kind === "departs")).toEqual({ key: `dep:${id}`, itemId: id, kind: "departs", title: "XX200 to Auckland", time: "leaves 7:00pm", headline: "XX200 departs 7:00pm", clocks: null, clockWords: null, draft: false });
    expect(cell("2027-03-16").find((t) => t.kind === "lands")).toEqual({ key: `arr:${id}`, itemId: id, kind: "lands", title: "Land in Auckland", time: "6:00am, clocks +13h", headline: "XX200 Sun 7:00pm to 6:00am", spoken: "XX200 departs Sunday 7:00pm, lands 6:00am", clocks: "+13h", clockWords: "forward 13 hours", draft: false });
    expect(markup).not.toContain("not sure yet");
  });
});

describe("a co-traveller's Not sure yet move says so, and still does not count for you (WP-133)", () => {
  it("reads leaves 11:30am, not sure yet, and your trip-end bubble stays", () => {
    const { cell, markup } = seen(stay, flight(), trainForB({ status: "needs_review" }));
    const other = present(cell("2027-03-14").find((t) => t.kind === "other"));
    expect(other).toMatchObject({ names: "Traveller", title: "leaves 11:30am, not sure yet", headline: "Traveller leaves 11:30am, not sure yet" });
    expect(markup).toContain("<b>Traveller</b> leaves 11:30am, not sure yet");
    expect(cell("2027-03-14").map((t) => t.title)).toContain("No way to London booked");
  });

  it("a confirmed one reads as before, and counts for you when it is booked", () => {
    const { cell } = seen(stay, flight(), trainForB());
    expect(present(cell("2027-03-14").find((t) => t.kind === "other")).title).toBe("leaves 11:30am");
    expect(cell("2027-03-14").map((t) => t.title)).not.toContain("No way to London booked");
  });
});
