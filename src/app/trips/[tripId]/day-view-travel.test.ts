import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { buildFixtureTrip, byFlight, fixtureItem, USERS } from "@/fixtures/december-trip";
import { buildDays } from "@/domain/time/days";
import { projectTrip } from "@/domain/visibility/project";
import type { Requester } from "@/domain/types";
import { DayView } from "./day-view";

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }));

const NY = "America/New_York";
const kenny: Requester = { kind: "member", userId: USERS.kenny.id, homeZone: NY };
const jacob: Requester = { kind: "member", userId: USERS.jacob.id, homeZone: NY };
const visitor: Requester = { kind: "link", homeZone: NY };

function summaries(requester: Requester, hide: boolean): string {
  const agg = buildFixtureTrip();
  if (hide) {
    const flight = fixtureItem(agg, byFlight("NH147"));
    flight.visibility = "specific";
    flight.visibleToUserIds = [USERS.kenny.id];
    flight.createdBy = USERS.kenny.id;
    flight.showAsBusy = true;
  }
  const view = projectTrip(agg, requester);
  const html = renderToStaticMarkup(createElement(DayView, { view, days: buildDays(view), todayKey: "2026-11-27" }));
  return [...html.matchAll(/<summary>(.*?)<\/summary>/g)].map((m) => m[1]).join("\n");
}

describe("the travel line in the day header", () => {
  it("shows the flight with a decorative plane on the day it leaves and the day it lands", () => {
    const html = summaries(kenny, false);
    expect(html).toContain("NH147 to Tokyo · leaves ");
    expect(html).toContain("NH147 to Tokyo · lands 5:25am");
    expect(html).toContain('aria-hidden="true"');
  });

  it("never shows a flight hidden from this traveler, only Busy in the list", () => {
    expect(summaries(jacob, true)).not.toContain("NH147");
  });

  it("never shows a hidden flight to a share link visitor", () => {
    expect(summaries(visitor, true)).not.toContain("NH147");
    expect(summaries(visitor, false)).toContain("NH147 to Tokyo · leaves ");
  });
});
