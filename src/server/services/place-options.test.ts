import { describe, expect, it } from "vitest";
import { buildFixtureTrip, TRIP_ID, USERS } from "@/fixtures/december-trip";
import { present } from "@/testing/present";
import { buildDays } from "@/domain/time/days";
import { placeOptions } from "@/domain/ideas/where-options";
import { projectTrip } from "@/domain/visibility/project";
import type { Requester } from "@/domain/types";
import { ideaPlaceOptions, sha256Hex } from "./place-options";

const NY = "America/New_York";
const kenny: Requester = { kind: "member", userId: USERS.kenny.id, homeZone: NY };
const jacob: Requester = { kind: "member", userId: USERS.jacob.id, homeZone: NY };

function optionsFor(requester: Requester, tripId = TRIP_ID) {
  const agg = buildFixtureTrip();
  const stay = present(agg.items.find((i) => i.type === "stay"));
  agg.items.push({
    ...stay,
    id: "lisbon-surprise",
    title: "Surprise stay",
    visibility: "only_me",
    visibleToUserIds: [],
    createdBy: USERS.jacob.id,
    location: { name: "Surprise", city: "Lisbon" },
    start: { at: "2026-12-20T14:00:00.000Z", zone: "Europe/Lisbon" },
    end: { at: "2026-12-22T11:00:00.000Z", zone: "Europe/Lisbon" },
    deadlines: [],
  });
  const view = projectTrip(agg, requester);
  return ideaPlaceOptions({ ...view, trip: { ...view.trip, id: tripId } }, buildDays(view));
}

describe("the options the ideas form offers", () => {
  it("lists the trip's cities in the order tripCities gives, the same list ideaPlace matches against", () => {
    expect(optionsFor(kenny).map((o) => o.city)).toEqual(["Tokyo", "Hong Kong", "Shenzhen", "New York"]);
  });

  it("never offers a city only an item hidden from the person visits, in a name or an id", () => {
    const mine = optionsFor(kenny);
    expect(mine.map((o) => o.city)).not.toContain("Lisbon");
    const lisbonId = optionsFor(jacob).find((o) => o.city === "Lisbon")?.id;
    expect(lisbonId).toBeDefined();
    expect(mine.map((o) => o.id)).not.toContain(lisbonId);
    expect(JSON.stringify(mine)).not.toContain("Lisbon");
  });

  it("gives the same id for the same trip and city, a different one on another trip, and no part of the name", () => {
    const a = optionsFor(kenny);
    expect(optionsFor(kenny).map((o) => o.id)).toEqual(a.map((o) => o.id));
    const other = optionsFor(kenny, "another-trip");
    expect(other.map((o) => o.id)).not.toEqual(a.map((o) => o.id));
    for (const o of a) {
      expect(o.id).toMatch(/^c[0-9a-f]{12}$/);
      expect(o.id.toLowerCase()).not.toContain(o.city.toLowerCase());
    }
    expect(new Set(a.map((o) => o.id)).size).toBe(a.length);
  });

  it("is empty for a trip with no cities, so only Anywhere is offered", () => {
    expect(placeOptions(TRIP_ID, [], sha256Hex)).toEqual([]);
  });
});
